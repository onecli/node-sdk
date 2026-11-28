import type { ApiErrorDetail } from "./v2/types.js";

/**
 * Every token family the server issues, and any user:password in a URL, is
 * replaced before a message is stored on an error. The families: managing
 * key `oc_key_`, agent credential `oc_agent_`, connect token `oc_connect_`,
 * sign-up poll token `oc_poll_`, directory-sync token `oc_scim_`, old keys
 * `oc_` / `oc_org_`, and old agent tokens `aoc_` / `oat_`. `oc_` covers the
 * `oc_*_` families. Six characters at least, so a hint like `oc_key_...`
 * stays readable.
 */
const SECRET_RE = /(?<![A-Za-z0-9])(?:a?oc|oat)_[A-Za-z0-9_-]{6,}/g;
const URL_USERINFO_RE = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi;

export const redact = (text: string): string =>
  text.replace(URL_USERINFO_RE, "$1[redacted]@").replace(SECRET_RE, "[redacted]");

export class OneCLIError extends Error {
  constructor(message: string) {
    super(redact(message));
    this.name = "OneCLIError";
  }
}

export class OneCLIRequestError extends Error {
  public readonly url: string;
  public readonly statusCode: number;

  constructor(
    message: string,
    requestData: { url: string; statusCode: number },
  ) {
    const url = redact(requestData.url);
    super(`[URL=${url}] [StatusCode=${requestData.statusCode}] ${redact(message)}`);
    this.name = "OneCLIRequestError";
    this.url = url;
    this.statusCode = requestData.statusCode;
  }
}

/** A failed /v2 call, with the server's error shape. */
export class OneCLIApiError extends OneCLIRequestError {
  /** The server's error code, for example `not_found` or `forbidden`. */
  public readonly code: string;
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

export function toOneCLIError(error: unknown): OneCLIError | OneCLIRequestError {
  if (error instanceof OneCLIError || error instanceof OneCLIRequestError) {
    return error;
  }
  if (error instanceof Error) {
    return new OneCLIError(error.message);
  }
  return new OneCLIError(String(error));
}
