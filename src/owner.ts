import { checkHome, DEFAULT_HOME } from "./session-env.js";
import { AgentSession } from "./agent-session.js";
import { CreatedAuthKey } from "./auth-key.js";
import { OneCLIApiError, OneCLIError } from "./errors.js";
import { type Http, IDEMPOTENCY_HEADER, type RequestOptions, seg } from "./http.js";
import { lifetimeBody } from "./lifetime.js";
import { tokenKind } from "./token-prefixes.js";
import type {
  Activity,
  AgentSessionDetails,
  AgentSessionSummary,
  ApprovalDecided,
  ApprovalDecision,
  ApprovalList,
  AuthKey,
  AuthKeyInput,
  ConnectSourceInput,
  CreateServiceInput,
  ExtendAgentSessionInput,
  IdentityStartAgentSessionInput,
  Key,
  ListActivityOptions,
  ListAgentSessionsOptions,
  ListServicesOptions,
  ListSourceEntriesOptions,
  NewAuthKey,
  ListVaultsOptions,
  Machine,
  MachineInput,
  MachineUpdate,
  OrgMcpApp,
  OrgMcpAppChange,
  OrgMcpAppId,
  OrgRule,
  OrgRuleCreate,
  OrgRuleUpdate,
  Page,
  PageOptions,
  Service,
  ServiceDetails,
  ServicePermissions,
  ServicePermissionsInput,
  ServiceValueInput,
  ServiceVersion,
  ServiceVersionRestored,
  Source,
  SourceCheck,
  SourceDetails,
  SourceEntry,
  StartAgentSessionInput,
  StartedAgentSession,
  UpdateServiceInput,
  Usage,
  UsageOptions,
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

/** Options for a change guarded by the service's version (If-Match). */
export interface VersionOptions extends RequestOptions {
  /** The service's `version` as you read it. A newer one on the server answers 409. */
  ifMatch?: number;
}

/** Options of `keys.revoke`. */
export interface RevokeKeyOptions extends RequestOptions {
  /** true: also revoke the auth keys this key made. Left out: they keep working. */
  revokeAuthKeys?: boolean;
}

/** Options of `authKeys.revoke`. */
export interface RevokeAuthKeyOptions extends RequestOptions {
  /** true: also end the agent sessions this auth key started. Left out: they keep running. */
  endSessions?: boolean;
}

/** Options of `services.delete`. */
export interface DeleteServiceOptions extends RequestOptions {
  /** true: destroy a service that is already deleted, for good. */
  destroy?: boolean;
}

// Any key the caller gave goes on, an empty one too: the transport refuses a bad one.
const idem = (o?: IdempotentOptions): Record<string, string> | undefined =>
  o?.idempotencyKey === undefined ? undefined : { [IDEMPOTENCY_HEADER]: o.idempotencyKey };

/**
 * The query of an option that destroys something: sent only for `true`. A
 * value that is not a boolean is refused: a caller with no type checker who
 * passes the text "false" must not get what `true` does.
 */
const destroys = (name: string, value: unknown): Record<string, "true" | undefined> => {
  if (value !== undefined && typeof value !== "boolean") {
    throw new OneCLIError(`${name} must be true or false.`);
  }
  return { [name]: value ? "true" : undefined };
};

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

/** The longest text the server's vault search takes. */
const MAX_SEARCH = 100;

/** For a start whose answer never came: the session may be running with nobody holding its token. */
const LOST_START =
  'The call may have run: a session may have started. Find it with agentSessions.list({ q: name, status: "live" }) and end it with agentSessions.end(id).';

/** The owner part's rule for the vault of a start. */
const NEEDS_ONE_VAULT = "agentSessions.create needs a vaultId or a vaultName, and not both.";

/** The identity part's rule for a vault that was given and names nothing. */
const EMPTY_VAULT =
  "agentSessions.create: a vaultId or a vaultName that is given must be text that is not empty. Leave both out to start on the machine's own vault.";

/** For a new auth key whose answer never came: the key may exist with nobody holding it. */
const LOST_AUTH_KEY =
  "The call may have run: an auth key may have been made. List the machine's auth keys with authKeys.list(machineId) and revoke the one with your name with authKeys.revoke(machineId, keyId).";

/** Whether an answer of `authKeys.create` holds the auth key it was made to show. */
const holdsAuthKey = (answer: unknown): answer is NewAuthKey =>
  typeof answer === "object" &&
  answer !== null &&
  "key" in answer &&
  typeof answer.key === "string" &&
  tokenKind(answer.key) === "authKey";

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

/** What anyone who reaches a vault may read of it. An identity may call these. */
export class VaultReads {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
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

  /**
   * One page of the secret managers connected to a vault: one source per
   * provider. `usedBy` counts the keys that read their value from it. Never
   * the token or pairing code.
   */
  sources = (vaultId: string, page: PageOptions = {}, options?: RequestOptions): Promise<Page<Source>> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(vaultId)}/sources`, query: { ...page }, options });

  iterateSources = (vaultId: string, options?: RequestOptions): AsyncGenerator<Source> =>
    paginate((cursor) => this.sources(vaultId, { cursor }, options));
}

export class Vaults extends VaultReads {
  readonly #http: Http;
  constructor(http: Http) {
    super(http);
    this.#http = http;
  }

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

  /** Delete a vault with its services. Every agent session on it ends. */
  delete = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/vaults/${seg(id)}`, options });

  /**
   * Connect a secret manager to a vault, or replace the vault's connection
   * to that provider. Needs vault manage. Everyone who manages the vault can
   * then use anything the account can read. The token or pairing code is
   * sent once and never shown again. It sends no Idempotency-Key: it is sent
   * again only on a 429, which the server answers before the call runs. A token the provider refuses answers 422
   * (`connection_rejected` in `error.details[0].issue`).
   */
  connectSource = (vaultId: string, input: ConnectSourceInput, options?: RequestOptions): Promise<Source> =>
    this.#http.json({ method: "POST", path: `/v2/vaults/${seg(vaultId)}/sources`, body: input, options });
}

