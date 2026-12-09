import { describe, expect, it } from "vitest";
import { OneCLIError } from "../src/errors.js";
import { lifetimeBody, MAX_TTL_SECONDS, MIN_TTL_SECONDS, type LifetimeInput } from "../src/lifetime.js";

/** A value that did not come through the type checker, as plain JavaScript could send it. */
const loose = (value: unknown): LifetimeInput => JSON.parse(JSON.stringify(value));

describe("an agent session's lifetime", () => {
  it("sends nothing when nothing is given: the server gives one hour", () => {
    expect(lifetimeBody({})).toEqual({});
  });

  it("sends ttlSeconds as expiresIn: the server counts the time, not this clock", () => {
    expect(lifetimeBody({ ttlSeconds: MIN_TTL_SECONDS })).toEqual({ expiresIn: 300 });
    expect(lifetimeBody({ ttlSeconds: 7200 })).toEqual({ expiresIn: 7200 });
    expect(lifetimeBody({ ttlSeconds: MAX_TTL_SECONDS })).toEqual({ expiresIn: 7_776_000 });
  });

  it("passes expiresAt on: a Date as ISO 8601, a string as it is", () => {
    expect(lifetimeBody({ expiresAt: new Date("2026-12-24T00:00:00Z") })).toEqual({
      expiresAt: "2026-12-24T00:00:00.000Z",
    });
    expect(lifetimeBody({ expiresAt: "2026-12-24T00:00:00Z" })).toEqual({ expiresAt: "2026-12-24T00:00:00Z" });
  });

  it("has no end only when noExpiry: true is written", () => {
    expect(lifetimeBody({ noExpiry: true })).toEqual({ noExpiry: true });
  });

  it.each([
    ["false", { noExpiry: false }],
    ["the word yes", { noExpiry: "yes" }],
    ["1", { noExpiry: 1 }],
  ])("refuses a noExpiry that is not true: %s", (_name, input) => {
    expect(() => lifetimeBody(loose(input))).toThrow("noExpiry must be true");
  });

  it("refuses a date that is not one", () => {
    expect(() => lifetimeBody({ expiresAt: new Date("nope") })).toThrow("not a valid date");
    expect(() => lifetimeBody({ expiresAt: "  " })).toThrow("empty");
    expect(() => lifetimeBody(loose({ expiresAt: 42 }))).toThrow(OneCLIError);
  });

  it.each([0, 299, MAX_TTL_SECONDS + 1, 600.5, Number.NaN, Number.POSITIVE_INFINITY, -600])(
    "refuses ttlSeconds %s before any call",
    (ttlSeconds) => {
      expect(() => lifetimeBody({ ttlSeconds })).toThrow("ttlSeconds must be a whole number from 300");
    },
  );

  it("refuses ttlSeconds that is text", () => {
    expect(() => lifetimeBody(loose({ ttlSeconds: "600" }))).toThrow(OneCLIError);
  });

  it.each([
    [{ ttlSeconds: 600, expiresAt: "2026-12-24T00:00:00Z" }],
    [{ ttlSeconds: 600, noExpiry: true }],
    [{ expiresAt: "2026-12-24T00:00:00Z", noExpiry: true }],
  ])("refuses two lifetimes at once: %j", (input) => {
    expect(() => lifetimeBody(loose(input))).toThrow("only one of ttlSeconds, expiresAt and noExpiry");
  });
});
