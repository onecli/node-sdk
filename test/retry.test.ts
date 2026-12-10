import { describe, expect, it } from "vitest";
import {
  backoffMs,
  checkMaxRetries,
  DEFAULT_MAX_RETRIES,
  deletedByEarlierTry,
  isRepeatable,
  mayHaveRun,
  shouldRetry,
  waitMs,
  type Outcome,
  type RetryMethod,
} from "../src/retry.js";

const NO_ANSWER: Outcome = { kind: "no_answer" };
const status = (code: number, replayed = false): Outcome => ({ kind: "status", status: code, replayed });

describe("which calls are safe to send twice", () => {
  it.each<[RetryMethod, boolean, boolean]>([
    ["GET", false, true],
    ["PUT", false, true],
    ["DELETE", false, true],
    ["POST", true, true],
    ["POST", false, false],
    ["PATCH", false, false],
    ["PATCH", true, false],
  ])("%s, keyed %s: %s", (method, keyed, expected) => {
    expect(isRepeatable(method, keyed)).toBe(expected);
  });
});

describe("shouldRetry", () => {
  // method, keyed, attempt, outcome, tried again?
  it.each<[RetryMethod, boolean, number, Outcome, boolean]>([
    // No answer: only a call that is safe to send twice.
    ["GET", false, 1, NO_ANSWER, true],
    ["PUT", false, 1, NO_ANSWER, true],
    ["DELETE", false, 1, NO_ANSWER, true],
    ["POST", true, 1, NO_ANSWER, true],
    ["POST", false, 1, NO_ANSWER, false],
    ["PATCH", false, 1, NO_ANSWER, false],
    // "Not now" answers follow the same rule.
    ["GET", false, 1, status(502), true],
    ["GET", false, 1, status(503), true],
    ["GET", false, 1, status(504), true],
    ["POST", true, 1, status(503), true],
    ["POST", false, 1, status(502), false],
    ["POST", false, 1, status(503), false],
    ["POST", false, 1, status(504), false],
    ["PATCH", false, 1, status(503), false],
    // The limiter answered before the call ran: every method.
    ["GET", false, 1, status(429), true],
    ["POST", false, 1, status(429), true],
    ["PATCH", false, 1, status(429), true],
    ["DELETE", false, 2, status(429), true],
    // Answers about the call itself are final.
    ["GET", false, 1, status(400), false],
    ["GET", false, 1, status(401), false],
    ["GET", false, 1, status(403), false],
    ["GET", false, 1, status(404), false],
    ["GET", false, 1, status(422), false],
    ["GET", false, 1, status(500), false],
    ["POST", true, 1, status(500), false],
    ["GET", false, 1, status(200), false],
    // 409: only a keyed POST, on a later try, when it is not a replay.
    ["POST", true, 2, status(409), true],
    ["POST", true, 3, status(409), true],
    ["POST", true, 1, status(409), false],
    ["POST", true, 2, status(409, true), false],
    ["POST", false, 2, status(409), false],
    ["PUT", false, 2, status(409), false],
    ["PATCH", false, 2, status(409), false],
  ])("%s keyed=%s try %i %j: %s", (method, keyed, attempt, outcome, expected) => {
    expect(shouldRetry({ method, keyed, attempt, outcome })).toBe(expected);
  });
});

describe("the wait between tries", () => {
  it("is random between 0 and a cap that doubles: 0.5 s, 1 s, 2 s, then 8 s at most", () => {
    const almostOne = (): number => 0.999999;
    expect(backoffMs(1, () => 0)).toBe(0);
    expect(backoffMs(1, almostOne)).toBe(499);
    expect(backoffMs(2, almostOne)).toBe(999);
    expect(backoffMs(3, almostOne)).toBe(1999);
    expect(backoffMs(5, almostOne)).toBe(7999);
    expect(backoffMs(9, almostOne)).toBe(7999);
    expect(backoffMs(3, () => 0.5)).toBe(1000);
  });

  it("follows the server's Retry-After, with a little spread on top", () => {
    expect(waitMs(1, 2, () => 0)).toBe(2000);
    expect(waitMs(1, 2, () => 0.999999)).toBe(2249);
    expect(waitMs(4, 0.5, () => 0)).toBe(500);
  });

  it("uses the backoff when the server named no wait", () => {
    expect(waitMs(2, null, () => 0.5)).toBe(500);
  });
});

describe("maxRetries", () => {
  it("is 2 by default", () => {
    expect(DEFAULT_MAX_RETRIES).toBe(2);
  });

  it.each([0, 1, 2, 10])("takes %s", (value) => {
    expect(checkMaxRetries(value)).toBe(value);
  });

  it.each([-1, 1.5, 11, Number.NaN, Number.POSITIVE_INFINITY])("refuses %s", (value) => {
    expect(() => checkMaxRetries(value)).toThrow("maxRetries must be a whole number from 0 to 10.");
  });
});

describe("a DELETE that an earlier try may have done", () => {
  const status = (code: number): Outcome => ({ kind: "status", status: code, replayed: false });

  it.each([
    [{ kind: "no_answer" } satisfies Outcome, true],
    [status(502), true],
    [status(503), true],
    [status(504), true],
    // The limiter answered before the call ran.
    [status(429), false],
    [status(500), false],
    [status(404), false],
  ])("a try that ended as %j may have run: %s", (outcome, expected) => {
    expect(mayHaveRun(outcome)).toBe(expected);
  });

  it("counts a 404 as done only for a DELETE with such an earlier try", () => {
    expect(deletedByEarlierTry("DELETE", status(404), true)).toBe(true);
    expect(deletedByEarlierTry("DELETE", status(404), false)).toBe(false);
    expect(deletedByEarlierTry("DELETE", status(403), true)).toBe(false);
    expect(deletedByEarlierTry("DELETE", { kind: "no_answer" }, true)).toBe(false);
    for (const method of ["GET", "PUT", "PATCH", "POST"] satisfies RetryMethod[]) {
      expect(deletedByEarlierTry(method, status(404), true)).toBe(false);
    }
  });
});
