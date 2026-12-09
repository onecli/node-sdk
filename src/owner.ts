import { checkHome, DEFAULT_HOME } from "./session-env.js";
import { AgentSession } from "./agent-session.js";
import { OneCLIApiError, OneCLIError } from "./errors.js";
import { type Http, IDEMPOTENCY_HEADER, type RequestOptions, seg } from "./http.js";
import { lifetimeBody } from "./lifetime.js";
import type {
  AccessRequest,
  Activity,
  AgentSessionDetails,
  AgentSessionSummary,
  AllowAccessRequestInput,
  ApprovalDecided,
  ApprovalDecision,
  ApprovalList,
  CreateServiceInput,
  ExtendAgentSessionInput,
  Key,
  ListAccessRequestsOptions,
  ListActivityOptions,
  ListAgentSessionsOptions,
  ListServicesOptions,
  ListVaultsOptions,
  OrgRule,
  OrgRuleCreate,
  OrgRuleUpdate,
  Page,
  PageOptions,
  Service,
  ServiceDetails,
  ServicePermissions,
  ServicePermissionsInput,
  ServiceVersion,
  ServiceVersionRestored,
  Source,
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

/** Options of `services.delete`. */
export interface DeleteServiceOptions extends RequestOptions {
  /** true: destroy a service that is already deleted, for good. */
  destroy?: boolean;
}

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

/** The longest text the server's vault search takes. */
const MAX_SEARCH = 100;

/** For a start whose answer never came: the session may be running with nobody holding its token. */
const LOST_START =
  'The call may have run: a session may have started. Find it with agentSessions.list({ q: name, status: "live" }) and end it with agentSessions.end(id).';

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
   * One page of the password managers paired with a vault. A source's id is
   * what `agentSessions.create` takes in `sourceIds`. Never the pairing data.
   * `sessionsCanList` says whether a session can list the source in `sourceIds`.
   * A key with `use` may call this.
   */
  sources = (vaultId: string, page: PageOptions = {}, options?: RequestOptions): Promise<Page<Source>> =>
    this.#http.json({ method: "GET", path: `/v2/vaults/${seg(vaultId)}/sources`, query: { ...page }, options });

  iterateSources = (vaultId: string, options?: RequestOptions): AsyncGenerator<Source> =>
    paginate((cursor) => this.sources(vaultId, { cursor }, options));
}

const ifMatch = (o?: VersionOptions): Record<string, string> | undefined =>
  o?.ifMatch === undefined ? undefined : { "If-Match": `"${o.ifMatch}"` };

export class Services {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /**
   * The services of a vault. Never a value. A key with `use` may call this,
   * to pick the ids `agentSessions.create` takes.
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

  /** Add an API key or an LLM key to a vault. Apps are connected in their own flow. */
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

  /** Give a key a new value. `ifMatch` is required: the version you read. */
  setValue = (id: string, value: string, options: VersionOptions & { ifMatch: number }): Promise<ServiceDetails> =>
    this.#http.json({
      method: "PUT",
      path: `/v2/services/${seg(id)}/value`,
      body: { value },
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
      query: { destroy: options.destroy ? "true" : undefined },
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

export class AgentSessions {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /**
   * The agent sessions on the vaults you can use, newest first. A session
   * that ended or expired stays listed for 30 days. Never a token.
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
   * With a key, a session never ends after the key does: `expiresAt` in the
   * answer says when it ends.
   *
   * This call shows a token once. It sends no Idempotency-Key and is never
   * sent again after it may have run: a second send could start a second
   * session. Do not put a retry of your own around it either. When it fails
   * with no answer, a session may have started whose token nobody holds:
   * list the sessions that are not over (`agentSessions.list({ vault, q: name, status: "live" })`),
   * end the one with your name, and only then start again.
   *
   * Two live sessions on one vault cannot have the same name. A name that a
   * live session on the vault has answers 409, and `error.details[0].issue`
   * is `"name_taken"`. The name of a session that ended or ran out is free
   * at once.
   */
  create = async (input: StartAgentSessionInput, options?: RequestOptions): Promise<AgentSession> => {
    const { vaultId, vaultName, ttlSeconds, expiresAt, noExpiry, home, ...rest } = input;
    const byId = typeof vaultId === "string" && vaultId !== "";
    const byName = typeof vaultName === "string" && vaultName !== "";
    if (byId === byName) {
      throw new OneCLIError("agentSessions.create needs a vaultId or a vaultName, and not both.");
    }
    // Everything that can be refused here is refused before anything is started.
    const sandboxHome = checkHome(home ?? DEFAULT_HOME);
    const lifetime = lifetimeBody({ ttlSeconds, expiresAt, noExpiry });

    // `services` goes as it was given. Left out, it is left out: the server
    // answers 422, and the SDK never reads that as "all".
    const started = await this.#http.json<StartedAgentSession>({
      method: "POST",
      path: "/v2/agent-sessions",
      body: { ...rest, ...(byId ? { vaultId } : { vaultName }), ...lifetime },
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
   * Give a live session a new name. A name that another live session on the
   * vault has answers 409, and `error.details[0].issue` is `"name_taken"`.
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
   * Let a live session use one more service of its vault, or one of the
   * vault's sources. Adding one it already has changes nothing.
   * A source whose `sessionsCanList` is false answers 422.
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

/**
 * What live sessions ask a person for: one more service, or more time.
 *
 * Every call here asks a key for `approve`: the list and the read too, not
 * only the answer. A key with `use` or `manage` gets 403, so a key an agent
 * can reach never sees or answers what waits on a person.
 */
export class AccessRequests {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /**
   * The requests on the vaults you can use, in every state, newest first.
   * `status: "pending"` gives only the ones that wait for an answer. A key
   * needs `approve`.
   */
  list = (query: ListAccessRequestsOptions = {}, options?: RequestOptions): Promise<Page<AccessRequest>> =>
    this.#http.json({ method: "GET", path: "/v2/access-requests", query: { ...query }, options });

  iterate = (
    query: Omit<ListAccessRequestsOptions, "cursor"> = {},
    options?: RequestOptions,
  ): AsyncGenerator<AccessRequest> => paginate((cursor) => this.list({ ...query, cursor }, options));

  /** One request, as it stands now. A key needs `approve`. */
  get = (id: string, options?: RequestOptions): Promise<AccessRequest> =>
    this.#http.json({ method: "GET", path: `/v2/access-requests/${seg(id)}`, options });

  /**
   * Allow a request: the service is added to the session, or the session's
   * end moves forward. For a request that named what the vault lacked
   * (`wanted`), give the `serviceId` you added for it. A key needs `approve`.
   * A request that was answered or expired is refused (409).
   */
  allow = (id: string, input: AllowAccessRequestInput = {}, options?: RequestOptions): Promise<AccessRequest> =>
    this.#http.json({
      method: "PATCH",
      path: `/v2/access-requests/${seg(id)}`,
      body: { decision: "allow", ...(input.serviceId === undefined ? {} : { serviceId: input.serviceId }) },
      options,
    });

  /** Deny a request. Nothing changes for the session. A key needs `approve`. */
  deny = (id: string, options?: RequestOptions): Promise<AccessRequest> =>
    this.#http.json({
      method: "PATCH",
      path: `/v2/access-requests/${seg(id)}`,
      body: { decision: "deny" },
      options,
    });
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
