/// <reference lib="esnext.disposable" />
/**
 * The agent `agents.create` answers: the server's answer, plus everything a
 * sandbox needs to use it and one call to end it.
 */
import { OneCLIApiError } from "./errors.js";
import { SandboxAgent, type SandboxPlace } from "./sandbox-agent.js";
import type { CreatedAgent } from "./v2/types.js";

/** What the agent needs from the client that made it. */
export interface ConnectedAgentContext extends SandboxPlace {
  /** Disconnect an agent by id. */
  disconnect: (id: string) => Promise<void>;
}

const REDACTED = "[redacted]";

/**
 * A new agent with its credential, and the one call that ends it.
 *
 * The credential is shown once, here. It never shows in `console.log`,
 * `JSON.stringify` or a spread of this object: read `credential` or `env`
 * to hand it to the sandbox, and do not log them.
 */
export class ConnectedAgent extends SandboxAgent {
  readonly kind: CreatedAgent["kind"];
  readonly createdAt: string;

  readonly #disconnectById: (id: string) => Promise<void>;
  #disconnecting: Promise<void> | undefined;

  constructor(created: CreatedAgent, context: ConnectedAgentContext) {
    super(created, context);
    this.kind = created.kind;
    this.createdAt = created.createdAt;
    this.#disconnectById = context.disconnect;
  }

  /**
   * Disconnect the agent. Its credential stops working within 60 seconds at
   * most. Safe to call twice, and an agent that is already gone counts as done.
   */
  disconnect(): Promise<void> {
    this.#disconnecting ??= this.#disconnectById(this.id).catch((error: unknown) => {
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

  override toJSON(): object {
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

  override toString(): string {
    return `ConnectedAgent(${this.id})`;
  }
}
