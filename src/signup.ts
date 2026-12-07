/**
 * An agent sign-up: a place with no credential asks to be connected, and a
 * person approves it with a code and picks the vault. `OneCLI.signUp`
 * starts one, and `wait()` polls until the person has decided, the way
 * `onecli connect` with no token does.
 */
import { OneCLIApiError, OneCLIError } from "./errors.js";
import { type Http, realClock, type RequestOptions, seg } from "./http.js";
import { SandboxAgent } from "./sandbox-agent.js";
import type { components } from "./v2/openapi.js";
import type { CreatedAgent, StartAgentSignupInput } from "./v2/types.js";

/** The server's answer. Its poll token never leaves this file. */
type Started = components["schemas"]["StartedAgentSignup"];

/** Options of `wait()`. */
export interface AgentSignupWaitOptions {
  /** Stops the wait at once, during a poll or between two. */
  signal?: AbortSignal;
}

/** What the sign-up needs from the client that started it. */
export interface AgentSignupContext {
  http: Http;
  /** The folder in the sandbox for the certificate files, already checked. */
  home: string;
}

/** The server's interval when it gives none that can be used, as `onecli connect` does. */
const DEFAULT_INTERVAL_SECONDS = 5;
/** How much longer to wait after `slow_down`, when the server sends no Retry-After. */
const SLOW_DOWN_SECONDS = 5;
/** How long a sign-up lasts, when the server's `expiresAt` cannot be read. */
const DEFAULT_LIFETIME_MS = 15 * 60_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** The code a person types: letters, digits and dashes only, so it is safe to print. */
const USER_CODE_RE = /^[A-Za-z0-9-]{1,32}$/;
/** Visible ASCII only: no space, no control character, so the link is safe to print. */
const PRINTABLE_RE = /^[\x21-\x7e]{1,2048}$/;

const ENDED =
  "The sign-up ended before anyone approved it. Start a new one with OneCLI.signUp().";
/** For a 401: the poll sends the id and token the server gave, so the server no longer has the sign-up. */
const GONE = "This sign-up is over, and the server no longer has it. Start a new one with OneCLI.signUp().";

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
    throw new OneCLIError("The wait for the sign-up was cancelled.");
  }
};

/**
 * A started sign-up. Show your person `verificationUrl` and `userCode`
 * together: they sign in there, type the code, pick a vault and approve.
 * Then `wait()` answers the agent with its credential.
 *
 * The poll token that proves this is your sign-up never shows in
 * `console.log` or `JSON.stringify`.
 */
export class AgentSignup {
  readonly id: string;
  /** The code your person types. 8 letters in two groups of four. */
  readonly userCode: string;
  /** Where your person signs in and types the code. */
  readonly verificationUrl: string;
  /** ISO 8601. The sign-up ends then, approved or not. */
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
  #agent: SandboxAgent | undefined;
  #waiting: Promise<SandboxAgent> | undefined;

  /** Made by `OneCLI.signUp`. */
  constructor(started: Started, context: AgentSignupContext) {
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
      throw new OneCLIError("The server's sign-up answer is not safe to use.");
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
    // The server says when the sign-up is over. One more interval leaves room
    // for the poll that hears it, so this stop is only a guard.
    const ends = Date.parse(answer.expiresAt);
    this.#deadline = (Number.isNaN(ends) ? Date.now() + DEFAULT_LIFETIME_MS : ends) + this.#pollEveryMs;
  }

  /**
   * Poll until your person decides, and answer the agent with its credential.
   *
   * The credential is shown once: store `agent.credential` before anything
   * else. The answer cannot disconnect the agent: your person does that in
   * the dashboard, or a managing key with `agents.disconnect(agent.id)`.
   *
   * Throws `OneCLIApiError` when the server ends the sign-up: `code` is
   * `access_denied` (your person said no) or `expired_token` (it is over).
   * Throws `OneCLIError` when the sign-up is over and the server no longer
   * has it, with the server's answer as `cause`.
   * After any other error, call `wait()` again while the sign-up lasts. A
   * `wait()` while another runs answers the same promise: its answer, its
   * error, and the first call's `signal`. After the agent came, `wait()`
   * answers it again with no call.
   */
  wait(options: AgentSignupWaitOptions = {}): Promise<SandboxAgent> {
    if (this.#agent) return Promise.resolve(this.#agent);
    this.#waiting ??= this.#poll(options.signal).finally(() => {
      this.#waiting = undefined;
    });
    return this.#waiting;
  }

  async #poll(signal: AbortSignal | undefined): Promise<SandboxAgent> {
    const request: RequestOptions = signal ? { signal } : {};
    for (;;) {
      // The first poll waits too: your person needs the time, and the server
      // answers slow_down to a poll that comes too soon.
      await pause(Math.max(0, Math.min(this.#pollEveryMs, this.#deadline - Date.now())), signal);
      try {
        const collected = await this.#http.json<CreatedAgent>({
          method: "POST",
          path: `/v2/agent-signups/${seg(this.id)}/token`,
          body: { pollToken: this.#pollToken },
          anonymous: true,
          options: request,
        });
        this.#agent = new SandboxAgent(collected, { apiUrl: this.#http.baseUrl, home: this.#home });
        return this.#agent;
      } catch (error) {
        if (!(error instanceof OneCLIApiError)) throw error;
        const retryAfterMs = (error.retryAfter ?? 0) * 1000;
        if (error.code === "slow_down") {
          this.#pollEveryMs = Math.max(this.#pollEveryMs + SLOW_DOWN_SECONDS * 1000, retryAfterMs);
        } else if (error.statusCode === 429) {
          this.#pollEveryMs = Math.max(this.#pollEveryMs, retryAfterMs);
        } else if (error.statusCode === 401) {
          // "No such sign-up": the server deletes one some time after it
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
    return `AgentSignup(${this.id})`;
  }

  [Symbol.for("nodejs.util.inspect.custom")](): object {
    return this.toJSON();
  }
}

/**
 * POST /v2/agent-signups, with no credential. Sent once, or again only on
 * 429: the server takes no Idempotency-Key here, and a second send could
 * start a second sign-up.
 */
export const startSignup = async (
  http: Http,
  labels: Omit<StartAgentSignupInput, "home">,
  home: string,
): Promise<AgentSignup> => {
  const started = await http.json<Started>({
    method: "POST",
    path: "/v2/agent-signups",
    body: labels,
    anonymous: true,
  });
  return new AgentSignup(started, { http, home });
};