/** A connected secret manager, by its id. `vaults.sources` lists them and `vaults.connectSource` connects one. */
export class Sources {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** One source, with `live`: whether it works now. */
  get = (id: string, options?: RequestOptions): Promise<SourceDetails> =>
    this.#http.json({ method: "GET", path: `/v2/sources/${seg(id)}`, options });

  /** Disconnect a source. Needs vault manage. The keys that read from it send nothing until it is connected again. */
  disconnect = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/sources/${seg(id)}`, options });

  /**
   * One page of a source's folders, items and fields, names only, never a
   * value. A field's `ref` is what a key's `source.ref` takes. Browse sources
   * (1Password) list level by level with `parent`. Search sources
   * (Bitwarden) need `search`: the website. Needs vault manage.
   */
  entries = (
    id: string,
    query: ListSourceEntriesOptions = {},
    options?: RequestOptions,
  ): Promise<Page<SourceEntry>> =>
    this.#http.json({ method: "GET", path: `/v2/sources/${seg(id)}/entries`, query: { ...query }, options });

  iterateEntries = (
    id: string,
    query: Omit<ListSourceEntriesOptions, "cursor"> = {},
    options?: RequestOptions,
  ): AsyncGenerator<SourceEntry> => paginate((cursor) => this.entries(id, { ...query, cursor }, options));

  /**
   * Whether the source can read the item at `ref` now. Answers `{ found: true }`
   * and never the value. Otherwise it throws: 422 with `not_found`,
   * `not_header_safe` or `invalid_ref` in `error.details[0].issue`, 409
   * `not_connected`, 503 or 429. Like every POST with no Idempotency-Key, it
   * is sent again only on a 429.
   */
  check = (id: string, ref: string, options?: RequestOptions): Promise<SourceCheck> =>
    this.#http.json({ method: "POST", path: `/v2/sources/${seg(id)}/checks`, body: { ref }, options });
}

const ifMatch = (o?: VersionOptions): Record<string, string> | undefined =>
  o?.ifMatch === undefined ? undefined : { "If-Match": `"${o.ifMatch}"` };

/** The list of a vault's services. An identity may call these. */
export class ServiceReads {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /**
   * The services of a vault. Never a value. Their ids are what
   * `agentSessions.create` takes. For an identity, `deleted: true` answers 403.
   */
  list = (vaultId: string, query: ListServicesOptions = {}, options?: RequestOptions): Promise<Page<Service>> =>
    this.#http.json({
      method: "GET",
      path: `/v2/vaults/${seg(vaultId)}/services`,
      query: { ...query, deleted: query.deleted === undefined ? undefined : String(query.deleted) },
      options,
    });

  iterate = (
    vaultId: string,
    query: Omit<ListServicesOptions, "cursor"> = {},
    options?: RequestOptions,
  ): AsyncGenerator<Service> => paginate((cursor) => this.list(vaultId, { ...query, cursor }, options));
}

export class Services extends ServiceReads {
  readonly #http: Http;
  constructor(http: Http) {
    super(http);
    this.#http = http;
  }

  /**
   * Add an API key or an LLM key to a vault, with exactly one of `value` and
   * `source` (an item in a source connected to the vault, which needs vault
   * manage). Apps are connected in their own flow.
   */
  create = (vaultId: string, input: CreateServiceInput, options?: IdempotentOptions): Promise<Service> =>
    this.#http.json({
      method: "POST",
      path: `/v2/vaults/${seg(vaultId)}/services`,
      body: input,
      headers: idem(options),
      keyed: true,
      options,
    });

  get = (id: string, options?: RequestOptions): Promise<ServiceDetails> =>
    this.#http.json({ method: "GET", path: `/v2/services/${seg(id)}`, options });

  /** Exactly one change: rename, move to another vault, plain http, or on/off. */
  update = (id: string, input: UpdateServiceInput, options?: VersionOptions): Promise<Service> =>
    this.#http.json({
      method: "PATCH",
      path: `/v2/services/${seg(id)}`,
      body: input,
      headers: ifMatch(options),
      options,
    });

  /**
   * Give a key a new value: a value (a string, or `{ value }`), or `{ source }`
   * to read it from an item in a source connected to its vault (needs vault
   * manage). `ifMatch` is required: the version you read.
   */
  setValue = (
    id: string,
    input: string | ServiceValueInput,
    options: VersionOptions & { ifMatch: number },
  ): Promise<ServiceDetails> =>
    this.#http.json({
      method: "PUT",
      path: `/v2/services/${seg(id)}/value`,
      body: typeof input === "string" ? { value: input } : input,
      headers: ifMatch(options),
      options,
    });

  /**
   * Delete a service (restorable for 30 days). With `destroy: true`, destroy
   * a service that is already deleted, for good.
   */
  delete = (id: string, options: DeleteServiceOptions = {}): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/services/${seg(id)}`,
      query: destroys("destroy", options.destroy),
      options,
    });

  restore = (id: string, options?: IdempotentOptions): Promise<Service> =>
    this.#http.json({
      method: "POST",
      path: `/v2/services/${seg(id)}/restore`,
      headers: idem(options),
      keyed: true,
      options,
    });

  versions = async (id: string, options?: RequestOptions): Promise<ServiceVersion[]> =>
    (
      await this.#http.json<{ data: ServiceVersion[] }>({
        method: "GET",
        path: `/v2/services/${seg(id)}/versions`,
        options,
      })
    ).data;

  restoreVersion = (id: string, version: number, options?: IdempotentOptions): Promise<ServiceVersionRestored> =>
    this.#http.json({
      method: "POST",
      path: `/v2/services/${seg(id)}/versions/${seg(String(version))}/restore`,
      headers: idem(options),
      keyed: true,
      options,
    });

  /** What an agent session that was given the service may do with it. */
  getPermissions = (id: string, options?: RequestOptions): Promise<ServicePermissions> =>
    this.#http.json({ method: "GET", path: `/v2/services/${seg(id)}/permissions`, options });

  setPermissions = (id: string, input: ServicePermissionsInput, options?: RequestOptions): Promise<ServicePermissions> =>
    this.#http.json({ method: "PUT", path: `/v2/services/${seg(id)}/permissions`, body: input, options });
}

