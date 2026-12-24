/// <reference lib="esnext.disposable" />
/**
 * The agent session `agentSessions.create` answers: the server's answer,
 * plus everything a sandbox needs to use it and one call to end it.
 */
import { SandboxSession, type SandboxSessionContext } from "./sandbox-session.js";
import type {
  AgentSessionService,
  AgentSessionStartedBy,
  AgentSessionStatus,
  AgentSessionVault,
  StartedAgentSession,
} from "./v2/types.js";

/**
 * A copy that cannot be changed, so the session's fields are its own and not
 * the server's answer. An answer that lacks the field stays as it came.
 */
const frozenCopy = <T>(value: T): T =>
  typeof value === "object" && value !== null ? Object.freeze({ ...value }) : value;

/**
 * A started agent session with its token, and the one call that ends it.
 *
 * The token is shown once, here. It never shows in `console.log`,
 * `JSON.stringify` or a spread of this object: read `token` or `env` to
 * hand it to the sandbox, and do not log them.
 *
 * The fields are the session as it started. They do not follow later
 * changes: read `agentSessions.get(session.id)` for those.
 */
export class AgentSession extends SandboxSession {
  /** The session's vault: its `vaultId`, with the vault's name. */
  readonly vault: AgentSessionVault;
  readonly kind: string | null;
  readonly provider: string | null;
  readonly runtime: string | null;
  readonly status: AgentSessionStatus;
  readonly startedBy: AgentSessionStartedBy;
  /** What the session may use, by name. Never a value. */
  readonly services: readonly AgentSessionService[];
  readonly serviceCount: number;
  /** How many requests the session has sent through the gateway, whatever was decided. */
  readonly requestCount: number;
  /** true: the session sent more than `requestCount`, which stops counting at 1000. */
  readonly requestCountCapped: boolean;
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly lastUsedAt: string | null;

  constructor(started: StartedAgentSession, context: SandboxSessionContext) {
    super(started, context);
    this.vault = frozenCopy(started.vault);
    this.kind = started.kind;
    this.provider = started.provider;
    this.runtime = started.runtime;
    this.status = started.status;
    this.startedBy = frozenCopy(started.startedBy);
    this.services = Object.freeze((Array.isArray(started.services) ? started.services : []).map(frozenCopy));
    this.serviceCount = started.serviceCount;
    this.requestCount = started.requestCount;
    this.requestCountCapped = started.requestCountCapped;
    this.createdAt = started.createdAt;
    this.endedAt = started.endedAt;
    this.lastUsedAt = started.lastUsedAt;
  }

  /**
   * `await using session = await onecli.agentSessions.create(...)` ends the
   * session when the scope is left. An end that fails here is dropped, so it
   * never takes the place of an error your own code threw in the scope.
   * `end()` itself throws when it fails, and the next call tries again: call
   * it yourself where a session left running matters.
   */
  async [Symbol.asyncDispose](): Promise<void> {
    try {
      await this.end();
    } catch {
      // Dropped on purpose: see above.
    }
  }

  override toJSON(): object {
    return {
      ...super.toJSON(),
      vault: this.vault,
      kind: this.kind,
      provider: this.provider,
      runtime: this.runtime,
      status: this.status,
      startedBy: this.startedBy,
      services: this.services,
      serviceCount: this.serviceCount,
      requestCount: this.requestCount,
      requestCountCapped: this.requestCountCapped,
      createdAt: this.createdAt,
      endedAt: this.endedAt,
      lastUsedAt: this.lastUsedAt,
    };
  }

  override toString(): string {
    return `AgentSession(${this.id})`;
  }
}
