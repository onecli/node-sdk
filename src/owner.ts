import { OneCLIError } from "./errors.js";
import { type Http, seg } from "./http.js";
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

/** Options for a POST the server can replay: the same key gives the first answer for 24 hours. */
export interface IdempotentOptions {
  idempotencyKey?: string;
}

/** Options for a change guarded by the item's version (If-Match). */
export interface VersionOptions {
  /** The item's `version` as you read it. A newer one on the server answers 409. */
  ifMatch?: number;
}

const idem = (o?: IdempotentOptions): Record<string, string> | undefined =>
  o?.idempotencyKey ? { "Idempotency-Key": o.idempotencyKey } : undefined;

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
  get = (vaultId: string): Promise<ConnectToken> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(vaultId)}/connect-token` });

  /**
   * Make a new connect token (the old one stops). Agents already connected
   * stay connected. The token is in the answer once.
   */
  create = (vaultId: string): Promise<CreatedConnectToken> =>
    this.#http.json({ method: "POST", path: `/v2/vaults/${seg(vaultId)}/connect-token` });

  /** Turn the vault's connect command off. Connected agents stay connected. */
  disable = (vaultId: string): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/vaults/${seg(vaultId)}/connect-token` });
}

/** A vault's one-use connect tokens: each connects one agent and then stops. */
export class OneUseConnectTokens {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** The one-use tokens of a vault that still work. Never a token itself. */
  list = (vaultId: string, options: PageOptions = {}): Promise<Page<OneUseConnectToken>> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(vaultId)}/connect-tokens`, query: { ...options } });

  iterate = (vaultId: string): AsyncGenerator<OneUseConnectToken> =>
    paginate((cursor) => this.list(vaultId, { cursor }));

  /**
   * Make a connect token that connects one agent and then stops. It also
   * stops by itself after `expiresInMinutes` (default 15). The token is in
   * the answer once: pass it to the place the agent runs in and do not log
   * it. The vault's standing connect token is not changed.
   *
   * This call sends no Idempotency-Key: the server refuses one here.
   */
  create = (vaultId: string, input: CreateOneUseConnectTokenInput = {}): Promise<CreatedOneUseConnectToken> =>
    this.#http.json({ method: "POST", path: `/v2/vaults/${seg(vaultId)}/connect-tokens`, body: input });

  /** Turn a one-use connect token off before it is used. */
  revoke = (vaultId: string, tokenId: string): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/vaults/${seg(vaultId)}/connect-tokens/${seg(tokenId)}`,
    });
}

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

  list = (options: ListVaultsOptions = {}): Promise<Page<Vault>> =>
    this.#http.json({ method: "GET", path: "/v2/vaults", query: { ...options } });

  iterate = (options: Omit<ListVaultsOptions, "cursor"> = {}): AsyncGenerator<Vault> =>
    paginate((cursor) => this.list({ ...options, cursor }));

  get = (id: string): Promise<Vault> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(id)}` });

  create = (input: VaultInput, options?: IdempotentOptions): Promise<Vault> =>
    this.#http.json({ method: "POST", path: "/v2/vaults", body: input, headers: idem(options) });

  rename = (id: string, input: VaultInput): Promise<Vault> =>
    this.#http.json({ method: "PATCH", path: `/v2/vaults/${seg(id)}`, body: input });

  /** Delete a vault with its items. Every agent on it is disconnected. */
  delete = (id: string): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/vaults/${seg(id)}` });
}

const ifMatch = (o?: VersionOptions): Record<string, string> | undefined =>
  o?.ifMatch === undefined ? undefined : { "If-Match": `"${o.ifMatch}"` };