/**
 * Agent sessions: start, read, change and end. Both the owner part and the
 * identity part have it. `Start` is what `create` takes in that part.
 */
export class AgentSessions<Start extends IdentityStartAgentSessionInput = StartAgentSessionInput> {
  readonly #http: Http;
  /** The identity part: a machine has one vault, so a start may name none. */
  readonly #vaultOptional: boolean;
  constructor(http: Http, rules: { vaultOptional: boolean } = { vaultOptional: false }) {
    this.#http = http;
    this.#vaultOptional = rules.vaultOptional;
  }

  /**
   * The agent sessions on the vaults you can use, newest first. For an
   * identity: only the sessions it started. A session that ended or expired
   * stays listed for 30 days. Never a token.
   */
  list = (query: ListAgentSessionsOptions = {}, options?: RequestOptions): Promise<Page<AgentSessionSummary>> =>
    this.#http.json({ method: "GET", path: "/v2/agent-sessions", query: { ...query }, options });

  iterate = (
    query: Omit<ListAgentSessionsOptions, "cursor"> = {},
    options?: RequestOptions,
  ): AsyncGenerator<AgentSessionSummary> => paginate((cursor) => this.list({ ...query, cursor }, options));

  /** One session with the services it may use. Never its token. */
  get = (id: string, options?: RequestOptions): Promise<AgentSessionDetails> =>
    this.#http.json({ method: "GET", path: `/v2/agent-sessions/${seg(id)}`, options });

