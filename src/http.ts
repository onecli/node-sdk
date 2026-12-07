import { OneCLIApiError, OneCLIError, OneCLIRequestError } from "./errors.js";
import { checkMaxRetries, shouldRetry, waitMs } from "./retry.js";
import type { Outcome } from "./retry.js";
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

/** The header that lets the server run a POST once however often it is sent. */
export const IDEMPOTENCY_HEADER = "Idempotency-Key";
/** The server's rule for a key: 1 to 255 visible characters, no space. */
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,255}$/;
/** Set by the server on the stored answer of an earlier try. */
const REPLAYED_HEADER = "idempotent-replayed";

/** The largest answer body the SDK reads, so a broken server cannot exhaust memory. */
const MAX_BODY = 4 << 20;

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Options every call takes as its last argument. */
export interface RequestOptions {
  /** Stops the call at once: the try that is running, the waits and the later tries. */
  signal?: AbortSignal;
  /** Milliseconds one try may take. Default: the client's `timeout`. */
  timeout?: number;
  /** Tries after the first one. Default: the client's `maxRetries`. 0: one try only. */
  maxRetries?: number;
}

/** What `onResponse` is told about one answer. Never a header, a body or a query. */
export interface ResponseInfo {
  method: Method;
  /** The path of the call, without its query. */
  path: string;
  status: number;
  /** The X-Request-Id of the answer, to quote when asking for help. */
  requestId: string | null;
  /** 1 for the first try. */
  attempt: number;
  durationMs: number;
}

export interface HttpRequest {
  method: Method;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Send no Authorization header (public calls). */
  anonymous?: boolean;
  /**
   * A POST whose route takes an Idempotency-Key. The SDK sends one, so the
   * call can be tried again without doing its work twice.
   */
  keyed?: boolean;
  options?: RequestOptions;
}

export interface HttpSettings {
  timeout: number;
  maxRetries: number;
  onResponse?: (info: ResponseInfo) => void;
}

/** What the retry loop needs from the world. Tests pass their own. */
export interface HttpClock {
  now: () => number;
  /** Resolves after `ms`. Rejects as soon as `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  random: () => number;
}

const realSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export const realClock: HttpClock = { now: () => Date.now(), sleep: realSleep, random: () => Math.random() };

/** Refuse a timeout that is not a whole number of milliseconds above 0. */
export const checkTimeout = (timeout: number): number => {
  if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new OneCLIError("The timeout must be a whole number of milliseconds above 0.");
  }
  return timeout;
};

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

interface Answer {
  res: Response;
  url: string;
  text: string;
}

/** How one try ended. `stop`: an error that no later try can change. */
type Try =
  | { kind: "answer"; res: Response; text: string }
  | { kind: "no_answer"; error: OneCLIError }
  | { kind: "stop"; error: OneCLIError };

interface Wire {
  method: Method;
  headers: Record<string, string>;
  body: string | undefined;
}

/**
 * The transport shared by both parts. It holds the bearer in a private field,
 * so the credential never shows in `JSON.stringify`, `util.inspect` or an
 * error message.
 */
export class Http {
  readonly #bearer: string;
  readonly #onResponse: ((info: ResponseInfo) => void) | undefined;
  readonly #clock: HttpClock;
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;

  constructor(baseUrl: string, bearer: string, settings: HttpSettings, clock: HttpClock = realClock) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.#bearer = bearer;
    this.timeout = checkTimeout(settings.timeout);
    this.maxRetries = checkMaxRetries(settings.maxRetries);
    if (settings.onResponse !== undefined && typeof settings.onResponse !== "function") {
      throw new OneCLIError("onResponse must be a function.");
    }
    this.#onResponse = settings.onResponse;
    this.#clock = clock;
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

  /**
   * Send one call once and return the raw response, or throw when no answer
   * came. Never tried again: the kept /v1 call uses this.
   */
  raw = async (req: HttpRequest): Promise<Answer> => {
    const url = this.url(req.path, req.query);
    const started = this.#clock.now();
    const result = await this.#once(url, this.#wire(req), this.timeout, req.options?.signal);
    if (result.kind !== "answer") throw result.error;
    this.#tell(req, result.res, 1, started);
    return { res: result.res, url, text: result.text };
  };

  /** A /v2 call: JSON in, JSON out, the v2 error shape on failure. Tried again when that is safe. */
  json = async <T>(req: HttpRequest): Promise<T> => {
    const { res, url, text } = await this.#send(req);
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

  #wire = (req: HttpRequest): Wire => {
    const headers = this.headers(req.headers, req.anonymous);
    let body: string | undefined;
    if (req.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(req.body);
    }
    return { method: req.method, headers, body };
  };

