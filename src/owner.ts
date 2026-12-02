import { checkHome, DEFAULT_AGENT_HOME } from "./agent-env.js";
import { ConnectedAgent } from "./connected-agent.js";
import { OneCLIError } from "./errors.js";
import { type Http, IDEMPOTENCY_HEADER, type RequestOptions, seg } from "./http.js";
import { resolveExpiry } from "./lifetime.js";
import type {
  Agent,
  ApprovalDecided,
  ApprovalDecision,
  ApprovalList,
  ConnectToken,
  CreateAgentInput,
  CreatedAgent,
  CreatedConnectToken,
  CreatedOneUseConnectToken,
  CreateOneUseConnectTokenInput,
  CreateItemInput,
  HeldCredentialOptions,
  KeptAgent,
  Key,
  Activity,
  ListActivityOptions,
  OrgRule,
  OrgRuleCreate,
  OrgRuleUpdate,
  Usage,
  UsageOptions,
  Item,
  ItemDetails,
  ItemPermissions,
  ItemPermissionsInput,
  ItemVersion,
  ItemVersionRestored,
  ListAgentsOptions,
  ListItemsOptions,
  ListVaultsOptions,
  OneUseConnectToken,
  Page,
  PageOptions,
  UpdateItemInput,
  Vault,
  VaultInput,
} from "./v2/types.js";

/**
 * Options for a POST the server can replay. The SDK sends a key of its own,
 * the same one on every try, so such a call is safe to try again. Give
 * `idempotencyKey` only to make two separate calls count as one: the same
 * key gives the first answer for 24 hours.
 */
export interface IdempotentOptions extends RequestOptions {
  idempotencyKey?: string;
}

/** Options for a change guarded by the item's version (If-Match). */
export interface VersionOptions extends RequestOptions {
  /** The item's `version` as you read it. A newer one on the server answers 409. */
  ifMatch?: number;
}

/** Options of `items.delete`. */
export interface DeleteItemOptions extends RequestOptions {
  /** true: destroy an item that is already deleted, for good. */
  destroy?: boolean;
}

/** Options of `agents.create` for a place that may already hold an agent's credential. */
export type CreateAgentOptions = HeldCredentialOptions & RequestOptions;

// Any key the caller gave goes on, an empty one too: the transport refuses a bad one.
const idem = (o?: IdempotentOptions): Record<string, string> | undefined =>
  o?.idempotencyKey === undefined ? undefined : { [IDEMPOTENCY_HEADER]: o.idempotencyKey };

/** Walk every page of a cursor list. */
export async function* paginate<T>(
  load: (cursor: string | undefined) => Promise<Page<T>>,
): AsyncGenerator<T, void, undefined> {
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (;;) {
    const page = await load(cursor);
    yield* page.data;
    if (!page.nextCursor) return;
    if (seen.has(page.nextCursor)) {
      throw new OneCLIError("The server returned the same page cursor twice.");
    }
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  }
}

/** A vault's connect token: the one command that connects agents from a sandbox. */
export class ConnectTokens {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Whether the vault's connect command works. Never the token itself. */
  get = (vaultId: string, options?: RequestOptions): Promise<ConnectToken> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(vaultId)}/connect-token`, options });

  /**
   * Make a new connect token (the old one stops). Agents already connected
   * stay connected. The token is in the answer once.
   */
  create = (vaultId: string, options?: RequestOptions): Promise<CreatedConnectToken> =>
    this.#http.json({ method: "POST", path: `/v2/vaults/${seg(vaultId)}/connect-token`, options });

  /** Turn the vault's connect command off. Connected agents stay connected. */
  disable = (vaultId: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/vaults/${seg(vaultId)}/connect-token`, options });
}

