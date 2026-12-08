/**
 * An agent session request: a place with no token asks for a session, and a
 * person approves it with a code and picks the vault, the services and the
 * end. `OneCLI.requestSession` starts one, and `wait()` polls until the
 * person has decided, the way `onecli connect` with no token does.
 */
import { AgentSession } from "./agent-session.js";
import { OneCLIApiError, OneCLIError } from "./errors.js";
import { type Http, realClock, type RequestOptions, seg } from "./http.js";
import { INSPECT } from "./printing.js";
import { endOwnSession } from "./sandbox-session.js";
import type { components } from "./v2/openapi.js";
import type { RequestSessionInput, StartedAgentSession } from "./v2/types.js";

/** The server's answer. Its poll token never leaves this file. */
type Started = components["schemas"]["StartedAgentSessionRequest"];

/** Options of `wait()`. */
export interface AgentSessionRequestWaitOptions {
  /** Stops the wait at once, during a poll or between two. */
  signal?: AbortSignal;
}

/** What the request needs from the client that started it. */
export interface AgentSessionRequestContext {
  http: Http;
  /** The folder in the sandbox for the certificate files, already checked. */
  home: string;
}

/** The server's interval when it gives none that can be used, as `onecli connect` does. */
const DEFAULT_INTERVAL_SECONDS = 5;
/** How much longer to wait after `slow_down`, when the server sends no Retry-After. */
const SLOW_DOWN_SECONDS = 5;
/** How long a request lasts, when the server's `expiresAt` cannot be read. */
const DEFAULT_LIFETIME_MS = 15 * 60_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** The code a person types: letters, digits and dashes only, so it is safe to print. */
const USER_CODE_RE = /^[A-Za-z0-9-]{1,32}$/;
/** Visible ASCII only: no space, no control character, so the link is safe to print. */
const PRINTABLE_RE = /^[\x21-\x7e]{1,2048}$/;

const ENDED =
  "The agent session request ended before anyone approved it. Start a new one with OneCLI.requestSession().";
/** For a 401: the poll sends the id and token the server gave, so the server no longer has the request. */
const GONE =
  "This agent session request is over, and the server no longer has it. Start a new one with OneCLI.requestSession().";
/** For a request whose answer never came. */
const LOST_REQUEST =
  "The call may have run: a request may have started. No session starts from it unless a person approves it, and it ends by itself after 15 minutes.";
