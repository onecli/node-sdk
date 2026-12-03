import { describe, expect, it } from "vitest";
import { OneCLIError } from "../src/errors.js";
import { DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS, MIN_TTL_SECONDS, resolveExpiry, type LifetimeInput } from "../src/lifetime.js";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const at = (ms: number): string => new Date(NOW + ms).toISOString();
const CUSHION = 15_000;

describe("an agent's lifetime", () => {
  it("is one hour when nothing is given", () => {
    expect(DEFAULT_TTL_SECONDS).toBe(3600);
    expect(resolveExpiry({}, NOW)).toBe(at(3600_000 + CUSHION));
  });

  it("is one hour too when noExpiry is false", () => {
    expect(resolveExpiry({ noExpiry: false }, NOW)).toBe(at(3600_000 + CUSHION));
  });

  it("never expires only when noExpiry: true is written", () => {
    expect(resolveExpiry({ noExpiry: true }, NOW)).toBeUndefined();
  });

  it("turns ttlSeconds into a moment, a little long so the shortest one passes the server's check", () => {
    expect(resolveExpiry({ ttlSeconds: MIN_TTL_SECONDS }, NOW)).toBe(at(300_000 + CUSHION));
    expect(resolveExpiry({ ttlSeconds: 7200 }, NOW)).toBe(at(7200_000 + CUSHION));
  });

  it("sends the longest lifetime a little short, so it passes the server's check too", () => {
    expect(resolveExpiry({ ttlSeconds: MAX_TTL_SECONDS }, NOW)).toBe(at(MAX_TTL_SECONDS * 1000 - CUSHION));
  });

  it.each([0, -1, 299, 300.5, MAX_TTL_SECONDS + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses ttlSeconds %s, and 0 never means forever",
    (ttlSeconds) => {
      expect(() => resolveExpiry({ ttlSeconds }, NOW)).toThrow(/ttlSeconds must be a whole number from 300/);
    },
  );

  it("passes expiresAt on: a Date as ISO 8601, a string as it is", () => {
    expect(resolveExpiry({ expiresAt: new Date(NOW + 60_000) }, NOW)).toBe(at(60_000));
    expect(resolveExpiry({ expiresAt: "2026-12-24T00:00:00Z" }, NOW)).toBe("2026-12-24T00:00:00Z");
  });

  it("refuses a date that is not one", () => {
    expect(() => resolveExpiry({ expiresAt: new Date(Number.NaN) }, NOW)).toThrow("expiresAt is not a valid date.");
    expect(() => resolveExpiry({ expiresAt: " " }, NOW)).toThrow("expiresAt is empty.");
  });

  it.each<LifetimeInput>([
    { ttlSeconds: 600, expiresAt: new Date(NOW + 600_000) },
    { ttlSeconds: 600, noExpiry: true },
    { expiresAt: "2026-12-24T00:00:00Z", noExpiry: true },
  ])("refuses two lifetimes at once: %j", (input) => {
    expect(() => resolveExpiry(input, NOW)).toThrow("Give only one of ttlSeconds, expiresAt and noExpiry.");
  });

  it("refuses a noExpiry that is not true or false, such as the word yes", () => {
    const loose: LifetimeInput = JSON.parse('{"noExpiry":"yes"}');
    expect(() => resolveExpiry(loose, NOW)).toThrow(OneCLIError);
  });
});