export class Items {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** The items of a vault. Never a value. */
  list = (vaultId: string, options: ListItemsOptions = {}): Promise<Page<Item>> =>
    this.#http.json({
      method: "GET",
      path: `/v2/vaults/${seg(vaultId)}/items`,
      query: { ...options, deleted: options.deleted === undefined ? undefined : String(options.deleted) },
    });

  iterate = (vaultId: string, options: Omit<ListItemsOptions, "cursor"> = {}): AsyncGenerator<Item> =>
    paginate((cursor) => this.list(vaultId, { ...options, cursor }));

  /** Add an API key or an LLM key to a vault. Apps are connected in their own flow. */
  create = (vaultId: string, input: CreateItemInput, options?: IdempotentOptions): Promise<Item> =>
    this.#http.json({
      method: "POST",
      path: `/v2/vaults/${seg(vaultId)}/items`,
      body: input,
      headers: idem(options),
    });

  get = (id: string): Promise<ItemDetails> =>
    this.#http.json({ method: "GET", path: `/v2/items/${seg(id)}` });

  /** Exactly one change: rename, move to another vault, plain http, or on/off. */
  update = (id: string, input: UpdateItemInput, options?: VersionOptions): Promise<Item> =>
    this.#http.json({ method: "PATCH", path: `/v2/items/${seg(id)}`, body: input, headers: ifMatch(options) });

  /** Give a key a new value. `ifMatch` is required: the version you read. */
  setValue = (id: string, value: string, options: Required<VersionOptions>): Promise<ItemDetails> =>
    this.#http.json({
      method: "PUT",
      path: `/v2/items/${seg(id)}/value`,
      body: { value },
      headers: ifMatch(options),
    });

  /**
   * Delete an item (restorable for 30 days). With `destroy: true`, destroy an
   * item that is already deleted, for good.
   */
  delete = (id: string, options: { destroy?: boolean } = {}): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/items/${seg(id)}`,
      query: { destroy: options.destroy ? "true" : undefined },
    });

  restore = (id: string, options?: IdempotentOptions): Promise<Item> =>
    this.#http.json({ method: "POST", path: `/v2/items/${seg(id)}/restore`, headers: idem(options) });

  versions = async (id: string): Promise<ItemVersion[]> =>
    (await this.#http.json<{ data: ItemVersion[] }>({ method: "GET", path: `/v2/items/${seg(id)}/versions` })).data;

  restoreVersion = (id: string, version: number, options?: IdempotentOptions): Promise<ItemVersionRestored> =>
    this.#http.json({
      method: "POST",
      path: `/v2/items/${seg(id)}/versions/${seg(String(version))}/restore`,
      headers: idem(options),
    });

  /** What every agent on the item's vault may do with it. */
  getPermissions = (id: string): Promise<ItemPermissions> =>
    this.#http.json({ method: "GET", path: `/v2/items/${seg(id)}/permissions` });

  setPermissions = (id: string, input: ItemPermissionsInput): Promise<ItemPermissions> =>
    this.#http.json({ method: "PUT", path: `/v2/items/${seg(id)}/permissions`, body: input });
}

export class Agents {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  list = (options: ListAgentsOptions = {}): Promise<Page<Agent>> =>
    this.#http.json({ method: "GET", path: "/v2/agents", query: { ...options } });

  iterate = (options: Omit<ListAgentsOptions, "cursor"> = {}): AsyncGenerator<Agent> =>
    paginate((cursor) => this.list({ ...options, cursor }));

  get = (id: string): Promise<Agent> =>
    this.#http.json({ method: "GET", path: `/v2/agents/${seg(id)}` });

  /**
   * Connect a new agent to a vault and make its credential, for a sandbox
   * your script starts. The answer carries `credential` once: pass it into
   * the sandbox (as ONECLI_AGENT_CREDENTIAL) and do not log it. Use
   * `gateway.address` and `gateway.scheme` from the answer as they are.
   */
  create(input: CreateAgentInput): Promise<CreatedAgent>;
  create(input: CreateAgentInput, held: HeldCredentialOptions): Promise<CreatedAgent | KeptAgent>;
  create(input: CreateAgentInput, held: HeldCredentialOptions = {}): Promise<CreatedAgent | KeptAgent> {
    if (!input.vaultId) throw new OneCLIError("agents.create needs a vaultId.");
    return createAgent(this.#http, input, held);
  }

  rename = (id: string, input: { name: string }): Promise<Agent> =>
    this.#http.json({ method: "PATCH", path: `/v2/agents/${seg(id)}`, body: input });

  /** Disconnect an agent. Its credential stops working within 60 seconds at most. */
  disconnect = (id: string): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/agents/${seg(id)}` });
}

