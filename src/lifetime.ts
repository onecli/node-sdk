/**
 * How long an agent session runs. The server counts the time: the SDK sends
 * `expiresIn`, `expiresAt` or `noExpiry` as given, and nothing at all when
 * none is given, which the server reads as one hour.
 */
import { OneCLIError } from "./errors.js";

/** The server's limits: 5 minutes to 90 days. */
export const MIN_TTL_SECONDS = 5 * 60;
export const MAX_TTL_SECONDS = 90 * 24 * 60 * 60;

export interface LifetimeInput {
  ttlSeconds?: number;
  expiresAt?: Date | string;
  noExpiry?: boolean;
}

/** The part of a request body that says when the session ends. */
export type LifetimeBody = { expiresIn: number } | { expiresAt: string } | { noExpiry: true } | Record<string, never>;

/**
 * The lifetime to send. An empty object when none was given. Throws on a bad
 * value, before any call is made.
 */
export const lifetimeBody = (input: LifetimeInput): LifetimeBody => {
  if (input.noExpiry !== undefined && input.noExpiry !== true) {
    throw new OneCLIError("noExpiry must be true, or left out.");
  }
  const given = [input.ttlSeconds !== undefined, input.expiresAt !== undefined, input.noExpiry === true];
  if (given.filter(Boolean).length > 1) {
    throw new OneCLIError("Give only one of ttlSeconds, expiresAt and noExpiry.");
  }
  if (input.noExpiry === true) return { noExpiry: true };
  if (input.expiresAt !== undefined) return { expiresAt: isoOf(input.expiresAt) };
  if (input.ttlSeconds === undefined) return {};

  const ttl = input.ttlSeconds;
  if (!Number.isInteger(ttl) || ttl < MIN_TTL_SECONDS || ttl > MAX_TTL_SECONDS) {
    throw new OneCLIError(
      `ttlSeconds must be a whole number from ${MIN_TTL_SECONDS} (5 minutes) to ${MAX_TTL_SECONDS} (90 days). For a session that runs until someone ends it, write noExpiry: true.`,
    );
  }
  return { expiresIn: ttl };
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
