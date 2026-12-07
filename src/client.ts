import { checkHome, DEFAULT_AGENT_HOME } from "./agent-env.js";
import { OneCLIApiError, OneCLIError } from "./errors.js";
import {
  DEFAULT_TIMEOUT,
  DEFAULT_URL,
  Http,
  type HttpSettings,
  type RequestOptions,
  type ResponseInfo,
} from "./http.js";
import { assertAgentCredential, assertConnectToken, assertOwnerKey } from "./keys.js";
import { LegacyV1 } from "./legacy.js";
import { Activities, Agents, Approvals, createAgent, Items, Keys, OrgRules, paginate, Vaults } from "./owner.js";
import { DEFAULT_MAX_RETRIES } from "./retry.js";
import { SandboxAgent } from "./sandbox-agent.js";
import { type AgentSignup, startSignup } from "./signup.js";
import type {
  AgentCheck,
  AgentCheckUnknown,
  AgentItem,
  AgentItemRequest,
  AgentSelf,
  ConnectAgentInput,
  CreatedAgent,
  KeptAgent,
  Health,
  Page,
  PageOptions,
  StartAgentSignupInput,
} from "./v2/types.js";

/** Options both parts take for how their calls are sent. */
export interface TransportOptions {
  /** Milliseconds one try of a call may take. Default 10000. */
  timeout?: number;
  /**
   * How often a call that failed is tried again, when trying again is safe.
   * Default 2. 0 turns it off. A call that could do its work twice, such as
   * `agents.create`, is tried again only when the server was too busy to
   * start it (429).
   */
  maxRetries?: number;
  /**
   * Called after every answer, a retried one too, with the method, the path,
   * the status, the request id, the try's number and how long it took. Never
   * a header or a body, so no secret passes through it. What it throws is
   * ignored.
   */
  onResponse?: (info: ResponseInfo) => void;
}

/** Options of the owner part. */
export interface OneCLIOptions extends TransportOptions {
  /**
   * A managing key (`oc_key_...`) or an older API key. Falls back to
   * `ONECLI_API_KEY`. An agent credential or a connect token is refused.
   */
  key?: string;
  /** @deprecated Use `key`. */
  apiKey?: string;
  /** API base URL. Falls back to `ONECLI_URL`, then `https://api.onecli.sh`. */
  url?: string;
  /**
   * The vault (workspace) for the kept /v1 call. A managing key needs one.
   * Falls back to `ONECLI_PROJECT_ID`. Not used by /v2.
   */
  projectId?: string;
}

/** Options of the agent part. */
export interface OneCLIAgentOptions extends TransportOptions {
  /** The agent's credential (`oc_agent_...`). Falls back to `ONECLI_AGENT_CREDENTIAL`. */
  credential?: string;
  /** API base URL. Falls back to `ONECLI_URL`, `ONECLI_API_HOST`, then `https://api.onecli.sh`. */
  url?: string;
}

/** Options of `OneCLIAgent#sandbox`. */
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

/** A service name or host, as `onecli request` takes it. */
const SERVICE_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
/** An app id as the registry writes it (github, google-calendar): no dot. */
const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The agent part: what an agent can do with its own credential. It sees the
 * items of its own vault, never a value, and nothing else.
 */
export class OneCLIAgent {
  readonly #http: Http;
  readonly #credential: string;

  constructor(options: OneCLIAgentOptions = {}) {
    const credential = options.credential ?? env("ONECLI_AGENT_CREDENTIAL") ?? "";
    assertAgentCredential(credential);
    const url = options.url ?? env("ONECLI_URL") ?? env("ONECLI_API_HOST") ?? DEFAULT_URL;
    this.#http = new Http(url, credential, settingsOf(options));
    this.#credential = credential;
  }

  /** Which agent this is, its vault, and where its gateway is (`onecli status`). */
  status = (options?: RequestOptions): Promise<AgentSelf> =>
    this.#http.json({ method: "GET", path: "/v2/agents/me", options });

