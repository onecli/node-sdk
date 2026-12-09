/**
 * An agent session whose token you hold, with everything a sandbox needs to
 * call APIs through the gateway as that session.
 *
 * `OneCLIAgentSession#sandbox` answers one. `AgentSession`, which
 * `agentSessions.create` and `AgentSessionRequest#wait` answer, is one with
 * every field of the session, and it ends when its `await using` scope does.
 */
import { allowHostsFor, buildSessionEnv, gatewayBaseUrl, SETUP_COMMAND } from "./session-env.js";
import { OneCLIApiError } from "./errors.js";
import type { Http, RequestOptions } from "./http.js";
import { INSPECT, REDACTED } from "./printing.js";
import type { SessionGateway } from "./v2/types.js";

/** The session's fields, as the server answers them. */
export interface SandboxSessionFields {
  id: string;
  name: string;
  vaultId: string;
  expiresAt: string | null;
  gateway: SessionGateway;
  token: string;
}

/** What the session needs from the client that made it. */
export interface SandboxSessionContext {
  /** The API's address, as the client was given it. */
  apiUrl: string;
  /** The folder in the sandbox for the certificate files. */
  home: string;
  /** End this session. A session that is already over counts as done. */
  end: () => Promise<void>;
}


/** Added to a 401 that does not say the session is over or paused. */
export const UNKNOWN_TOKEN =
  "The server does not know this token, so the SDK cannot tell that the session ended.";

/**
 * End the session a token belongs to, with that token. Done on the API's
 * 2xx, and on 401 `session_over`: the token stops at once, also for this
 * call's own next try, so a second try reads that.
 *
 * Not so for a paused session (401 `session_paused`): it is not over, and
 * it works again by itself when what started it, a person or an identity,
 * can use its vault again. Its own token cannot end it now, so that error is passed
 * on: a person or a key ends it with `agentSessions.end(id)`.
 *
 * Any other 401 (`unauthenticated`, or one with no OneCLI code, such as a
 * proxy's own) is not "done": a wrong address answers that way too, while
 * the session lives on. It throws the server's error, with its status, code
 * and fields, and the sentence above after the server's own words.
 */
export const endOwnSession = async (http: Http, options?: RequestOptions): Promise<void> => {
  try {
    await http.json({ method: "DELETE", path: "/v2/agent-sessions/me", options });
  } catch (error) {
    if (!(error instanceof OneCLIApiError) || error.statusCode !== 401) throw error;
    if (error.code === "session_over") return;
    if (error.code === "session_paused") throw error;
    throw new OneCLIApiError(`${error.reason} ${UNKNOWN_TOKEN}`, {
      url: error.url,
      statusCode: error.statusCode,
      code: error.code,
      details: error.details,
      requestId: error.requestId,
      retryAfter: error.retryAfter,
    });
  }
};

/**
 * An agent session and its token, ready for a sandbox.
 *
 * The token never shows in `console.log`, `JSON.stringify` or a spread of
 * this object: read `token` or `env` to hand it to the sandbox, and do not
 * log them. The server's values are checked when `env`, `allowHosts` or
 * `baseUrl` reads them, so a bad answer never costs you a token that is
 * shown once.
 */
export class SandboxSession {
  readonly id: string;
  readonly name: string;
  readonly vaultId: string;
  /** When the session stops by itself. null: only when someone ends it. */
  readonly expiresAt: string | null;
  /** Where the sandbox sends its calls. */
  readonly gateway: SessionGateway;

  readonly #token: string;
  readonly #context: SandboxSessionContext;
  #env: Record<string, string> | undefined;
  #ending: Promise<void> | undefined;

  constructor(session: SandboxSessionFields, context: SandboxSessionContext) {
    this.id = session.id;
    this.name = session.name;
    this.vaultId = session.vaultId;
    this.expiresAt = session.expiresAt;
    // A copy that cannot be changed. An answer with no gateway makes an empty
    // one here: `env` then says why it cannot be used.
    this.gateway = Object.freeze({ ...session.gateway });
    this.#token = session.token;
    this.#context = { apiUrl: context.apiUrl, home: context.home, end: context.end };
  }

  /** The session's token (`oc_agent_...`). Do not log it. */
  get token(): string {
    return this.#token;
  }

  /**
   * The environment for the sandbox: the proxy settings, where the
   * certificate files will be, and the token. Pass it when you create the
   * sandbox, then run `setupCommand` once. Do not log it.
   */
  get env(): Record<string, string> {
    this.#env ??= buildSessionEnv({
      token: this.#token,
      sessionId: this.id,
      vaultId: this.vaultId,
      gateway: this.gateway,
      apiUrl: this.#context.apiUrl,
      home: this.#context.home,
    });
    return { ...this.#env };
  }

  /**
   * One shell line to run once in the sandbox, after it started with `env`.
   * It writes the certificate files. It holds no secret, and running it
   * twice is safe. Until it has run, every HTTPS call in the sandbox fails
   * with a certificate error. For a call that takes a list of arguments:
   * `["sh", "-c", session.setupCommand]`.
   */
  get setupCommand(): string {
    return SETUP_COMMAND;
  }

  /** The hosts the sandbox must reach: the gateway and the API. Enough for an egress allow list. */
  get allowHosts(): string[] {
    return allowHostsFor(this.#context.apiUrl, this.gateway);
  }

  /**
   * A base URL on the gateway for one API's host, for a client that cannot
   * use a proxy: `session.baseUrl("api.example.com")`. The client must send
   * the session's token as `Authorization: Bearer`. It needs no certificate
   * and no setup command, and `env` lets a call to it skip the proxy.
   */
  baseUrl(host: string): string {
    return gatewayBaseUrl(this.gateway, host);
  }

  /**
   * End the session. Its token stops working at once for new requests. A
   * connection already open stops on its next request. Everything else the
   * session has open is closed: a response still streaming, a WebSocket, a
   * tunnel, a database connection. Closing starts within 10 seconds, or within
   * 70 seconds if the gateway could not be told. A response still streaming
   * arrives broken, not whole. One that ends within a second of starting may
   * still arrive whole. `fetch` throws `TypeError: terminated`. A database
   * statement in flight is cancelled. Safe to call twice, and a session that
   * is already over counts as done. After a failure the next call tries again.
   */
  end(): Promise<void> {
    this.#ending ??= this.#context.end().catch((error: unknown) => {
      this.#ending = undefined;
      throw error;
    });
    return this.#ending;
  }

  toJSON(): object {
    return {
      id: this.id,
      name: this.name,
      vaultId: this.vaultId,
      expiresAt: this.expiresAt,
      gateway: this.gateway,
      token: REDACTED,
    };
  }

  toString(): string {
    return `SandboxSession(${this.id})`;
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}
