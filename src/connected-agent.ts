/// <reference lib="esnext.disposable" />
/**
 * The agent `agents.create` answers: the server's answer, plus everything a
 * sandbox needs to use it and one call to end it.
 */
import { allowHostsFor, buildAgentEnv, gatewayBaseUrl, SETUP_COMMAND } from "./agent-env.js";
import { OneCLIApiError } from "./errors.js";
import type { AgentGateway, CreatedAgent } from "./v2/types.js";

/** What the agent needs from the client that made it. */
export interface ConnectedAgentContext {
  /** The API's address, as the client was given it. */
  apiUrl: string;
  /** The folder in the sandbox for the certificate files. */
  home: string;
  /** Disconnect an agent by id. */
  disconnect: (id: string) => Promise<void>;
}

const REDACTED = "[redacted]";
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/**
 * A new agent with its credential.
 *
 * The credential is shown once, here. It never shows in `console.log`,
 * `JSON.stringify` or a spread of this object: read `credential` or `env`
 * to hand it to the sandbox, and do not log them.
 */
export class ConnectedAgent {
  readonly id: string;
  readonly name: string;
  readonly vaultId: string;
  readonly runtime: CreatedAgent["runtime"];
  readonly provider: CreatedAgent["provider"];
  readonly kind: CreatedAgent["kind"];
  readonly createdAt: string;
  /** When the credential stops by itself. null: only when the agent is disconnected. */
  readonly expiresAt: string | null;
  /** Where the sandbox sends its calls. */
  readonly gateway: AgentGateway;

  readonly #credential: string;
  readonly #context: ConnectedAgentContext;
  #env: Record<string, string> | undefined;
  #disconnecting: Promise<void> | undefined;

  constructor(created: CreatedAgent, context: ConnectedAgentContext) {
    this.id = created.id;
    this.name = created.name;
    this.vaultId = created.vaultId;
    this.runtime = created.runtime;
    this.provider = created.provider;
    this.kind = created.kind;
    this.createdAt = created.createdAt;
    this.expiresAt = created.expiresAt;
    // A copy that cannot be changed. An answer with no gateway makes an empty
    // one here, so the agent can still be disconnected: `env` then says why.
    this.gateway = Object.freeze({ ...created.gateway });
    this.#credential = created.credential;
    this.#context = context;
  }

  /** The agent's credential (`oc_agent_...`). It cannot be read again later. Do not log it. */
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
   * `["sh", "-c", agent.setupCommand]`.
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
   * use a proxy: `agent.baseUrl("api.example.com")`. The client must send
   * the agent's credential as `Authorization: Bearer`. It needs no
   * certificate and no setup command, and `env` lets a call to it skip the
   * proxy.
   */
  baseUrl(host: string): string {
    return gatewayBaseUrl(this.gateway, host);
  }

  /**
   * Disconnect the agent. Its credential stops working within 60 seconds at
   * most. Safe to call twice, and an agent that is already gone counts as done.
   */
  disconnect(): Promise<void> {
    this.#disconnecting ??= this.#context.disconnect(this.id).catch((error: unknown) => {
      if (error instanceof OneCLIApiError && error.statusCode === 404) return;
      this.#disconnecting = undefined;
      throw error;
    });
    return this.#disconnecting;
  }

  /** `await using agent = await onecli.agents.create(...)` disconnects the agent when the scope ends. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.disconnect();
  }

  toJSON(): object {
    return {
      id: this.id,
      name: this.name,
      vaultId: this.vaultId,
      runtime: this.runtime,
      provider: this.provider,
      kind: this.kind,
      createdAt: this.createdAt,
      expiresAt: this.expiresAt,
      gateway: this.gateway,
      credential: REDACTED,
    };
  }

  toString(): string {
    return `ConnectedAgent(${this.id})`;
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}