const iso = (d: Date | string | undefined): string | undefined => (d instanceof Date ? d.toISOString() : d);

/**
 * POST /v2/agents. With `heldCredential` the server may answer 200 with the
 * agent the place already holds (no credential) instead of making one.
 */
export const createAgent = (
  http: Http,
  input: { vaultId?: string; name?: string; runtime?: string; expiresAt?: Date | string },
  held: HeldCredentialOptions,
): Promise<CreatedAgent | KeptAgent> => {
  const { expiresAt, ...rest } = input;
  const body = {
    ...rest,
    ...(expiresAt === undefined ? {} : { expiresAt: iso(expiresAt) }),
    ...(held.replace === undefined ? {} : { replace: held.replace }),
  };
  const headers = held.heldCredential ? { "OneCLI-Agent-Credential": held.heldCredential } : undefined;
  return http.json({ method: "POST", path: "/v2/agents", body, headers });
};

/** Your own managing keys. A key cannot make a key: make one in the dashboard. */
export class Keys {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Never the key itself. */
  list = (options: PageOptions = {}): Promise<Page<Key>> =>
    this.#http.json({ method: "GET", path: "/v2/keys", query: { ...options } });

  iterate = (): AsyncGenerator<Key> => paginate((cursor) => this.list({ cursor }));

  get = (id: string): Promise<Key> => this.#http.json({ method: "GET", path: `/v2/keys/${seg(id)}` });

  /** Turn one of your keys off for good. It stops at once. */
  revoke = (id: string): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/keys/${seg(id)}` });
}

/** Rules that hold for every vault of the organization. */
export class OrgRules {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Every rule, in priority order. */
  list = async (): Promise<OrgRule[]> =>
    (await this.#http.json<{ data: OrgRule[] }>({ method: "GET", path: "/v2/org/rules" })).data;

  get = (id: string): Promise<OrgRule> => this.#http.json({ method: "GET", path: `/v2/org/rules/${seg(id)}` });

  create = (input: OrgRuleCreate, options?: IdempotentOptions): Promise<OrgRule> =>
    this.#http.json({ method: "POST", path: "/v2/org/rules", body: input, headers: idem(options) });

  update = (id: string, input: OrgRuleUpdate): Promise<OrgRule> =>
    this.#http.json({ method: "PATCH", path: `/v2/org/rules/${seg(id)}`, body: input });

  delete = (id: string): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/org/rules/${seg(id)}` });
}

/** The gateway requests agents made, and their counts. */
export class Activities {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  list = (options: ListActivityOptions = {}): Promise<Page<Activity>> =>
    this.#http.json({
      method: "GET",
      path: "/v2/activity",
      query: { ...options, from: iso(options.from), to: iso(options.to) },
    });

  iterate = (options: Omit<ListActivityOptions, "cursor"> = {}): AsyncGenerator<Activity> =>
    paginate((cursor) => this.list({ ...options, cursor }));

  usage = (options: UsageOptions = {}): Promise<Usage> =>
    this.#http.json({ method: "GET", path: "/v2/usage", query: { ...options } });
}

export class Approvals {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** The requests waiting for a person, on every vault you can use or on one. */
  list = async (options: { vault?: string } = {}): Promise<ApprovalList> => {
    const res = await this.#http.json<ApprovalList & { nextCursor: null }>({
      method: "GET",
      path: "/v2/approvals",
      query: { vault: options.vault },
    });
    return { data: res.data, truncated: res.truncated };
  };

  /** Answer one waiting request. `vault` is the request's `vaultId`. */
  decide = (
    id: string,
    input: { vault: string; decision: ApprovalDecision },
  ): Promise<ApprovalDecided> =>
    this.#http.json({ method: "PATCH", path: `/v2/approvals/${seg(id)}`, body: input });
}
