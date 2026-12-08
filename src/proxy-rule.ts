/**
 * The proxy rule: this SDK's own calls to the OneCLI API never go through
 * the gateway. One rule for the CLI and both SDKs.
 *
 * In a shell that `onecli connect` set up, the proxy variables name the
 * gateway with the session's token in them. A call to the API sent that way
 * is the gateway's to answer: a paused or ended session then reads "could
 * not reach" (the gateway's 407), never the API's `session_paused` or
 * `session_over`, and a managing key would ride through the gateway.
 *
 *   1. Take the proxy the environment names for the API's address,
 *      honouring NO_PROXY.
 *   2. None: go direct.
 *   3. It is the gateway: go direct.
 *   4. Else use it. A company proxy keeps working.
 */
import { TOKEN_PREFIXES } from "./token-prefixes.js";

type Env = Record<string, string | undefined>;

const set = (v: string | undefined): string | undefined => (v === undefined || v === "" ? undefined : v);

const LOOPBACK_V4 = /^127(?:\.\d{1,3}){3}$/;

const isLoopback = (hostname: string): boolean => {
  const host = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  return host === "localhost" || host === "::1" || LOOPBACK_V4.test(host);
};

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** A service id as the CLI reads one in a proxy user (`service-<id>`). */
const SERVICE_USER_RE = /^service-[A-Za-z0-9_-]{1,128}$/;

/**
 * Whether a proxy URL leads to the gateway: its user or password is an agent
 * session's token, or it is the forwarder of `onecli run` (user `onecli` on
 * a loopback host) or of `onecli exec --service-id` (user `service-` and a
 * service id, on a loopback host). A URL that does not parse is not the gateway.
 */
export const isGatewayProxy = (proxyUrl: string): boolean => {
  let url: URL;
  try {
    url = new URL(proxyUrl);
  } catch {
    return false;
  }
  const user = decoded(url.username);
  const password = decoded(url.password);
  if (user.startsWith(TOKEN_PREFIXES.session) || password.startsWith(TOKEN_PREFIXES.session)) return true;
  return (user === "onecli" || SERVICE_USER_RE.test(user)) && isLoopback(url.hostname);
};

const DEFAULT_PORTS: Record<string, string> = { "http:": "80", "https:": "443" };

/** Whether NO_PROXY keeps this address off every proxy, as Node reads it. */
const noProxyCovers = (target: URL, noProxy: string): boolean => {
  const host = target.hostname.toLowerCase();
  const port = target.port || DEFAULT_PORTS[target.protocol] || "";
  for (const raw of noProxy.split(/[\s,]+/)) {
    if (raw === "") continue;
    if (raw === "*") return true;
    const at = raw.match(/^(.+):(\d+)$/);
    const name = (at ? (at[1] ?? "") : raw).toLowerCase().replace(/^\*?\./, "");
    if (at && at[2] !== port) continue;
    if (name !== "" && (host === name || host.endsWith(`.${name}`))) return true;
  }
  return false;
};

/**
 * The proxy the environment names for this address, or null. The lower-case
 * name wins over the upper-case one, as in Node.
 */
export const envProxyFor = (target: URL, env: Env = process.env): string | null => {
  const proxy =
    target.protocol === "https:"
      ? (set(env.https_proxy) ?? set(env.HTTPS_PROXY))
      : target.protocol === "http:"
        ? (set(env.http_proxy) ?? set(env.HTTP_PROXY))
        : undefined;
  if (proxy === undefined) return null;
  const noProxy = set(env.no_proxy) ?? set(env.NO_PROXY);
  if (noProxy !== undefined && noProxyCovers(target, noProxy)) return null;
  return proxy;
};

/** Whether a call to this address would be sent to the gateway by the environment's proxy settings. */
export const gatewayWouldProxy = (target: string, env: Env = process.env): boolean => {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  const proxy = envProxyFor(url, env);
  return proxy !== null && isGatewayProxy(proxy);
};