/** A vault's one-use connect tokens: each connects one agent and then stops. */
export class OneUseConnectTokens {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** The one-use tokens of a vault that still work. Never a token itself. */
  list = (vaultId: string, page: PageOptions = {}, options?: RequestOptions): Promise<Page<OneUseConnectToken>> =>
    this.#http.json({
      method: "GET",
      path: `/v2/vaults/${seg(vaultId)}/connect-tokens`,
      query: { ...page },
      options,
    });

  iterate = (vaultId: string, options?: RequestOptions): AsyncGenerator<OneUseConnectToken> =>
    paginate((cursor) => this.list(vaultId, { cursor }, options));

  /**
   * Make a connect token that connects one agent and then stops. It also
   * stops by itself after `expiresInMinutes` (default 15). The token is in
   * the answer once: pass it to the place the agent runs in and do not log
   * it. The vault's standing connect token is not changed.
   *
   * This call sends no Idempotency-Key: the server refuses one here.
   */
  create = (
    vaultId: string,
    input: CreateOneUseConnectTokenInput = {},
    options?: RequestOptions,
  ): Promise<CreatedOneUseConnectToken> =>
    this.#http.json({ method: "POST", path: `/v2/vaults/${seg(vaultId)}/connect-tokens`, body: input, options });

  /** Turn a one-use connect token off before it is used. */
  revoke = (vaultId: string, tokenId: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/vaults/${seg(vaultId)}/connect-tokens/${seg(tokenId)}`,
      options,
    });
}

/** The longest text the server's vault search takes. */
const MAX_SEARCH = 100;

/**
 * The one vault with exactly this name. The server's search finds every
 * vault whose name holds the text, so the exact ones are picked out here.
 * Names are not unique: more than one match is an error that lists the ids.
 */
const vaultByName = async (http: Http, name: string, options?: RequestOptions): Promise<Vault> => {
  const wanted = typeof name === "string" ? name.trim() : "";
  if (wanted === "") throw new OneCLIError("A vault name is required.");
  const pages = paginate<Vault>((cursor) =>
    http.json({
      method: "GET",
      path: "/v2/vaults",
      query: { q: wanted.slice(0, MAX_SEARCH).trim(), limit: 100, cursor },
      options,
    }),
  );
  const matches: Vault[] = [];
  for await (const vault of pages) {
    if (vault.name === wanted) matches.push(vault);
  }
  const [only, ...others] = matches;
  if (!only) {
    throw new OneCLIError(`No vault is named "${wanted}". The name must match exactly, capital letters too.`);
  }
  if (others.length > 0) {
    const ids = matches.map((vault) => vault.id).join(", ");
    throw new OneCLIError(`${matches.length} vaults are named "${wanted}": ${ids}. Use a vault's id instead.`);
  }
  return only;
};

export class Vaults {
  readonly #http: Http;
  /** The vault's standing connect token. */
  readonly connectToken: ConnectTokens;
  /** The vault's one-use connect tokens. */
  readonly connectTokens: OneUseConnectTokens;
  constructor(http: Http) {
    this.#http = http;
    this.connectToken = new ConnectTokens(http);
    this.connectTokens = new OneUseConnectTokens(http);
  }

  list = (query: ListVaultsOptions = {}, options?: RequestOptions): Promise<Page<Vault>> =>
    this.#http.json({ method: "GET", path: "/v2/vaults", query: { ...query }, options });

  iterate = (query: Omit<ListVaultsOptions, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<Vault> =>
    paginate((cursor) => this.list({ ...query, cursor }, options));

  get = (id: string, options?: RequestOptions): Promise<Vault> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(id)}`, options });

  /**
   * The vault with exactly this name. Throws when no vault has it, and when
   * more than one has it (names are not unique, ids are).
   */
  getByName = (name: string, options?: RequestOptions): Promise<Vault> => vaultByName(this.#http, name, options);

  create = (input: VaultInput, options?: IdempotentOptions): Promise<Vault> =>
    this.#http.json({
      method: "POST",
      path: "/v2/vaults",
      body: input,
      headers: idem(options),
      keyed: true,
      options,
    });

  rename = (id: string, input: VaultInput, options?: RequestOptions): Promise<Vault> =>
    this.#http.json({ method: "PATCH", path: `/v2/vaults/${seg(id)}`, body: input, options });

  /** Delete a vault with its items. Every agent on it is disconnected. */
  delete = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/vaults/${seg(id)}`, options });
}

const ifMatch = (o?: VersionOptions): Record<string, string> | undefined =>
  o?.ifMatch === undefined ? undefined : { "If-Match": `"${o.ifMatch}"` };

