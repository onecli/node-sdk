/** The auth key `authKeys.create` answers: the server's answer, with the key kept out of every print. */
import { INSPECT, REDACTED } from "./printing.js";
import type { NewAuthKey } from "./v2/types.js";

/**
 * A new auth key, with the key itself.
 *
 * The key is shown once, here. It never shows in `console.log`,
 * `JSON.stringify` or a spread of this object: read `key` to store it where
 * the identity's code will read it, and do not log it.
 */
export class CreatedAuthKey {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  /** When the key stops working. null: no end, but it stops by itself after 90 days unused. */
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;

  readonly #key: string;

  constructor(created: NewAuthKey) {
    this.id = created.id;
    this.name = created.name;
    this.createdAt = created.createdAt;
    this.expiresAt = created.expiresAt;
    this.lastUsedAt = created.lastUsedAt;
    this.#key = created.key;
  }

  /** The auth key (`oc_auth_...`). Do not log it. */
  get key(): string {
    return this.#key;
  }

  toJSON(): object {
    return {
      id: this.id,
      name: this.name,
      createdAt: this.createdAt,
      expiresAt: this.expiresAt,
      lastUsedAt: this.lastUsedAt,
      key: REDACTED,
    };
  }

  toString(): string {
    return `CreatedAuthKey(${this.id})`;
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}