  /**
   * This agent, ready for a sandbox: `env`, `setupCommand`, `allowHosts`
   * and `baseUrl`, the same as `agents.create` gives a new agent. For a
   * credential you already hold, from a sign-up or stored earlier. One call
   * (`GET /v2/agents/me`), and everything the server sent is checked before
   * it answers.
   */
  sandbox = async (options: SandboxOptions = {}): Promise<SandboxAgent> => {
    const { home, ...request } = options;
    const sandboxHome = checkHome(home ?? DEFAULT_AGENT_HOME);
    const self = await this.status(request);
    const agent = new SandboxAgent(
      {
        id: self.id,
        name: self.name,
        // An answer with no vault is caught by the env check below.
        vaultId: self.vault?.id ?? "",
        runtime: self.runtime,
        provider: self.provider,
        expiresAt: self.expiresAt,
        gateway: self.gateway,
        credential: this.#credential,
      },
      { apiUrl: this.#http.baseUrl, home: sandboxHome },
    );
    // The credential is yours already, so nothing is lost by checking now:
    // a bad answer fails here, not when the sandbox starts.
    void agent.env;
    return agent;
  };

  /** One page of what this agent can use (`onecli items`). Never a value. */
  items = (page: PageOptions = {}, options?: RequestOptions): Promise<Page<AgentItem>> =>
    this.#http.json({ method: "GET", path: "/v2/agents/me/items", query: { ...page }, options });

  /** Every item this agent can use, page by page. */
  iterateItems = (options?: RequestOptions): AsyncGenerator<AgentItem> =>
    paginate((cursor) => this.items({ cursor }, options));

  /**
   * Ask what would happen to one call, without sending it (`onecli check`).
   * When the server cannot tell (503), the answer is `decision: "unknown"`.
   */
  check = async (method: string, url: string, options?: RequestOptions): Promise<AgentCheck | AgentCheckUnknown> => {
    if (!/^[A-Za-z]{1,16}$/.test(method)) throw new OneCLIError("check: the method must be letters only, like GET.");
    if (!/^https?:\/\/[^\s/?#]+/i.test(url) || url.length > 8192) {
      throw new OneCLIError("check: the url must be a full http or https address.");
    }
    try {
      return await this.#http.json<AgentCheck>({
        method: "POST",
        path: "/v2/agents/me/check",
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
   * A link for this agent's person to add an item for `service` to its
   * vault, the same link `onecli request` prints. For an app id (no dot,
   * like `github`) it opens that app's connect step, and names this agent so
   * the account connected there is switched on for it, as the gateway's
   * `connect_url` does. For a host it opens the vault. It never asks for a key.
   */
  request = async (service: string, options?: RequestOptions): Promise<AgentItemRequest> => {
    const s = service.trim().toLowerCase();
    if (!SERVICE_RE.test(s)) {
      throw new OneCLIError("request: use a service name like github or a host like api.example.com.");
    }
    const self = await this.status(options);
    if (!ID_RE.test(self.vault.id)) throw new OneCLIError("The server's vault id is not safe to use.");
    let path = `/w/${encodeURIComponent(self.vault.id)}`;
    if (APP_ID_RE.test(s)) {
      const query = new URLSearchParams({ connect: s, source: "agent" });
      if (self.name) query.set("agent_name", self.name);
      if (self.id) query.set("agent_id", self.id);
      path += `/connections?${query.toString()}`;
    }
    const origin = await this.#appOrigin(options);
    return {
      service: s,
      vaultId: self.vault.id,
      path,
      url: origin ? origin + path : null,
      message: `Ask your person to add an item for ${s} to the vault ${self.vault.name}. Do not ask for a key.`,
    };
  };

  #appOrigin = async (options?: RequestOptions): Promise<string | null> => {
    try {
      const inst = await this.#http.json<{ origins?: { external?: unknown } }>({
        method: "GET",
        path: "/v1/instance",
        anonymous: true,
        options,
      });
      const raw = inst.origins?.external;
      if (typeof raw !== "string") return null;
      const origin = raw.replace(/\/+$/, "");
      const u = new URL(origin);
      if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || u.search || u.hash) {
        return null;
      }
      if (u.pathname !== "/" && u.pathname !== "") return null;
      return u.origin;
    } catch {
      return null;
    }
  };