  /**
   * The retry loop. One deadline is set at the start, `timeout` for each try
   * the call may make, and the waits between tries come out of it: a call
   * never takes longer than `timeout x (maxRetries + 1)`.
   */
  #send = async (req: HttpRequest): Promise<Answer> => {
    const timeout = checkTimeout(req.options?.timeout ?? this.timeout);
    const maxRetries = checkMaxRetries(req.options?.maxRetries ?? this.maxRetries);
    const signal = req.options?.signal;
    const url = this.url(req.path, req.query);
    const wire = this.#wire(req);

    // A key the caller gave. An empty or broken one is refused here: sent as
    // it is, the call would fail in a way that says nothing about the key,
    // and left out, two calls the caller meant as one would both run.
    const given: unknown = wire.headers[IDEMPOTENCY_HEADER];
    if (given !== undefined && (typeof given !== "string" || !IDEMPOTENCY_KEY_RE.test(given))) {
      throw new OneCLIError("idempotencyKey must be 1 to 255 letters, digits or signs, with no space.");
    }

    // One key for every try of this call. A key the caller gave wins.
    if (req.keyed && req.method === "POST" && maxRetries > 0 && wire.headers[IDEMPOTENCY_HEADER] === undefined) {
      wire.headers[IDEMPOTENCY_HEADER] = globalThis.crypto.randomUUID();
    }
    const keyed = req.method === "POST" && wire.headers[IDEMPOTENCY_HEADER] !== undefined;

    const deadline = this.#clock.now() + timeout * (maxRetries + 1);
    for (let attempt = 1; ; attempt += 1) {
      const started = this.#clock.now();
      const result = await this.#once(url, wire, Math.max(1, Math.min(timeout, deadline - started)), signal);
      if (result.kind === "stop") throw result.error;
      if (result.kind === "answer") this.#tell(req, result.res, attempt, started);

      const outcome: Outcome =
        result.kind === "answer"
          ? { kind: "status", status: result.res.status, replayed: result.res.headers.get(REPLAYED_HEADER) === "true" }
          : { kind: "no_answer" };
      if (attempt <= maxRetries && shouldRetry({ method: req.method, keyed, attempt, outcome })) {
        const wait = waitMs(attempt, result.kind === "answer" ? retryAfterOf(result.res) : null, this.#clock.random);
        if (this.#clock.now() + wait < deadline) {
          try {
            await this.#clock.sleep(wait, signal);
          } catch (error) {
            if (signal?.aborted) throw cancelled(url);
            throw error;
          }
          continue;
        }
      }
      if (result.kind === "answer") return { res: result.res, url, text: result.text };
      throw result.error;
    }
  };

  /** One try: send, and read the whole body. */
  #once = async (url: string, wire: Wire, timeoutMs: number, signal: AbortSignal | undefined): Promise<Try> => {
    if (signal?.aborted) return { kind: "stop", error: cancelled(url) };
    const timer = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await fetch(url, {
        method: wire.method,
        headers: wire.headers,
        body: wire.body,
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timer]) : timer,
      });
    } catch {
      if (signal?.aborted) return { kind: "stop", error: cancelled(url) };
      return {
        kind: "no_answer",
        error: new OneCLIError(
          timer.aborted ? `The request to ${safeOrigin(url)} timed out.` : `Could not reach ${safeOrigin(url)}.`,
        ),
      };
    }
    try {
      return { kind: "answer", res, text: await readCapped(res) };
    } catch (error) {
      if (signal?.aborted) return { kind: "stop", error: cancelled(url) };
      if (error instanceof OneCLIError) return { kind: "stop", error };
      return {
        kind: "no_answer",
        error: new OneCLIError(
          timer.aborted
            ? `The request to ${safeOrigin(url)} timed out.`
            : `Reading the answer from ${safeOrigin(url)} failed.`,
        ),
      };
    }
  };

  /** Tell `onResponse` about one answer. What it throws is dropped: a logger must not fail a call. */
  #tell = (req: HttpRequest, res: Response, attempt: number, started: number): void => {
    if (!this.#onResponse) return;
    try {
      this.#onResponse({
        method: req.method,
        path: req.path,
        status: res.status,
        requestId: res.headers.get("x-request-id"),
        attempt,
        durationMs: Math.max(0, this.#clock.now() - started),
      });
    } catch {
      // Dropped on purpose.
    }
  };
}

const cancelled = (url: string): OneCLIError =>
  new OneCLIError(`The request to ${safeOrigin(url)} was cancelled.`);

const retryAfterOf = (res: Response): number | null => {
  const seconds = Number(res.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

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
  return new OneCLIApiError(message, {
    url,
    statusCode: res.status,
    code,
    details,
    requestId,
    retryAfter: retryAfterOf(res),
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
