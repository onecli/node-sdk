import { startSessionRequest, type AgentSessionRequest } from "./agent-session-request.js";
import { checkHome, DEFAULT_HOME } from "./session-env.js";
import { OneCLIApiError, OneCLIError } from "./errors.js";
import {
  DEFAULT_TIMEOUT,
  DEFAULT_URL,
  Http,
  type HttpSettings,
  realClock,
  type RequestOptions,
  type ResponseInfo,
  seg,
} from "./http.js";
import { assertAuthKey, assertSessionToken, assertOwnerKey } from "./keys.js";
import { MAX_TTL_SECONDS } from "./lifetime.js";
import {
  AccessRequests,
  Activities,
  AgentSessions,
  Approvals,
  AuthKeys,
  Keys,
  Machines,
  OrgRules,
  paginate,
  ServiceReads,
  Services,
  VaultReads,
  Vaults,
} from "./owner.js";
import { DEFAULT_MAX_RETRIES } from "./retry.js";
import { endOwnSession, SandboxSession } from "./sandbox-session.js";
import type {
  AccessRequest,
  AccessRequestAsk,
  SessionCheck,
  SessionCheckUnknown,
  OwnService,
  AgentSessionSelf,
  Health,
  IdentitySelf,
  IdentityStartAgentSessionInput,
  Page,
  PageOptions,
  RequestSessionInput,
} from "./v2/types.js";

/** Options every part takes for how its calls are sent. */
export interface TransportOptions {
  /** Milliseconds one try of a call may take. Default 10000. */
  timeout?: number;
  /**
   * How often a call that failed is tried again, when trying again is safe.
   * Default 2. 0 turns it off. A call that could do its work twice, such as
   * `agentSessions.create`, is tried again only when the server was too busy
   * to start it (429).
   */
  maxRetries?: number;
  /**
   * Called after every try, a retried one too, with the method, the path,
   * the status, the request id, the try's number and how long it took. The
   * status is `null` for a try that got no answer. Never a header or a body,
   * so no secret passes through it. What it throws is ignored.
   */
  onResponse?: (info: ResponseInfo) => void;
}

/** Options of the owner part. */
export interface OneCLIOptions extends TransportOptions {
  /**
   * A managing key (`oc_key_...`). Falls back to `ONECLI_API_KEY`. An agent
   * session's token and a machine's auth key are refused. A device key that
   * may manage acts as its person.
   */
  key?: string;
  /** API base URL. Falls back to `ONECLI_URL`, then `https://api.onecli.sh`. */
  url?: string;
}

/** Options of the session's own part. */
export interface OneCLIAgentSessionOptions extends TransportOptions {
  /** The session's token (`oc_agent_...`). Falls back to `ONECLI_AGENT_TOKEN`. */
  token?: string;
  /** API base URL. Falls back to `ONECLI_URL`, `ONECLI_API_HOST`, then `https://api.onecli.sh`. */
  url?: string;
}

/** Options of the identity part. */
export interface OneCLIIdentityOptions extends TransportOptions {
  /**
   * A machine identity's auth key (`oc_auth_...`) or a device key
   * (`oc_device_...`, made by `onecli login`). Falls back to `ONECLI_AUTH_KEY`.
   */
  authKey?: string;
  /** API base URL. Falls back to `ONECLI_URL`, `ONECLI_API_HOST`, then `https://api.onecli.sh`. */
  url?: string;
}

/** Options of `OneCLIAgentSession#sandbox`. */
export interface SandboxOptions extends RequestOptions {
  /**
   * The folder in the sandbox where the setup command puts the certificate
   * files. Default `/tmp/onecli`. An absolute path.
   */
  home?: string;
}

const settingsOf = (options: TransportOptions): HttpSettings => ({
  timeout: options.timeout ?? DEFAULT_TIMEOUT,
  maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
  onResponse: options.onResponse,
});

const env = (name: string): string | undefined => {
  const v = process.env[name];
  return v === undefined || v === "" ? undefined : v;
};

/** Options of `OneCLIAgentSession#waitForRequest`. */
export interface AccessRequestWaitOptions {
  /**
   * How long to wait for a person's answer, in seconds. Default 900 (15
   * minutes), as `onecli request` waits. The request itself lives 24 hours.
   */
  timeoutSeconds?: number;
  /** Stops the wait at once, during a read or between two. */
  signal?: AbortSignal;
}

/** The least time a session may ask for. */
const MIN_MORE_SECONDS = 60;
/** How long `waitForRequest` waits unless told otherwise, as `onecli request` does. */
const DEFAULT_REQUEST_WAIT_SECONDS = 15 * 60;
/** The server asks for a few seconds between two reads of one request. */
const REQUEST_POLL_MS = 3_000;

