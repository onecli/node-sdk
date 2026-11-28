import type { ApiErrorDetail } from "./v2/types.js";

/**
 * Anything that looks like a OneCLI key, agent credential, connect token or
 * old agent token, and any user:password in a URL, is replaced before a
 * message is stored on an error.
 */
const SECRET_RE = /\b(?:oc_key_|oc_agent_|oc_connect_|oc_org_|aoc_|oc_)[A-Za-z0-9_\-]{6,}/g;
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
    this.details = data.details.map((d) => ({
      ...d,
      ...(typeof d.message === "string" ? { message: redact(d.message) } : {}),
    }));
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
