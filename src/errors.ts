import { REDACTED } from "./printing.js";
import { TOKEN_CHARS, TOKEN_PREFIXES } from "./token-prefixes.js";
import type { ApiErrorCode, ApiErrorDetail } from "./v2/types.js";

/**
 * Every token the server takes, and any user:password in a URL, is replaced
 * before a message is stored on an error. A token is one of two shapes:
 * a prefix from TOKEN_PREFIXES and one or more token characters, or `oc_`
 * and six or more of them (the keys with no word after `oc_`, or with
 * `oc_org_`). It hides too much sooner than too little. A prefix with
 * nothing after it is not a token, so a hint like `oc_agent_...` stays
 * readable.
 */
const CHAR = `[${TOKEN_CHARS}]`;
const PREFIX = `(?:${Object.values(TOKEN_PREFIXES).join("|")})`;
const SECRET_RE = new RegExp(`(?<![A-Za-z0-9])(?:${PREFIX}${CHAR}+|(?!${PREFIX}(?!${CHAR}))oc_${CHAR}{6,})`, "g");
/**
 * A user:password is what stands between `://` and the next `@`, whatever
 * stands before the `://`. No scheme is matched: a scheme glued to another
 * word (`see_postgres://`) or a very long one hides its password too, and a
 * long text is read once.
 */
const URL_USERINFO_RE = /(:\/\/)[^\s/@]*@/g;

/**
 * The credentials `vaults.connectSource` sends: a 1Password service account
 * token (`ops_` and base64url) and a Bitwarden pairing code (the PSK and the
 * fingerprint, 64 hex characters each, joined by `_`).
 */
const SOURCE_SECRET_RE = /(?<![A-Za-z0-9])(?:ops_[A-Za-z0-9_\-+/=.]{8,}|[0-9a-fA-F]{64}_[0-9a-fA-F]{64})(?![A-Za-z0-9])/g;

export const redact = (text: string): string =>
  text
    .replace(URL_USERINFO_RE, `$1${REDACTED}@`)
    .replace(SOURCE_SECRET_RE, REDACTED)
    .replace(SECRET_RE, REDACTED);

/** Every error this package throws. Its message never holds a key or a token. */
export class OneCLIError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(redact(message), options);
    this.name = "OneCLIError";
  }
}

/** The server answered, and the answer is a failure or cannot be read. */
export class OneCLIRequestError extends OneCLIError {
  public readonly url: string;
  public readonly statusCode: number;

  constructor(
    message: string,
    requestData: { url: string; statusCode: number },
  ) {
    const url = redact(requestData.url);
    super(`[URL=${url}] [StatusCode=${requestData.statusCode}] ${message}`);
    this.name = "OneCLIRequestError";
    this.url = url;
    this.statusCode = requestData.statusCode;
  }
}

/** A failed /v2 call, with the server's error shape. */
export class OneCLIApiError extends OneCLIRequestError {
  /**
   * The server's error code, for example `not_found` or `forbidden`. Typed
   * as the codes the API's description names, so an editor offers them, and
   * as any other string: a newer server may answer a code this version does
   * not know.
   */
  public readonly code: ApiErrorCode | (string & {});
  /** The server's message alone, without the URL and status prefix. */
  public readonly reason: string;
  public readonly details: ApiErrorDetail[];
  /** The X-Request-Id of the call, to quote when asking for help. */
  public readonly requestId: string | null;
  /** Seconds to wait before retrying, from Retry-After. */
  public readonly retryAfter: number | null;

  constructor(
    message: string,
    data: {
      url: string;
      statusCode: number;
      code: string;
      details: ApiErrorDetail[];
      requestId: string | null;
      retryAfter: number | null;
    },
  ) {
    super(message, data);
    this.name = "OneCLIApiError";
    this.code = data.code;
    this.reason = redact(message);
    this.details = data.details.map((d) => ({ ...d, message: redact(d.message) }));
    this.requestId = data.requestId;
    this.retryAfter = data.retryAfter;
  }
}