/**
 * The session's own part: what an agent can do with its session's token. It
 * sees the services the session was given, never a value, and it can ask a
 * person for one more service or for more time. It can never give itself
 * either.
 */
export class OneCLIAgentSession {
  readonly #http: Http;
  readonly #token: string;
  #ending: Promise<void> | undefined;

  constructor(options: OneCLIAgentSessionOptions = {}) {
    const token = options.token ?? env("ONECLI_AGENT_TOKEN") ?? "";
    assertSessionToken(token);
    const url = options.url ?? env("ONECLI_URL") ?? env("ONECLI_API_HOST") ?? DEFAULT_URL;
    this.#http = new Http(url, token, settingsOf(options));
    this.#token = token;
  }

  /** This session: its name, its vault, when it ends and where its gateway is (`onecli status`). */
  status = (options?: RequestOptions): Promise<AgentSessionSelf> =>
    this.#http.json({ method: "GET", path: "/v2/agent-sessions/me", options });

  /**
   * This session, ready for a sandbox: `env`, `setupCommand`, `allowHosts`
   * and `baseUrl`, the same as `agentSessions.create` gives a new session.
   * For a token you already hold. One call (`GET /v2/agent-sessions/me`),
   * and everything the server sent is checked before it answers.
   */
  sandbox = async (options: SandboxOptions = {}): Promise<SandboxSession> => {
    const { home, ...request } = options;
    const sandboxHome = checkHome(home ?? DEFAULT_HOME);
    const self = await this.status(request);
    const session = new SandboxSession(
      {
        id: self.id,
        name: self.name,
        // An answer with no vault is caught by the env check below.
        vaultId: self.vault?.id ?? "",
        expiresAt: self.expiresAt,
        gateway: self.gateway,
        token: this.#token,
      },
      { apiUrl: this.#http.baseUrl, home: sandboxHome, end: () => this.end() },
    );
    // The token is yours already, so nothing is lost by checking now: a bad
    // answer fails here, not when the sandbox starts.
    void session.env;
    return session;
  };

  /**
   * One page of the services this session was given (`onecli services`).
   * Never a value. A service of the vault that the session was not given is
   * not listed: ask for it with `request`.
   */
  services = (page: PageOptions = {}, options?: RequestOptions): Promise<Page<OwnService>> =>
    this.#http.json({ method: "GET", path: "/v2/agent-sessions/me/services", query: { ...page }, options });

  /** Every service this session was given, page by page. */
  iterateServices = (options?: RequestOptions): AsyncGenerator<OwnService> =>
    paginate((cursor) => this.services({ cursor }, options));

  /**
   * Ask what would happen to one call, without sending it (`onecli check`).
   * When the server cannot tell (503), the answer is `decision: "unknown"`.
   * A `no_service` answer whose `code` is `not_in_session` names a service
   * of the vault in `service`: `request({ service: answer.service.id })`
   * asks for it. With `code: "permission_not_set"` or `"permission_never"`
   * the session has the service, and only a person can change what agents
   * may do with it.
   */
  check = async (method: string, url: string, options?: RequestOptions): Promise<SessionCheck | SessionCheckUnknown> => {
    if (!/^[A-Za-z]{1,16}$/.test(method)) throw new OneCLIError("check: the method must be letters only, like GET.");
    if (!/^https?:\/\/[^\s/?#]+/i.test(url) || url.length > 8192) {
      throw new OneCLIError("check: the url must be a full http or https address.");
    }
    try {
      return await this.#http.json<SessionCheck>({
        method: "POST",
        path: "/v2/agent-sessions/me/check",
        body: { method: method.toUpperCase(), url },
        options,
      });
    } catch (error) {
      if (error instanceof OneCLIApiError && error.statusCode === 503) {
        return { decision: "unknown", reason: error.reason };
      }
      throw error;
    }
  };