  /**
   * Start an agent session on one vault, for the services you name, for a
   * sandbox your script starts.
   *
   * `services` is required: the ids of the services the session may use, or
   * `"all"` for every service the vault has now. Nothing is given by default.
   *
   * The answer has everything the sandbox needs: pass `session.env` when you
   * create the sandbox, allow `session.allowHosts` if you lock its network,
   * run `session.setupCommand` in it once, and call `session.end()` when the
   * work is done (or hold the session with `await using`).
   *
   * The session stops by itself after one hour unless you give `ttlSeconds`
   * or `expiresAt`. It runs until someone ends it only with `noExpiry: true`.
   * With a managing key, a session never ends after the key does:
   * `expiresAt` in the answer says when it ends. With a machine's auth key or
   * a device key the session belongs to the machine or the device, not to
   * the key: the key running out or being revoked does not end it. Deleting
   * the machine or signing the device out does. A machine may leave the vault
   * out.
   *
   * This call shows a token once. It sends no Idempotency-Key and is never
   * sent again after it may have run: a second send could start a second
   * session. Do not put a retry of your own around it either. When it fails
   * with no answer, a session may have started whose token nobody holds:
   * list the sessions that are not over (`agentSessions.list({ vault, q: name, status: "live" })`),
   * end the one with your name, and only then start again.
   *
   * A name is a label. Another session on the vault may have the same name,
   * so a second start is not refused for it. A session is found by its id.
   */
  create = async (input: Start, options?: RequestOptions): Promise<AgentSession> => {
    const { vaultId, vaultName, ttlSeconds, expiresAt, noExpiry, home, ...rest } = input;
    const byId = typeof vaultId === "string" && vaultId !== "";
    const byName = typeof vaultName === "string" && vaultName !== "";
    if (byId && byName) {
      throw new OneCLIError(
        this.#vaultOptional
          ? "agentSessions.create takes a vaultId or a vaultName, not both."
          : NEEDS_ONE_VAULT,
      );
    }
    if (!byId && !byName) {
      if (!this.#vaultOptional) throw new OneCLIError(NEEDS_ONE_VAULT);
      // Only both left out means the identity's own vault. An empty one is
      // most often a variable that was never set.
      if (vaultId !== undefined || vaultName !== undefined) throw new OneCLIError(EMPTY_VAULT);
    }
    // Everything that can be refused here is refused before anything is started.
    const sandboxHome = checkHome(home ?? DEFAULT_HOME);
    const lifetime = lifetimeBody({ ttlSeconds, expiresAt, noExpiry });

    // `services` goes as it was given. Left out, it is left out: the server
    // answers 422, and the SDK never reads that as "all".
    const started = await this.#http.json<StartedAgentSession>({
      method: "POST",
      path: "/v2/agent-sessions",
      body: { ...rest, ...(byId ? { vaultId } : byName ? { vaultName } : {}), ...lifetime },
      ifLost: LOST_START,
      options,
    });
    return new AgentSession(started, {
      apiUrl: this.#http.baseUrl,
      home: sandboxHome,
      end: () => this.#endOnce(started.id),
    });
  };

  /**
   * Give a live session a new name. A name is a label: another session on
   * the vault may have the same name. A session is found by its id.
   */
  rename = (id: string, input: { name: string }, options?: RequestOptions): Promise<AgentSessionDetails> =>
    this.#http.json({ method: "PATCH", path: `/v2/agent-sessions/${seg(id)}`, body: { name: input.name }, options });

  /**
   * Move a live session's end: `ttlSeconds` from now, a moment, or
   * `noExpiry: true`. The new end replaces the old one.
   */
  extend = (id: string, input: ExtendAgentSessionInput, options?: RequestOptions): Promise<AgentSessionDetails> => {
    const lifetime = lifetimeBody(input);
    if (Object.keys(lifetime).length === 0) {
      throw new OneCLIError("agentSessions.extend needs one of ttlSeconds, expiresAt and noExpiry.");
    }
    return this.#http.json({ method: "PATCH", path: `/v2/agent-sessions/${seg(id)}`, body: lifetime, options });
  };

  /**
   * Let a live session use one more service of its vault. Adding one it
   * already has changes nothing.
   */
  addService = (id: string, serviceId: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({
      method: "PUT",
      path: `/v2/agent-sessions/${seg(id)}/services/${seg(serviceId)}`,
      options,
    });

  /** Take a service away from a session. The service itself stays in the vault. */
  removeService = (id: string, serviceId: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/agent-sessions/${seg(id)}/services/${seg(serviceId)}`,
      options,
    });

  /**
   * End a session. Its token stops working at once for new requests. A
   * connection already open stops on its next request. Everything else the
   * session has open is closed: a response still streaming, a WebSocket, a
   * tunnel, a database connection. Closing starts within 10 seconds, or within
   * 70 seconds if the gateway could not be told. A response still streaming
   * arrives broken, not whole. One that ends within a second of starting may
   * still arrive whole. `fetch` throws `TypeError: terminated`. A database
   * statement in flight is cancelled. The session stays listed as ended for 30
   * days. Ending it again changes nothing.
   */
  end = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/agent-sessions/${seg(id)}`, options });

  /** `session.end()`: a session the server no longer has counts as done. */
  #endOnce = async (id: string): Promise<void> => {
    try {
      await this.end(id);
    } catch (error) {
      if (error instanceof OneCLIApiError && error.statusCode === 404) return;
      throw error;
    }
  };
}

