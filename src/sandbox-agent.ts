/**
 * An agent whose credential you hold, with everything a sandbox needs to
 * call APIs through the gateway as that agent.
 *
 * `OneCLIAgent#sandbox` and `AgentSignup#wait` answer one. `ConnectedAgent`,
 * which `agents.create` answers, is one that can also be disconnected.
 */
import { allowHostsFor, buildAgentEnv, gatewayBaseUrl, SETUP_COMMAND } from "./agent-env.js";
import type { AgentGateway } from "./v2/types.js";

/** The agent's fields, as the server answers them. */
export interface SandboxAgentFields {
  id: string;
  name: string;
  vaultId: string;
  runtime: string | null;
  provider: string | null;
  expiresAt: string | null;
  gateway: AgentGateway;
  credential: string;
}

/** Where the sandbox finds the API, and its folder for the certificate files. */
export interface SandboxPlace {
  /** The API's address, as the client was given it. */
  apiUrl: string;
  /** The folder in the sandbox for the certificate files. */
  home: string;
}

const REDACTED = "[redacted]";
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/**
 * An agent and its credential, ready for a sandbox.
 *
 * The credential never shows in `console.log`, `JSON.stringify` or a spread
 * of this object: read `credential` or `env` to hand it to the sandbox, and
 * do not log them. The server's values are checked when `env`,
 * `allowHosts` or `baseUrl` reads them, so a bad answer never costs you a
 * credential that is shown once.
 */
export class SandboxAgent {
  readonly id: string;
  readonly name: string;
  readonly vaultId: string;
  readonly runtime: string | null;
  readonly provider: string | null;
  /** When the credential stops by itself. null: only when the agent is disconnected. */
  readonly expiresAt: string | null;
  /** Where the sandbox sends its calls. */
  readonly gateway: AgentGateway;

  readonly #credential: string;
  readonly #place: SandboxPlace;
  #env: Record<string, string> | undefined;

  constructor(agent: SandboxAgentFields, place: SandboxPlace) {
    this.id = agent.id;
    this.name = agent.name;
    this.vaultId = agent.vaultId;
    this.runtime = agent.runtime;
    this.provider = agent.provider;
    this.expiresAt = agent.expiresAt;
    // A copy that cannot be changed. An answer with no gateway makes an empty
    // one here: `env` then says why it cannot be used.
    this.gateway = Object.freeze({ ...agent.gateway });
    this.#credential = agent.credential;
    this.#place = { apiUrl: place.apiUrl, home: place.home };
  }

  /** The agent's credential (`oc_agent_...`). Do not log it. */
  get credential(): string {
    return this.#credential;
  }

  /**
   * The environment for the sandbox: the proxy settings, where the
   * certificate files will be, and the credential. Pass it when you create
   * the sandbox, then run `setupCommand` once. Do not log it.
   */
  get env(): Record<string, string> {
    this.#env ??= buildAgentEnv({
      credential: this.#credential,
      agentId: this.id,
      vaultId: this.vaultId,
      gateway: this.gateway,
      apiUrl: this.#place.apiUrl,
      home: this.#place.home,
    });
    return { ...this.#env };
  }

  /**
   * One shell line to run once in the sandbox, after it started with `env`.
   * It writes the certificate files. It holds no secret, and running it
   * twice is safe. Until it has run, every HTTPS call in the sandbox fails
   * with a certificate error. For a call that takes a list of arguments:
   * `["sh", "-c", agent.setupCommand]`.
   */
  get setupCommand(): string {
    return SETUP_COMMAND;
  }

  /** The hosts the sandbox must reach: the gateway and the API. Enough for an egress allow list. */
  get allowHosts(): string[] {
    return allowHostsFor(this.#place.apiUrl, this.gateway);
  }

  /**
   * A base URL on the gateway for one API's host, for a client that cannot
   * use a proxy: `agent.baseUrl("api.example.com")`. The client must send
   * the agent's credential as `Authorization: Bearer`. It needs no
   * certificate and no setup command, and `env` lets a call to it skip the
   * proxy.
   */
  baseUrl(host: string): string {
    return gatewayBaseUrl(this.gateway, host);
  }

  toJSON(): object {
    return {
      id: this.id,
      name: this.name,
      vaultId: this.vaultId,
      runtime: this.runtime,
      provider: this.provider,
      expiresAt: this.expiresAt,
      gateway: this.gateway,
      credential: REDACTED,
    };
  }

  toString(): string {
    return `SandboxAgent(${this.id})`;
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}
