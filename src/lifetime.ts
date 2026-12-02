/**
 * How long an agent made by `agents.create` lives. One hour unless the caller
 * says otherwise, and forever only when `noExpiry: true` is written.
 */
import { OneCLIError } from "./errors.js";

/** The lifetime of an agent when none is given. */
export const DEFAULT_TTL_SECONDS = 60 * 60;
/** The server's limits: 5 minutes to 90 days ahead. */
export const MIN_TTL_SECONDS = 5 * 60;
export const MAX_TTL_SECONDS = 90 * 24 * 60 * 60;

/**
 * The server has no `ttlSeconds`: it takes a moment in time and refuses one
 * that is under 5 minutes or over 90 days ahead of its own clock. The request
 * takes a moment to arrive, so a short lifetime is sent a little long and the
 * longest one a little short.
 */
const CUSHION_MS = 15_000;

export interface LifetimeInput {
  ttlSeconds?: number;
  expiresAt?: Date | string;
  noExpiry?: boolean;
}

/**
 * The `expiresAt` to send, or undefined for an agent that never expires.
 * Throws on a bad value, before any call is made.
 */
export const resolveExpiry = (input: LifetimeInput, now: number = Date.now()): string | undefined => {
  if (input.noExpiry !== undefined && typeof input.noExpiry !== "boolean") {
    throw new OneCLIError("noExpiry must be true, or left out.");
  }
  const given = [input.ttlSeconds !== undefined, input.expiresAt !== undefined, input.noExpiry === true];
  if (given.filter(Boolean).length > 1) {
    throw new OneCLIError("Give only one of ttlSeconds, expiresAt and noExpiry.");
  }
  if (input.noExpiry === true) return undefined;
  if (input.expiresAt !== undefined) return isoOf(input.expiresAt);

  const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl < MIN_TTL_SECONDS || ttl > MAX_TTL_SECONDS) {
    throw new OneCLIError(
      `ttlSeconds must be a whole number from ${MIN_TTL_SECONDS} (5 minutes) to ${MAX_TTL_SECONDS} (90 days). For an agent that never expires, write noExpiry: true.`,
    );
  }
  const ahead = Math.min(ttl * 1000 + CUSHION_MS, MAX_TTL_SECONDS * 1000 - CUSHION_MS);
  return new Date(now + ahead).toISOString();
};

const isoOf = (value: Date | string): string => {
  if (typeof value === "string") {
    if (value.trim() === "") throw new OneCLIError("expiresAt is empty.");
    return value;
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new OneCLIError("expiresAt is not a valid date.");
  }
  return value.toISOString();
};