const iso = (d: Date | string | undefined): string | undefined => (d instanceof Date ? d.toISOString() : d);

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

  /**
   * Turn one of your keys off for good. It stops at once, and the agent
   * sessions it started end. The auth keys it made keep working, unless
   * `revokeAuthKeys: true`.
   */
  revoke = (id: string, options: RevokeKeyOptions = {}): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/keys/${seg(id)}`,
      query: destroys("revokeAuthKeys", options.revokeAuthKeys),
      options,
    });
}

/**
 * The machine identities of a vault. A machine belongs to one vault, starts
 * agent sessions on it with an auth key and can do nothing else.
 */
export class Machines {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** One page of a vault's machines, newest first. Never an auth key. */
  list = (vaultId: string, page: PageOptions = {}, options?: RequestOptions): Promise<Page<Machine>> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(vaultId)}/machines`, query: { ...page }, options });

  iterate = (vaultId: string, options?: RequestOptions): AsyncGenerator<Machine> =>
    paginate((cursor) => this.list(vaultId, { cursor }, options));

  /** Make a machine that belongs to a vault. It has no auth key yet: `authKeys.create` makes one. */
  create = (vaultId: string, input: MachineInput, options?: IdempotentOptions): Promise<Machine> =>
    this.#http.json({
      method: "POST",
      path: `/v2/vaults/${seg(vaultId)}/machines`,
      body: input,
      headers: idem(options),
      keyed: true,
      options,
    });

  /** One machine. A device's id answers 404. */
  get = (id: string, options?: RequestOptions): Promise<Machine> =>
    this.#http.json({ method: "GET", path: `/v2/machines/${seg(id)}`, options });

  /**
   * Rename, describe, pause or turn on a machine. `paused: true` refuses
   * its auth keys and pauses its agent sessions at once. `paused: false`
   * brings back the same keys and the sessions that are not over.
   */
  update = (id: string, input: MachineUpdate, options?: RequestOptions): Promise<Machine> =>
    this.#http.json({ method: "PATCH", path: `/v2/machines/${seg(id)}`, body: input, options });

  /** Delete a machine for good. Its auth keys are revoked and the agent sessions it started end, at once. */
  delete = (id: string, options?: RequestOptions): Promise<void> =>
    this.#http.json({ method: "DELETE", path: `/v2/machines/${seg(id)}`, options });
}