/** For a poll whose answer never came: the token is given once, in that answer. */
const LOST_POLL =
  'The call may have run: the session may have started, with its token in the answer that was lost. Call wait() again. If the session started, a person finds it with agentSessions.list({ q: name, status: "live" }) and ends it with agentSessions.end(id).';

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/** A plain http or https address: the server's link is shown to a person. */
const isLink = (value: unknown): value is string => {
  if (typeof value !== "string" || !PRINTABLE_RE.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
};

/** Resolves after `ms`, or throws when `signal` aborts first. */
const pause = async (ms: number, signal: AbortSignal | undefined): Promise<void> => {
  try {
    await realClock.sleep(ms, signal);
  } catch {
    throw new OneCLIError("The wait for the agent session request was cancelled.");
  }
};

/**
 * A started agent session request. Show your person `verificationUrl` and
 * `userCode` together: they sign in there, check that the page shows the
 * code (or type it, if they opened the page without the link), pick a vault
 * and its services, and approve. Then `wait()` answers the session with its
 * token.
 *
 * The poll token that proves this is your request never shows in
 * `console.log` or `JSON.stringify`.
 */
export class AgentSessionRequest {
  readonly id: string;
  /** The code your person checks on the page, or types there. 8 letters in two groups of four. */
  readonly userCode: string;
  /** Where your person signs in and checks the code. */
  readonly verificationUrl: string;
  /** ISO 8601. The request ends then, approved or not. */
  readonly expiresAt: string;
  /** Seconds between two polls, as the server asked. */
  readonly interval: number;

  readonly #pollToken: string;
  readonly #http: Http;
  readonly #home: string;
  /** When `wait()` stops by itself, in ms since 1970. */
  readonly #deadline: number;
  /** Time between two polls. It only grows, and the next `wait()` keeps it. */
  #pollEveryMs: number;
  #session: AgentSession | undefined;
  #waiting: Promise<AgentSession> | undefined;

  /** Made by `OneCLI.requestSession`. */
  constructor(started: Started, context: AgentSessionRequestContext) {
    const answer: Partial<Record<keyof Started, unknown>> = started;
    if (
      !isText(answer.id) ||
      !ID_RE.test(answer.id) ||
      !isText(answer.pollToken) ||
      !isText(answer.userCode) ||
      !USER_CODE_RE.test(answer.userCode) ||
      !isLink(answer.verificationUrl) ||
      !isText(answer.expiresAt)
    ) {
      throw new OneCLIError("The server's agent session request answer is not safe to use.");
    }
    this.id = answer.id;
    this.userCode = answer.userCode;
    this.verificationUrl = answer.verificationUrl;
    this.expiresAt = answer.expiresAt;
    this.interval =
      typeof answer.interval === "number" && Number.isInteger(answer.interval) && answer.interval >= 1
        ? answer.interval
        : DEFAULT_INTERVAL_SECONDS;
    this.#pollToken = answer.pollToken;
    this.#http = context.http;
    this.#home = context.home;
    this.#pollEveryMs = this.interval * 1000;
    // The server says when the request is over. One more interval leaves room
    // for the poll that hears it, so this stop is only a guard.
    const ends = Date.parse(answer.expiresAt);
    this.#deadline = (Number.isNaN(ends) ? Date.now() + DEFAULT_LIFETIME_MS : ends) + this.#pollEveryMs;
  }

  /**
   * Poll until your person decides, and answer the session with its token.
   *
   * The token is shown once: store `session.token` before anything else.
   * `session.end()` ends the session with its own token.
   *
   * Throws `OneCLIApiError` when the server ends the request: `code` is
   * `access_denied` (your person said no) or `expired_token` (it is over).
   * Throws `OneCLIError` when the request is over and the server no longer
   * has it, with the server's answer as `cause`.
   * After any other error, call `wait()` again while the request lasts. A
   * `wait()` while another runs answers the same promise: its answer, its
   * error, and the first call's `signal`. After the session came, `wait()`
   * answers it again with no call.
   *
   * A poll sends no Idempotency-Key, and one whose answer was lost is not
   * sent again by itself: the next poll asks.
   */
  wait(options: AgentSessionRequestWaitOptions = {}): Promise<AgentSession> {
    if (this.#session) return Promise.resolve(this.#session);
    this.#waiting ??= this.#poll(options.signal).finally(() => {
      this.#waiting = undefined;
    });
    return this.#waiting;
  }

  async #poll(signal: AbortSignal | undefined): Promise<AgentSession> {
    const request: RequestOptions = signal ? { signal } : {};
    for (;;) {
      // The first poll waits too: your person needs the time, and the server
      // answers slow_down to a poll that comes too soon.
      await pause(Math.max(0, Math.min(this.#pollEveryMs, this.#deadline - Date.now())), signal);
      try {
        const collected = await this.#http.json<StartedAgentSession>({
          method: "POST",
          path: `/v2/agent-session-requests/${seg(this.id)}/token`,
          body: { pollToken: this.#pollToken },
          anonymous: true,
          ifLost: LOST_POLL,
          options: request,
        });
        // The session ends itself with its own token: no key is here.
        const own = this.#http.withBearer(typeof collected.token === "string" ? collected.token : "");
        this.#session = new AgentSession(collected, {
          apiUrl: this.#http.baseUrl,
          home: this.#home,
          end: () => endOwnSession(own),
        });
        return this.#session;
      } catch (error) {
        if (!(error instanceof OneCLIApiError)) throw error;
        const retryAfterMs = (error.retryAfter ?? 0) * 1000;
        if (error.code === "slow_down") {
          this.#pollEveryMs = Math.max(this.#pollEveryMs + SLOW_DOWN_SECONDS * 1000, retryAfterMs);
        } else if (error.statusCode === 429) {
          this.#pollEveryMs = Math.max(this.#pollEveryMs, retryAfterMs);
        } else if (error.statusCode === 401) {
          // "No such request": the server deletes one some time after it
          // ends, which a computer that slept through the end wakes up to.
          throw new OneCLIError(GONE, { cause: error });
        } else if (error.code !== "authorization_pending") {
          throw error;
        }
      }
      if (Date.now() >= this.#deadline) throw new OneCLIError(ENDED);
    }
  }

  toJSON(): object {
    return {
      id: this.id,
      userCode: this.userCode,
      verificationUrl: this.verificationUrl,
      expiresAt: this.expiresAt,
      interval: this.interval,
    };
  }

  toString(): string {
    return `AgentSessionRequest(${this.id})`;
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}

/**
 * POST /v2/agent-session-requests, with no token. Sent once, or again only
 * on 429: the server takes no Idempotency-Key here, and a second send could
 * start a second request.
 */
export const startSessionRequest = async (
  http: Http,
  labels: Omit<RequestSessionInput, "home">,
  home: string,
): Promise<AgentSessionRequest> => {
  const started = await http.json<Started>({
    method: "POST",
    path: "/v2/agent-session-requests",
    body: labels,
    anonymous: true,
    ifLost: LOST_REQUEST,
  });
  return new AgentSessionRequest(started, { http, home });
};
