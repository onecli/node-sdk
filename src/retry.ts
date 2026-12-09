/**
 * When a failed call is tried again. These are the rules only, with no I/O:
 * `http.ts` runs the loop.
 *
 * A call is tried again only when sending it twice cannot do the work twice:
 * - GET, PUT and DELETE, and a POST that carries an Idempotency-Key, are
 *   tried again when no answer came or the server said "not now".
 * - Every other call is tried again only on 429: the limiter answered before
 *   the call ran.
 *
 * A DELETE that is tried again can find its work done by the try before:
 * `deletedByEarlierTry` says when its 404 means "done".
 */
import { OneCLIError } from "./errors.js";

/** Tries after the first one, unless the client or the call says otherwise. */
export const DEFAULT_MAX_RETRIES = 2;
/** The most `maxRetries` may be. More than this hammers a server that is already down. */
const MAX_RETRIES_LIMIT = 10;

const BASE_MS = 500;
const CAP_MS = 8_000;
/** A little spread on top of the server's Retry-After, so many clients do not come back at once. */
const RETRY_AFTER_SPREAD_MS = 250;

export type RetryMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** How one try ended. `no_answer`: the network failed or the try timed out, so the call may have run. */
export type Outcome =
  | { kind: "no_answer" }
  | { kind: "status"; status: number; replayed: boolean };

export interface RetryQuestion {
  method: RetryMethod;
  /** The call carries an Idempotency-Key. */
  keyed: boolean;
  /** Tries made so far, this one included. 1 after the first try. */
  attempt: number;
  outcome: Outcome;
}

/** Answers that mean "not now" and say nothing about the call itself. */
const NOT_NOW = new Set([502, 503, 504]);

/** Whether the server does the work once however often the call is sent. */
export const isRepeatable = (method: RetryMethod, keyed: boolean): boolean =>
  method === "GET" || method === "PUT" || method === "DELETE" || (method === "POST" && keyed);

export const shouldRetry = (q: RetryQuestion): boolean => {
  const repeatable = isRepeatable(q.method, q.keyed);
  if (q.outcome.kind === "no_answer") return repeatable;
  const { status, replayed } = q.outcome;
  if (status === 429) return true;
  if (NOT_NOW.has(status)) return repeatable;
  // A keyed POST that is sent again while its first try still runs gets a
  // 409. A 409 marked as a replay is the first try's own answer.
  if (status === 409) return q.method === "POST" && q.keyed && q.attempt > 1 && !replayed;
  return false;
};

/**
 * Whether a try that ended this way may have done the call's work: no answer
 * came, or a "not now" came, which a proxy also sends after the server ran
 * the call. A 429 never did: the limiter answered before the call ran.
 */
export const mayHaveRun = (outcome: Outcome): boolean =>
  outcome.kind === "no_answer" || NOT_NOW.has(outcome.status);

/**
 * Whether a DELETE is done although this try answered 404: an earlier try of
 * the same call may have run, so it deleted the thing and this try found
 * nothing left. A 404 with no such earlier try is the caller's to see.
 */
export const deletedByEarlierTry = (method: RetryMethod, outcome: Outcome, earlierTryMayHaveRun: boolean): boolean =>
  method === "DELETE" && earlierTryMayHaveRun && outcome.kind === "status" && outcome.status === 404;

/** Full jitter: a random wait from 0 up to 0.5 s, 1 s, 2 s, ... and 8 s at most. */
export const backoffMs = (attempt: number, random: () => number = Math.random): number =>
  Math.floor(random() * Math.min(CAP_MS, BASE_MS * 2 ** (attempt - 1)));

/** The wait before the next try: the server's Retry-After when it sent one, else the backoff. */
export const waitMs = (
  attempt: number,
  retryAfterSeconds: number | null,
  random: () => number = Math.random,
): number =>
  retryAfterSeconds === null
    ? backoffMs(attempt, random)
    : Math.ceil(retryAfterSeconds * 1000) + Math.floor(random() * RETRY_AFTER_SPREAD_MS);

/** Refuse a `maxRetries` that is not a whole number from 0 to 10. */
export const checkMaxRetries = (value: number): number => {
  if (!Number.isInteger(value) || value < 0 || value > MAX_RETRIES_LIMIT) {
    throw new OneCLIError(`maxRetries must be a whole number from 0 to ${MAX_RETRIES_LIMIT}.`);
  }
  return value;
};
