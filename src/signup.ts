/**
 * Agent sign-ups: an agent with no account starts one with `OneCLI.signup`,
 * and its person claims it. The key the sign-up gives reads it back with
 * `signups.me()` on the identity part.
 */
import { OneCLIError } from "./errors.js";
import type { Http, RequestOptions } from "./http.js";
import { INSPECT, REDACTED } from "./printing.js";
import { tokenKind } from "./token-prefixes.js";
import type { Signup, SignupInput, SignupKeyAnswer, StartedSignupAnswer } from "./v2/types.js";

const LOST_SIGNUP =
  "The call may have run: a sign-up may have started, with its key in the answer that was lost. Start a new one: an unclaimed sign-up is deleted after 7 days.";
const LOST_KEY =
  "The call may have run: the new key may have been made, and the old key may no longer work. Read the sign-up with the new key once your person gives it again, or start a new sign-up.";

/** Whether an answer holds a key of a family a sign-up gives. */
const holdsSignupKey = (answer: unknown): answer is SignupKeyAnswer => {
  if (typeof answer !== "object" || answer === null || !("key" in answer) || typeof answer.key !== "string") {
    return false;
  }
  const kind = tokenKind(answer.key);
  return kind === "device" || kind === "authKey";
};

/** The answer's fields, as the server sent them. The constructor copies them. */
export interface StartedSignup extends Readonly<Omit<StartedSignupAnswer, "key" | "claimUrl">> {}

/**
 * A started sign-up, with its key. Give your person `claimUrl` and `code`
 * together, and only to them: whoever opens the link and signs in can claim.
 *
 * The key and the link never show in `console.log`, `JSON.stringify` or a
 * spread of this object. The key (`oc_device_...` for `computer: "person"`,
 * `oc_auth_...` for `"agent"`) is shown once, here: read `key` to store it,
 * and do not log it. `OneCLI.identity({ authKey: started.key })` uses it.
 */
export class StartedSignup {
  readonly #key: string;
  readonly #claimUrl: string;

  constructor(started: StartedSignupAnswer) {
    const { key, claimUrl, ...fields } = started;
    Object.assign(this, fields);
    this.#key = key;
    this.#claimUrl = claimUrl;
  }

  /** The link for your person, with its claim token. Give it to them only, and do not log it. */
  get claimUrl(): string {
    return this.#claimUrl;
  }

  /** The sign-up's key. Do not log it. */
  get key(): string {
    return this.#key;
  }

  toJSON(): object {
    return { ...this, key: REDACTED, claimUrl: REDACTED };
  }

  toString(): string {
    return `StartedSignup(${this.id})`;
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}

/** The key `signups.replaceKey()` answers, kept out of every print. */
export class SignupKey {
  readonly #key: string;

  constructor(key: string) {
    this.#key = key;
  }

  /** The new key, of the kind your person chose. Do not log it. */
  get key(): string {
    return this.#key;
  }

  toJSON(): object {
    return { key: REDACTED };
  }

  toString(): string {
    return "SignupKey";
  }

  [INSPECT](): object {
    return this.toJSON();
  }
}

/**
 * POST /v2/signups, with no key. Sent once, or again only on 429: the
 * server takes no Idempotency-Key here, and a second send could start a
 * second account.
 */
export const startSignup = async (http: Http, input: SignupInput, options?: RequestOptions): Promise<StartedSignup> => {
  if (input.computer !== "person" && input.computer !== "agent") {
    throw new OneCLIError('signup: computer must be "person" or "agent".');
  }
  const started = await http.json<unknown>({
    method: "POST",
    path: "/v2/signups",
    body: input,
    anonymous: true,
    ifLost: LOST_SIGNUP,
    options,
  });
  if (!holdsSignupKey(started)) throw new OneCLIError(`OneCLI answered without the sign-up's key. ${LOST_SIGNUP}`);
  return new StartedSignup(started as StartedSignupAnswer);
};

/**
 * The sign-up the identity part's key came from. Works before the claim and
 * after it.
 */
export class Signups {
  readonly #http: Http;
  constructor(http: Http) {
    this.#http = http;
  }

  /**
   * The sign-up: whether your person opened the link or claimed, what your
   * key belongs to now, and each service you asked for. When `replaceKey`
   * is true, your person chose the other kind: call `replaceKey()`.
   */
  me = (options?: RequestOptions): Promise<Signup> =>
    this.#http.json({ method: "GET", path: "/v2/signups/me", options });

  /**
   * The key of the kind your person chose, once, while `me().replaceKey` is
   * true (409 otherwise). Store the new key and drop the old one: from now
   * on the old key is refused everywhere, so make a new
   * `OneCLI.identity({ authKey: newKey.key })`.
   *
   * Sent once, or again only on 429: a second send would be refused, and the
   * key it made would be lost.
   */
  replaceKey = async (options?: RequestOptions): Promise<SignupKey> => {
    const answer = await this.#http.json<unknown>({
      method: "POST",
      path: "/v2/signups/me/key",
      ifLost: LOST_KEY,
      options,
    });
    if (!holdsSignupKey(answer)) throw new OneCLIError(`OneCLI answered without the new key. ${LOST_KEY}`);
    return new SignupKey(answer.key);
  };
}