/** The auth keys of a machine. A machine may hold several live ones, so one can replace another with no gap. */
export class AuthKeys {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Newest first: the live keys and the ones that ran out. A revoked key is not listed. Never the key itself. */
  list = (machineId: string, page: PageOptions = {}, options?: RequestOptions): Promise<Page<AuthKey>> =>
    this.#http.json({
      method: "GET",
      path: `/v2/machines/${seg(machineId)}/auth-keys`,
      query: { ...page },
      options,
    });

  iterate = (machineId: string, options?: RequestOptions): AsyncGenerator<AuthKey> =>
    paginate((cursor) => this.list(machineId, { cursor }, options));

  /**
   * Make an auth key for a machine. It has no end date, and stops by
   * itself after 90 days unused.
   *
   * This call shows the key once. It sends no Idempotency-Key and is never
   * sent again after it may have run: a second send could make a second key.
   * Do not put a retry of your own around it either. When it fails with no
   * answer, a key may have been made that nobody holds: list the machine's
   * auth keys, revoke the one with your name, and only then make another.
   * The same error comes when the server's answer cannot be read.
   *
   * Two live auth keys of one machine cannot have the same name: 409, and
   * `error.details[0].issue` is `"name_taken"`.
   */
  create = async (machineId: string, input: AuthKeyInput, options?: RequestOptions): Promise<CreatedAuthKey> => {
    const created = await this.#http.json<unknown>({
      method: "POST",
      path: `/v2/machines/${seg(machineId)}/auth-keys`,
      body: input,
      ifLost: LOST_AUTH_KEY,
      options,
    });
    // The call ran, so a key exists. An answer without it is refused here,
    // not later where `key` is read.
    if (!holdsAuthKey(created)) throw new OneCLIError(`OneCLI answered without the auth key. ${LOST_AUTH_KEY}`);
    return new CreatedAuthKey(created);
  };

  /**
   * Turn one auth key off for good. It stops at once. The agent sessions it
   * started keep running, unless `endSessions: true`.
   */
  revoke = (machineId: string, keyId: string, options: RevokeAuthKeyOptions = {}): Promise<void> =>
    this.#http.json({
      method: "DELETE",
      path: `/v2/machines/${seg(machineId)}/auth-keys/${seg(keyId)}`,
      query: destroys("endSessions", options.endSessions),
      options,
    });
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

/** The chat apps that may connect to the organization's vaults over MCP. */
export class OrgMcpApps {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /** Every known chat app, and `other` for the rest, each with whether it may connect. */
  list = async (options?: RequestOptions): Promise<OrgMcpApp[]> =>
    (await this.#http.json<{ data: OrgMcpApp[] }>({ method: "GET", path: "/v2/org/mcp-apps", options })).data;

  /**
   * Let a chat app connect, or stop it. Admins only. `allowed: false` ends
   * every agent session the app started in the organization, at once:
   * `endedSessionCount` says how many.
   */
  set = (id: OrgMcpAppId, input: { allowed: boolean }, options?: RequestOptions): Promise<OrgMcpAppChange> =>
    this.#http.json({ method: "PATCH", path: `/v2/org/mcp-apps/${seg(id)}`, body: input, options });
}

/** The requests agent sessions made through the gateway, and their counts. */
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
