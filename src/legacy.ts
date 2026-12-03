// The one /v1 call the SDK keeps from before OneCLI 3.0. It is deprecated
// and goes when the server removes its route. The old agent calls are gone:
// OneCLI 3.0 answers 410 to their routes.
import { OneCLIRequestError } from "./errors.js";
import type { Http } from "./http.js";

/** Per-call options of the kept call. */
export interface LegacyRequestOptions {
  /** The vault (workspace) the call is for. A managing key needs one. */
  projectId?: string;
}

export class LegacyV1 {
  readonly #http: Http;
  readonly #projectId: string | null;

  constructor(http: Http, projectId: string | null) {
    this.#http = http;
    this.#projectId = projectId;
  }

  #headers = (o?: LegacyRequestOptions): Record<string, string> | undefined => {
    const p = o?.projectId ?? this.#projectId;
    return p ? { "X-Project-Id": p } : undefined;
  };

  #get = async (path: string, o?: LegacyRequestOptions): Promise<string> => {
    const { res, url, text } = await this.#http.raw({ method: "GET", path, headers: this.#headers(o) });
    if (!res.ok) throw legacyError(res, url, text);
    return text;
  };

  /**
   * @deprecated Kept from the old model. The gateway skill markdown. With a
   * managing key, set `projectId` to a vault id.
   */
  getGatewaySkill = (options?: LegacyRequestOptions): Promise<string> =>
    this.#get("/v1/skill/gateway", options);
}

/** The server's message from an old flat or nested error body, else the status line. */
const legacyError = (res: Response, url: string, text: string): OneCLIRequestError => {
  let message = `OneCLI returned ${res.status} ${res.statusText}`;
  try {
    const body = JSON.parse(text) as { error?: string | { message?: string } };
    const m = typeof body.error === "string" ? body.error : body.error?.message;
    if (m) message = m;
  } catch {
    // keep the status line
  }
  return new OneCLIRequestError(message, { url, statusCode: res.status });
};