export class Items {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** The items of a vault. Never a value. */
  list = (vaultId: string, query: ListItemsOptions = {}, options?: RequestOptions): Promise<Page<Item>> =>
    this.#http.json({
      method: "GET",
      path: `/v2/vaults/${seg(vaultId)}/items`,
      query: { ...query, deleted: query.deleted === undefined ? undefined : String(query.deleted) },
      options,
    });

  iterate = (
    vaultId: string,
    query: Omit<ListItemsOptions, "cursor"> = {},
    options?: RequestOptions,
  ): AsyncGenerator<Item> => paginate((cursor) => this.list(vaultId, { ...query, cursor }, options));

  /** Add an API key or an LLM key to a vault. Apps are connected in their own flow. */
  create = (vaultId: string, input: CreateItemInput, options?: IdempotentOptions): Promise<Item> =>
    this.#http.json({
      method: "POST",
      path: `/v2/vaults/${seg(vaultId)}/items`,
      body: input,
      headers: idem(options),
      keyed: true,
      options,
    });

  get = (id: string, options?: RequestOptions): Promise<ItemDetails> =>
    this.#http.json({ method: "GET", path: `/v2/items/${seg(id)}`, options });

  /** Exactly one change: rename, move to another vault, plain http, or on/off. */
  update = (id: string, input: UpdateItemInput, options?: VersionOptions): Promise<Item> =>
    this.#http.json({
      method: "PATCH",
      path: `/v2/items/${seg(id)}`,
      body: input,
      headers: ifMatch(options),
      options,
    });

  /** Give a key a new value. `ifMatch` is required: the version you read. */
  setValue = (id: string, value: string, options: VersionOptions & { ifMatch: number }): Promise<ItemDetails> =>
    this.#http.json({
      method: "PUT",
      path: `/v2/items/${seg(id)}/value`,
      body: { value },
      headers: ifMatch(options),
      options,
    });

  /**
   * Delete an item (restorable for 30 days). With `destroy: true`, destroy an
   * item that is already deleted, for good.
   */
  delete = (id: string, options: DeleteItemOptions = {}): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/items/${seg(id)}`,
      query: { destroy: options.destroy ? "true" : undefined },
      options,
    });

  restore = (id: string, options?: IdempotentOptions): Promise<Item> =>
    this.#http.json({
      method: "POST",
      path: `/v2/items/${seg(id)}/restore`,
      headers: idem(options),
      keyed: true,
      options,
    });

  versions = async (id: string, options?: RequestOptions): Promise<ItemVersion[]> =>
    (
      await this.#http.json<{ data: ItemVersion[] }>({
        method: "GET",
        path: `/v2/items/${seg(id)}/versions`,
        options,
      })
    ).data;

  restoreVersion = (id: string, version: number, options?: IdempotentOptions): Promise<ItemVersionRestored> =>
    this.#http.json({
      method: "POST",
      path: `/v2/items/${seg(id)}/versions/${seg(String(version))}/restore`,
      headers: idem(options),
      keyed: true,
      options,
    });

  /** What every agent on the item's vault may do with it. */
  getPermissions = (id: string, options?: RequestOptions): Promise<ItemPermissions> =>
    this.#http.json({ method: "GET", path: `/v2/items/${seg(id)}/permissions`, options });

  setPermissions = (id: string, input: ItemPermissionsInput, options?: RequestOptions): Promise<ItemPermissions> =>
    this.#http.json({ method: "PUT", path: `/v2/items/${seg(id)}/permissions`, body: input, options });
}

export class Agents {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  list = (query: ListAgentsOptions = {}, options?: RequestOptions): Promise<Page<Agent>> =>
    this.#http.json({ method: "GET", path: "/v2/agents", query: { ...query }, options });

  iterate = (query: Omit<ListAgentsOptions, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<Agent> =>
    paginate((cursor) => this.list({ ...query, cursor }, options));

  get = (id: string, options?: RequestOptions): Promise<Agent> =>
    this.#http.json({ method: "GET", path: `/v2/agents/${seg(id)}`, options });

  /**
   * Connect a new agent to a vault, for a sandbox your script starts.
   *
   * The answer has everything the sandbox needs: pass `agent.env` when you
   * create the sandbox, allow `agent.allowHosts` if you lock its network,
   * run `agent.setupCommand` in it once, and call `agent.disconnect()` when
   * the work is done (or hold the agent with `await using`).
   *
   * The agent stops by itself after one hour unless you give `ttlSeconds` or
   * `expiresAt`. It lives until it is disconnected only with `noExpiry: true`.
   *
   * This call is never sent twice by itself: a second send could make a
   * second agent. With `heldCredential` the server may answer the agent the
   * place already holds, which comes with no credential.
   */
  create(
    input: CreateAgentInput,
    options?: RequestOptions & { heldCredential?: undefined; replace?: undefined },
  ): Promise<ConnectedAgent>;
  create(input: CreateAgentInput, options: CreateAgentOptions): Promise<ConnectedAgent | KeptAgent>;
  async create(input: CreateAgentInput, options: CreateAgentOptions = {}): Promise<ConnectedAgent | KeptAgent> {
    const { vaultId, vaultName, ttlSeconds, expiresAt, noExpiry, home, ...labels } = input;
    const byId = typeof vaultId === "string" && vaultId !== "";
    const byName = typeof vaultName === "string" && vaultName !== "";
    if (byId === byName) {
      throw new OneCLIError("agents.create needs a vaultId or a vaultName, and not both.");
    }
    // Everything that can be refused here is refused before anything is made.
    const sandboxHome = checkHome(home ?? DEFAULT_AGENT_HOME);
    const expiry = resolveExpiry({ ttlSeconds, expiresAt, noExpiry });

    const vault = byId ? vaultId : (await vaultByName(this.#http, vaultName ?? "", options)).id;
    const answer = await createAgent(this.#http, { ...labels, vaultId: vault, expiresAt: expiry }, options, options);
    if (!("credential" in answer)) return answer;
    return new ConnectedAgent(answer, {
      apiUrl: this.#http.baseUrl,
      home: sandboxHome,
      disconnect: (id) => this.disconnect(id),
    });
  }

  rename = (id: string, input: { name: string }, options?: RequestOptions): Promise<Agent> =>
    this.#http.json({ method: "PATCH", path: `/v2/agents/${seg(id)}`, body: input, options });

  /** Disconnect an agent. Its credential stops working within 60 seconds at most. */
  disconnect = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/agents/${seg(id)}`, options });
}

