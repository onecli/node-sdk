import { OneCLIApiError, OneCLIError, OneCLIRequestError } from "./errors.js";
import type { ApiErrorBody } from "./v2/types.js";

declare const __SDK_VERSION__: string;

/** This package's version, set at build time from package.json. */
export const SDK_VERSION: string =
  typeof __SDK_VERSION__ === "string" ? __SDK_VERSION__ : "0.0.0-dev";

/** The header that names this client on every call. */
export const CLIENT_HEADER = "OneCLI-Client";
export const CLIENT_VALUE = `node-sdk/${SDK_VERSION}`;

export const DEFAULT_URL = "https://api.onecli.sh";
export const DEFAULT_TIMEOUT = 10_000;

/** The largest answer body the SDK reads, so a broken server cannot exhaust memory. */
const MAX_BODY = 4 << 20;

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface HttpRequest {
  method: Method;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Send no Authorization header (public calls). */
  anonymous?: boolean;
}

/** Remove a trailing slash and refuse a URL that is not plain http(s). */
export const normalizeBaseUrl = (raw: string): string => {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new OneCLIError("The OneCLI url is not a valid URL.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new OneCLIError("The OneCLI url must start with http:// or https://.");
  }
  if (u.username || u.password) {
    throw new OneCLIError("The OneCLI url must not carry a user or password.");
  }
  if (u.search || u.hash || raw.includes("?") || raw.includes("#")) {
    throw new OneCLIError("The OneCLI url must not carry a query or a fragment.");
  }
  return raw.replace(/\/+$/, "");
};

/**
 * The transport shared by both parts. It holds the bearer in a private field,
 * so the credential never shows in `JSON.stringify`, `util.inspect` or an
 * error message.
 */
export class Http {
  readonly #bearer: string;
  readonly baseUrl: string;
  readonly timeout: number;

  constructor(baseUrl: string, bearer: string, timeout: number) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.#bearer = bearer;
    if (!Number.isInteger(timeout) || timeout <= 0) {
      throw new OneCLIError("The timeout must be a whole number of milliseconds above 0.");
    }
    this.timeout = timeout;
  }

  /** Whether a bearer is set. */
  get hasBearer(): boolean {
    return this.#bearer.length > 0;
  }

  url = (path: string, query?: HttpRequest["query"]): string => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    }
    const s = qs.toString();
    return `${this.baseUrl}${path}${s ? `?${s}` : ""}`;
  };

  headers = (extra?: Record<string, string>, anonymous = false): Record<string, string> => {
    const h: Record<string, string> = {
      Accept: "application/json",
      [CLIENT_HEADER]: CLIENT_VALUE,
      ...extra,
    };
    if (!anonymous && this.#bearer) h.Authorization = `Bearer ${this.#bearer}`;
    return h;
  };

  /** Send one call and return the raw response, or throw on a network failure. */
  raw = async (req: HttpRequest): Promise<{ res: Response; url: string; text: string }> => {
    const url = this.url(req.path, req.query);
    const headers = this.headers(req.headers, req.anonymous);
    let body: string | undefined;
    if (req.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(req.body);
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method: req.method,
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      throw new OneCLIError(
        timedOut
          ? `The request to ${safeOrigin(url)} timed out.`
          : `Could not reach ${safeOrigin(url)}.`,
      );
    }
    const text = await readCapped(res).catch((error: unknown) => {
      if (error instanceof OneCLIError) throw error;
      throw new OneCLIError(`Reading the answer from ${safeOrigin(url)} failed.`);
    });
    return { res, url, text };
  };

  /** A /v2 call: JSON in, JSON out, the v2 error shape on failure. */
  json = async <T>(req: HttpRequest): Promise<T> => {
    const { res, url, text } = await this.raw(req);
    if (!res.ok) throw apiError(res, url, text);
    if (res.status === 204 || text === "") return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new OneCLIRequestError("OneCLI answered with a body that is not JSON.", {
        url,
        statusCode: res.status,
      });
    }
  };
}

const safeOrigin = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "the OneCLI API";
  }
};

const readCapped = async (res: Response): Promise<string> => {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new OneCLIError("OneCLI answered with a body that is too large.");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
};

/** Build the error for a failed answer: the v2 shape, then the old flat shapes. */
export const apiError = (res: Response, url: string, text: string): OneCLIApiError => {
  let code = "unknown";
  let message = `OneCLI returned ${res.status}`;
  let details: ApiErrorBody["error"]["details"] = [];
  let requestId: string | null = res.headers.get("x-request-id");
  try {
    const parsed = JSON.parse(text) as unknown;
    if (isRecord(parsed)) {
      const e = parsed.error;
      if (isRecord(e) && typeof e.message === "string") {
        message = e.message;
        if (typeof e.code === "string") code = e.code;
        if (Array.isArray(e.details)) details = e.details.filter(isDetail);
        if (typeof e.requestId === "string") requestId = e.requestId;
      } else if (typeof e === "string") {
        message = e;
      }
    }
  } catch {
    // Not JSON: keep the status line.
  }
  const retry = Number(res.headers.get("retry-after"));
  return new OneCLIApiError(message, {
    url,
    statusCode: res.status,
    code,
    details,
    requestId,
    retryAfter: Number.isFinite(retry) && retry > 0 ? retry : null,
  });
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isDetail = (v: unknown): v is ApiErrorBody["error"]["details"][number] =>
  isRecord(v) && typeof v.field === "string" && typeof v.issue === "string" && typeof v.message === "string";

/** Path segment encoding for ids. `.` and `..` are refused: a URL parser would
 * collapse them and send the call to another route. */
export const seg = (id: string): string => {
  if (typeof id !== "string" || id.length === 0) {
    throw new OneCLIError("An id is required.");
  }
  if (id === "." || id === "..") {
    throw new OneCLIError("An id cannot be . or ..");
  }
  return encodeURIComponent(id);
};