  toJSON = (): object => ({ part: "agent", url: this.#http.baseUrl });
}

/**
 * The owner part: made with a managing key. It manages vaults, their items,
 * agents and approvals on `/v2`. `OneCLI.agent()` makes the agent part.
 */
export class OneCLI {
  readonly #http: Http;
  readonly vaults: Vaults;
  readonly items: Items;
  readonly agents: Agents;
  readonly approvals: Approvals;
  readonly keys: Keys;
  readonly orgRules: OrgRules;
  readonly activity: Activities;
  /**
   * The one /v1 call kept from before OneCLI 3.0, deprecated. The old agent
   * calls are gone: OneCLI 3.0 removed their routes and its old agent tokens.
   */
  readonly v1: LegacyV1;

  constructor(options: OneCLIOptions = {}) {
    const key = options.key ?? options.apiKey ?? env("ONECLI_API_KEY") ?? "";
    assertOwnerKey(key);
    const url = options.url ?? env("ONECLI_URL") ?? DEFAULT_URL;
    this.#http = new Http(url, key, settingsOf(options));
    this.vaults = new Vaults(this.#http);
    this.items = new Items(this.#http);
    this.agents = new Agents(this.#http);
    this.approvals = new Approvals(this.#http);
    this.keys = new Keys(this.#http);
    this.orgRules = new OrgRules(this.#http);
    this.activity = new Activities(this.#http);
    this.v1 = new LegacyV1(this.#http, options.projectId ?? env("ONECLI_PROJECT_ID") ?? null);
  }

  /** The agent part, with the agent's credential from the options or ONECLI_AGENT_CREDENTIAL. */
  static agent = (options: OneCLIAgentOptions = {}): OneCLIAgent => new OneCLIAgent(options);

  /**
   * Connect an agent with a vault's connect token (`oc_connect_...`), the way
   * `onecli connect` does in a sandbox. The vault is the token's. A new agent
   * comes with its credential once. With `heldCredential` for an agent on
   * the same vault, that agent comes back with no credential.
   */
  static connect = async (
    connectToken: string,
    input: ConnectAgentInput = {},
    options: Omit<OneCLIAgentOptions, "credential"> = {},
  ): Promise<CreatedAgent | KeptAgent> => {
    assertConnectToken(connectToken);
    const url = options.url ?? env("ONECLI_URL") ?? env("ONECLI_API_HOST") ?? DEFAULT_URL;
    const http = new Http(url, connectToken, settingsOf(options));
    const { heldCredential, replace, ...rest } = input;
    return createAgent(http, rest, { heldCredential, replace });
  };

  /**
   * Start an agent sign-up, with no key: the way `onecli connect` with no
   * token does. Show your person `verificationUrl` and `userCode`. They sign
   * in, type the code, pick a vault and approve, and `wait()` answers the
   * agent with its credential, once. Nothing here decides what the agent may
   * use: the person picks the vault.
   *
   * Sent once, or again only when the server was too busy to start it (429):
   * a second try could start a second sign-up.
   */
  static signUp = async (
    input: StartAgentSignupInput = {},
    options: Omit<OneCLIAgentOptions, "credential"> = {},
  ): Promise<AgentSignup> => {
    const sandboxHome = checkHome(input.home ?? DEFAULT_AGENT_HOME);
    const url = options.url ?? env("ONECLI_URL") ?? env("ONECLI_API_HOST") ?? DEFAULT_URL;
    const labels = { name: input.name, runtime: input.runtime, kind: input.kind };
    return startSignup(new Http(url, "", settingsOf(options)), labels, sandboxHome);
  };

  /** Whether the API is up, and its version. Needs no key. */
  health = (options?: RequestOptions): Promise<Health> =>
    this.#http.json({ method: "GET", path: "/v2/health", anonymous: true, options });

  toJSON = (): object => ({ part: "owner", url: this.#http.baseUrl });
}