const iso = (d: Date | string | undefined): string | undefined => (d instanceof Date ? d.toISOString() : d);

/**
 * POST /v2/agents. With `heldCredential` the server may answer 200 with the
 * agent the place already holds (no credential) instead of making one.
 */
export const createAgent = (
  http: Http,
  input: {
    vaultId?: string;
    name?: string;
    runtime?: string;
    host?: string;
    provider?: string;
    kind?: string;
    expiresAt?: Date | string;
  },
  held: HeldCredentialOptions,
  options?: RequestOptions,
): Promise<CreatedAgent | KeptAgent> => {
  const { expiresAt, ...rest } = input;
  const body = {
    ...rest,
    ...(expiresAt === undefined ? {} : { expiresAt: iso(expiresAt) }),
    ...(held.replace === undefined ? {} : { replace: held.replace }),
  };
  const headers = held.heldCredential ? { "OneCLI-Agent-Credential": held.heldCredential } : undefined;
  return http.json({ method: "POST", path: "/v2/agents", body, headers, options });
};

/** Your own managing keys. A key cannot make a key: make one in the dashboard. */
export class Keys {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Never the key itself. */
  list = (page: PageOptions = {}, options?: RequestOptions): Promise<Page<Key>> =>
    this.#http.json({ method: "GET", path: "/v2/keys", query: { ...page }, options });

  iterate = (options?: RequestOptions): AsyncGenerator<Key> =>
    paginate((cursor) => this.list({ cursor }, options));

  get = (id: string, options?: RequestOptions): Promise<Key> =>
    this.#http.json({ method: "GET", path: `/v2/keys/${seg(id)}`, options });

  /** Turn one of your keys off for good. It stops at once. */
  revoke = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/keys/${seg(id)}`, options });
}

/** Rules that hold for every vault of the organization. */
export class OrgRules {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Every rule, in priority order. */
  list = async (options?: RequestOptions): Promise<OrgRule[]> =>
    (await this.#http.json<{ data: OrgRule[] }>({ method: "GET", path: "/v2/org/rules", options })).data;

  get = (id: string, options?: RequestOptions): Promise<OrgRule> =>
    this.#http.json({ method: "GET", path: `/v2/org/rules/${seg(id)}`, options });

  create = (input: OrgRuleCreate, options?: IdempotentOptions): Promise<OrgRule> =>
    this.#http.json({
      method: "POST",
      path: "/v2/org/rules",
      body: input,
      headers: idem(options),
      keyed: true,
      options,
    });

  update = (id: string, input: OrgRuleUpdate, options?: RequestOptions): Promise<OrgRule> =>
    this.#http.json({ method: "PATCH", path: `/v2/org/rules/${seg(id)}`, body: input, options });

  delete = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/org/rules/${seg(id)}`, options });
}

/** The gateway requests agents made, and their counts. */
export class Activities {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  list = (query: ListActivityOptions = {}, options?: RequestOptions): Promise<Page<Activity>> =>
    this.#http.json({
      method: "GET",
      path: "/v2/activity",
      query: { ...query, from: iso(query.from), to: iso(query.to) },
      options,
    });

  iterate = (query: Omit<ListActivityOptions, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<Activity> =>
    paginate((cursor) => this.list({ ...query, cursor }, options));

  usage = (query: UsageOptions = {}, options?: RequestOptions): Promise<Usage> =>
    this.#http.json({ method: "GET", path: "/v2/usage", query: { ...query }, options });
}

export class Approvals {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** The requests waiting for a person, on every vault you can use or on one. */
  list = async (query: { vault?: string } = {}, options?: RequestOptions): Promise<ApprovalList> => {
    const res = await this.#http.json<ApprovalList & { nextCursor: null }>({
      method: "GET",
      path: "/v2/approvals",
      query: { vault: query.vault },
      options,
    });
    return { data: res.data, truncated: res.truncated };
  };

  /** Answer one waiting request. `vault` is the request's `vaultId`. */
  decide = (
    id: string,
    input: { vault: string; decision: ApprovalDecision },
    options?: RequestOptions,
  ): Promise<ApprovalDecided> =>
    this.#http.json({ method: "PATCH", path: `/v2/approvals/${seg(id)}`, body: input, options });
}