  /**
   * Ask a person for one more service, or for more time (`onecli request`).
   * `service` is the id of a service of the vault, an app's id like
   * `github`, or a host like `api.example.com`. Show the answer's `url` to
   * your person, then `waitForRequest(answer.id)`. Asking again for the same
   * thing while it is pending answers the first request. It never asks for a
   * key, and nothing is given until a person allows it.
   */
  request = (ask: AccessRequestAsk, options?: RequestOptions): Promise<AccessRequest> => {
    const service = typeof ask.service === "string" ? ask.service.trim() : undefined;
    const moreSeconds = ask.moreSeconds;
    if ((service === undefined) === (moreSeconds === undefined)) {
      throw new OneCLIError("request: ask for a service or for moreSeconds, and not both.");
    }
    if (service !== undefined && (service === "" || service.length > 255)) {
      throw new OneCLIError("request: name a service by its id, an app like github or a host like api.example.com.");
    }
    if (
      moreSeconds !== undefined &&
      (!Number.isInteger(moreSeconds) || moreSeconds < MIN_MORE_SECONDS || moreSeconds > MAX_TTL_SECONDS)
    ) {
      throw new OneCLIError(
        `request: moreSeconds must be a whole number of seconds from ${MIN_MORE_SECONDS} to ${MAX_TTL_SECONDS} (90 days).`,
      );
    }
    if (ask.reason !== undefined && (typeof ask.reason !== "string" || ask.reason === "" || ask.reason.length > 500)) {
      throw new OneCLIError("request: the reason must be 1 to 500 characters, or left out.");
    }
    return this.#http.json({
      method: "POST",
      path: "/v2/access-requests",
      body: {
        ...(service === undefined ? { moreSeconds } : { service }),
        ...(ask.reason === undefined ? {} : { reason: ask.reason }),
      },
      options,
    });
  };

  /** One of this session's own access requests, as it stands now. */
  getRequest = (id: string, options?: RequestOptions): Promise<AccessRequest> =>
    this.#http.json({ method: "GET", path: `/v2/access-requests/${seg(id)}`, options });

  /**
   * Read one of this session's access requests every few seconds until a
   * person answers it, and answer it as it stands then: `allowed`, `denied`
   * or `expired`. When `timeoutSeconds` pass first, the answer is the
   * request still `pending`: read `status`, this never throws for an answer
   * you did not hope for. An allowed service works on the next call through
   * the gateway.
   */
  waitForRequest = async (id: string, options: AccessRequestWaitOptions = {}): Promise<AccessRequest> => {
    const { timeoutSeconds = DEFAULT_REQUEST_WAIT_SECONDS, signal } = options;
    if (typeof timeoutSeconds !== "number" || !Number.isFinite(timeoutSeconds) || timeoutSeconds < 0) {
      throw new OneCLIError("waitForRequest: timeoutSeconds must be a number of seconds, 0 or more.");
    }
    const path = `/v2/access-requests/${seg(id)}`;
    const request: RequestOptions = signal ? { signal } : {};
    const deadline = realClock.now() + timeoutSeconds * 1000;
    let pollEveryMs = REQUEST_POLL_MS;
    for (;;) {
      let current: AccessRequest | undefined;
      try {
        current = await this.#http.json<AccessRequest>({ method: "GET", path, options: request });
        if (current.status !== "pending") return current;
      } catch (error) {
        // Too many reads: wait as long as the server says, and go on.
        if (!(error instanceof OneCLIApiError) || error.statusCode !== 429) throw error;
        pollEveryMs = Math.max(pollEveryMs, (error.retryAfter ?? 0) * 1000);
      }
      const left = deadline - realClock.now();
      if (left <= 0) {
        if (current) return current;
        throw new OneCLIError("The wait for the access request ended before the server answered a read.");
      }
      try {
        await realClock.sleep(Math.min(pollEveryMs, left), signal);
      } catch {
        throw new OneCLIError("The wait for the access request was cancelled.");
      }
    }
  };

  /**
   * End this session (`onecli disconnect`). Its token stops working at once
   * for new requests. A connection already open stops on its next request.
   * Everything else the session has open is closed: a response still
   * streaming, a WebSocket, a tunnel, a database connection. Closing starts
   * within 10 seconds, or within 70 seconds if the gateway could not be told. A
   * response still streaming arrives broken, not whole. One that ends within a
   * second of starting may still arrive whole. `fetch` throws
   * `TypeError: terminated`. A database statement in flight is cancelled.
   * Safe to call twice, and a session that is already over counts as done.
   * An `end()` while another runs answers the same promise: its answer, its
   * error, and the first call's `signal` and `timeout`. Its own are not used.
   */
  end = (options?: RequestOptions): Promise<void> => {
    this.#ending ??= endOwnSession(this.#http, options).catch((error: unknown) => {
      this.#ending = undefined;
      throw error;
    });
    return this.#ending;
  };

  toJSON = (): object => ({ part: "agentSession", url: this.#http.baseUrl });
}

/**
 * The identity part: what code can do with a machine's auth key or a device
 * key. It starts agent sessions on the vaults its identity reaches, and
 * reads, changes and ends the ones it started. It reads those vaults, their
 * services and their sources, never a value. It can manage nothing: no
 * vault, no service, no key, and nothing that waits on a person.
 *
 * Keep the auth key beside your own code. It never goes into a sandbox:
 * the sandbox gets the session's `env`, which holds the session's token only.
 */
export class OneCLIIdentity {
  readonly #http: Http;
  readonly vaults: VaultReads;
  readonly services: ServiceReads;
  readonly agentSessions: AgentSessions<IdentityStartAgentSessionInput>;

  constructor(options: OneCLIIdentityOptions = {}) {
    const authKey = options.authKey ?? env("ONECLI_AUTH_KEY") ?? "";
    assertAuthKey(authKey);
    const url = options.url ?? env("ONECLI_URL") ?? env("ONECLI_API_HOST") ?? DEFAULT_URL;
    this.#http = new Http(url, authKey, settingsOf(options));
    this.vaults = new VaultReads(this.#http);
    this.services = new ServiceReads(this.#http);
    this.agentSessions = new AgentSessions(this.#http, { vaultOptional: true });
  }

  /**
   * This identity (`kind` is `machine` or `device`), its organization and
   * the key that called, with the key's end date. Never the key itself. The
   * vaults it reaches are listed by `vaults.list()`.
   */
  me = (options?: RequestOptions): Promise<IdentitySelf> =>
    this.#http.json({ method: "GET", path: "/v2/identity", options });

  toJSON = (): object => ({ part: "identity", url: this.#http.baseUrl });
}

/**
 * The owner part: made with a managing key. It manages vaults, their
 * services, machine identities and their auth keys, agent sessions, access requests
 * and approvals on `/v2`. `OneCLI.identity()` makes the identity part, and
 * `OneCLI.agentSession()` the session's own part.
 */
export class OneCLI {
  readonly #http: Http;
  readonly vaults: Vaults;
  readonly services: Services;
  readonly agentSessions: AgentSessions;
  readonly accessRequests: AccessRequests;
  readonly approvals: Approvals;
  readonly keys: Keys;
  readonly machines: Machines;
  readonly authKeys: AuthKeys;
  readonly orgRules: OrgRules;
  readonly activity: Activities;

  constructor(options: OneCLIOptions = {}) {
    const key = options.key ?? env("ONECLI_API_KEY") ?? "";
    assertOwnerKey(key);
    const url = options.url ?? env("ONECLI_URL") ?? DEFAULT_URL;
    this.#http = new Http(url, key, settingsOf(options));
    this.vaults = new Vaults(this.#http);
    this.services = new Services(this.#http);
    this.agentSessions = new AgentSessions(this.#http);
    this.accessRequests = new AccessRequests(this.#http);
    this.approvals = new Approvals(this.#http);
    this.keys = new Keys(this.#http);
    this.machines = new Machines(this.#http);
    this.authKeys = new AuthKeys(this.#http);
    this.orgRules = new OrgRules(this.#http);
    this.activity = new Activities(this.#http);
  }

  /** The identity part, with a machine's auth key or a device key from the options or ONECLI_AUTH_KEY. */
  static identity = (options: OneCLIIdentityOptions = {}): OneCLIIdentity => new OneCLIIdentity(options);

  /** The session's own part, with the session's token from the options or ONECLI_AGENT_TOKEN. */
  static agentSession = (options: OneCLIAgentSessionOptions = {}): OneCLIAgentSession =>
    new OneCLIAgentSession(options);

  /**
   * Ask a person for an agent session, with no key and no token: the way
   * `onecli connect` does. Show your person `verificationUrl` and
   * `userCode`. They sign in, check that the page shows the code (or type
   * it, if they opened the page without the link), pick a vault, its
   * services and an end, and approve, and `wait()` answers the session with
   * its token, once. Nothing here decides what the session may use: the
   * person does.
   *
   * Sent once, or again only when the server was too busy to start it (429):
   * a second try could start a second request.
   */
  static requestSession = async (
    input: RequestSessionInput = {},
    options: Omit<OneCLIAgentSessionOptions, "token"> = {},
  ): Promise<AgentSessionRequest> => {
    const sandboxHome = checkHome(input.home ?? DEFAULT_HOME);
    const url = options.url ?? env("ONECLI_URL") ?? env("ONECLI_API_HOST") ?? DEFAULT_URL;
    const labels = { name: input.name, runtime: input.runtime, kind: input.kind };
    return startSessionRequest(new Http(url, "", settingsOf(options)), labels, sandboxHome);
  };

  /**
   * The OneCLI skill for agents: a short markdown page that tells an agent
   * what OneCLI is, how to call an API through the gateway, and what to do
   * when a call is held. The same text for every caller. Needs no key.
   */
  skill = (options?: RequestOptions): Promise<string> =>
    this.#http.text({ method: "GET", path: "/v2/skill", anonymous: true, options });

  /** Whether the API is up, and its version. Needs no key. */
  health = (options?: RequestOptions): Promise<Health> =>
    this.#http.json({ method: "GET", path: "/v2/health", anonymous: true, options });

  toJSON = (): object => ({ part: "owner", url: this.#http.baseUrl });
}
