/**
 * One HTTP call that uses no proxy, whatever the environment names. For the
 * SDK's own API calls in a place whose proxy is the gateway (see
 * proxy-rule.ts). Node's `fetch` has no switch for that, and a request with
 * its own agent never reads the proxy variables.
 *
 * Answers a standard `Response`, so the caller reads it as it reads
 * `fetch`'s. A redirect is an error, as with `redirect: "error"`. The
 * certificate settings are Node's own, the same as `fetch` has.
 */
import type { Agent as HttpAgent, IncomingMessage, RequestOptions } from "node:http";

export interface DirectInit {
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  signal: AbortSignal;
}

const NO_BODY = new Set([204, 205, 304]);

let agents: { http: HttpAgent; https: HttpAgent } | undefined;

const toResponse = async (res: IncomingMessage): Promise<Response> => {
  const { Readable } = await import("node:stream");
  const headers = new Headers();
  for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) {
    headers.append(res.rawHeaders[i] ?? "", res.rawHeaders[i + 1] ?? "");
  }
  const status = res.statusCode ?? 0;
  if (NO_BODY.has(status)) {
    res.resume();
    return new Response(null, { status, statusText: res.statusMessage, headers });
  }
  return new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
    status,
    statusText: res.statusMessage,
    headers,
  });
};

export const directFetch = async (url: string, init: DirectInit): Promise<Response> => {
  const target = new URL(url);
  const secure = target.protocol === "https:";
  const lib = secure ? await import("node:https") : await import("node:http");
  if (!agents) {
    const [http, https] = await Promise.all([import("node:http"), import("node:https")]);
    // Their own agents: only the global ones follow the proxy variables.
    agents = { http: new http.Agent({ keepAlive: false }), https: new https.Agent({ keepAlive: false }) };
  }
  // What fetch adds by itself and the server may read: the user agent Node's
  // fetch sends, and the body's length (without it the body goes chunked).
  // No Accept-Encoding: the answer is read as it is sent.
  const headers: Record<string, string> = { "User-Agent": "node", ...init.headers };
  if (init.body !== undefined) headers["Content-Length"] = String(Buffer.byteLength(init.body));
  const options: RequestOptions = {
    method: init.method,
    headers,
    agent: secure ? agents.https : agents.http,
    signal: init.signal,
  };
  return new Promise<Response>((resolve, reject) => {
    const req = lib.request(target, options, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location !== undefined) {
        res.resume();
        reject(new TypeError("unexpected redirect"));
        return;
      }
      toResponse(res).then(resolve, reject);
    });
    req.on("error", reject);
    req.end(init.body);
  });
};
