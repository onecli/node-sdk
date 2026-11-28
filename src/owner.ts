import { OneCLIError } from "./errors.js";
import { Http, seg } from "./http.js";
import type {
  Agent,
  ApprovalDecided,
  ApprovalDecision,
  ApprovalList,
  ConnectToken,
  CreateAgentInput,
  CreatedAgent,
  CreatedConnectToken,
  CreateItemInput,
  Item,
  ItemDetails,
  ItemPermissions,
  ItemPermissionsInput,
  ItemVersion,
  ItemVersionRestored,
  ListAgentsOptions,
  ListItemsOptions,
  ListVaultsOptions,
  Page,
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

export class Vaults {
  readonly #http: Http;
  readonly connectToken: ConnectTokens;
  constructor(http: Http) {
    this.#http = http;
    this.connectToken = new ConnectTokens(http);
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
  create = (input: CreateAgentInput): Promise<CreatedAgent> => {
    const { expiresAt, ...rest } = input;
    if (!rest.vaultId) throw new OneCLIError("agents.create needs a vaultId.");
    const body = {
      ...rest,
      ...(expiresAt === undefined
        ? {}
        : { expiresAt: expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt }),
    };
    return this.#http.json({ method: "POST", path: "/v2/agents", body });
  };

  rename = (id: string, input: { name: string }): Promise<Agent> =>
    this.#http.json({ method: "PATCH", path: `/v2/agents/${seg(id)}`, body: input });

  /** Disconnect an agent. Its credential stops working within 60 seconds at most. */
  disconnect = (id: string): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/agents/${seg(id)}` });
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
