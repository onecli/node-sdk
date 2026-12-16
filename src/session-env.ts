/**
 * What a sandbox needs to send its calls through the gateway as one agent
 * session: the environment, the one setup command, the hosts to allow, and
 * the address form. Pure functions of the server's answer.
 *
 * The environment has the names the setup script writes, with the same
 * values, so a sandbox started with it and a sandbox that ran the script
 * behave the same. One value says more: `NO_PROXY` always names
 * the API and the gateway. Two more names (`ONECLI_HOME`, `ONECLI_PROFILE`)
 * tell the script where to put its files, so the paths below are known before
 * it runs.
 *
 * Git and gh get a few fixed names too (`GH_AND_GIT_ENV`). gh refuses to run
 * without a token, so `GH_TOKEN` is a placeholder the gateway replaces with
 * the session's credential. SSH never reaches the gateway and an agent holds
 * no SSH key, so git rewrites GitHub's SSH remotes to https (git 2.31 and
 * later read `GIT_CONFIG_COUNT`, `_KEY_n` and `_VALUE_n`). These are the
 * values agent.env gives a shell that passed git no settings of its own.
 * A sandbox whose image passes git settings this way loses them to these:
 * put them first and move the rewrites after them, as agent.env does.
 *
 * Every value is checked against a strict set of characters first: they come
 * from a server and end up in a shell's environment.
 */
import { OneCLIError } from "./errors.js";
import { TOKEN_CHARS, TOKEN_PREFIXES } from "./token-prefixes.js";
import type { SessionGateway } from "./v2/types.js";

/**
 * The names for gh and git, in the order agent.env sets them, after
 * `DENO_CERT`. `ONECLI_GIT_CONFIG_AT` says where the rewrites start, so a
 * shell that reads agent.env as well adds them no second time.
 */
const GH_AND_GIT_ENV: ReadonlyArray<readonly [string, string]> = [
  ["GH_TOKEN", "onecli-gateway-placeholder"],
  ["ONECLI_GIT_CONFIG_AT", "0"],
  ["GIT_CONFIG_KEY_0", "url.https://github.com/.insteadOf"],
  ["GIT_CONFIG_VALUE_0", "git@github.com:"],
  ["GIT_CONFIG_KEY_1", "url.https://github.com/.insteadOf"],
  ["GIT_CONFIG_VALUE_1", "ssh://git@github.com/"],
  ["GIT_CONFIG_KEY_2", "url.https://gist.github.com/.insteadOf"],
  ["GIT_CONFIG_VALUE_2", "git@gist.github.com:"],
  ["GIT_CONFIG_KEY_3", "url.https://gist.github.com/.insteadOf"],
  ["GIT_CONFIG_VALUE_3", "ssh://git@gist.github.com/"],
  ["GIT_CONFIG_COUNT", "4"],
];

/** Where the setup command puts its files in the sandbox, unless `home` says otherwise. */
export const DEFAULT_HOME = "/tmp/onecli";

// The connect script's own rules for the same values.
const TOKEN_RE = new RegExp(`^${TOKEN_PREFIXES.session}[${TOKEN_CHARS}]+$`);
const ID_RE = /^[A-Za-z0-9_-]+$/;
const ADDRESS_RE = /^[A-Za-z0-9.-]+:\d{1,5}$/;
/** The API's address: http or https, a plain host name or an IPv6 address in brackets, a plain path. */
const API_URL_RE = /^https?:\/\/(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(:\d+)?(\/[A-Za-z0-9._/-]*)?$/;
const HOME_RE = /^\/[A-Za-z0-9._/-]+$/;
/** A host for the address form: a name or an IPv4 address, with a port if it has one. */
const UPSTREAM_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::(\d{1,5}))?$/;

export interface SessionEnvInput {
  token: string;
  sessionId: string;
  vaultId: string;
  gateway: SessionGateway;
  /** The API's address, as the sandbox reaches it. */
  apiUrl: string;
  /** The folder in the sandbox for the certificate files. */
  home: string;
}

/**
 * The one line to run once in the sandbox, in a shell. It fetches the connect
 * script from the API and runs it. The script takes no argument: it reads the
 * session's token from the environment, so the line itself holds no secret.
 * The script writes the two certificate files the environment points at.
 * Running it again is safe.
 *
 * The fetch must not go through the gateway and must not use the certificate
 * files, which do not exist yet. The script is read whole before it runs, so
 * a download that was cut off runs nothing.
 */
export const SETUP_COMMAND =
  `s=$(env -u CURL_CA_BUNDLE -u SSL_CERT_FILE curl --noproxy '*' -fsSL "$ONECLI_API_HOST/v1/install/connect")` +
  ` && printf %s "$s" | sh`;

/** Refuse a folder that is not a plain absolute path. Returns it with no slash at the end. */
export const checkHome = (home: string): string => {
  if (typeof home !== "string" || !HOME_RE.test(home) || home.split("/").includes("..")) {
    throw new OneCLIError(
      "home must be an absolute path in the sandbox made of letters, digits, dots, dashes, underscores and slashes, like /tmp/onecli.",
    );
  }
  const trimmed = home.replace(/\/+$/, "");
  if (trimmed === "") throw new OneCLIError("home cannot be the root folder.");
  return trimmed;
};

const hostOfAddress = (address: string): string => address.slice(0, address.lastIndexOf(":"));

const checkGateway = (gateway: SessionGateway): SessionGateway => {
  if (typeof gateway !== "object" || gateway === null) {
    throw new OneCLIError("The server's answer had no gateway.");
  }
  if (gateway.scheme !== "http" && gateway.scheme !== "https") {
    throw new OneCLIError("The server's gateway scheme is not http or https.");
  }
  if (typeof gateway.address !== "string" || !ADDRESS_RE.test(gateway.address)) {
    throw new OneCLIError("The server's gateway address is not a plain host and port.");
  }
  return gateway;
};

const checkApiUrl = (apiUrl: string): URL => {
  if (typeof apiUrl !== "string" || !API_URL_RE.test(apiUrl)) {
    throw new OneCLIError(
      "The API address cannot go into a sandbox's environment: it must be http or https, a plain host name, and a plain path.",
    );
  }
  try {
    return new URL(apiUrl);
  } catch {
    throw new OneCLIError("The API address is not a valid URL.");
  }
};

/** An IPv6 host comes in brackets from a URL. An allow list takes the bare address. */
const bare = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

/**
 * NO_PROXY: calls to the API and to the gateway's own address go straight
 * there, never through the proxy. Both hosts are in `allowHosts`, so the
 * direct call is always open.
 *
 * The gateway is named for the address form (`baseUrl`): that call already
 * goes to the gateway, and sent through the proxy as well it fails from
 * Node's `http` and `https` modules in a sandbox that allows hosts by name,
 * because they give an HTTPS proxy no server name (nodejs/node#66718).
 *
 * An IPv6 address is left out, as the connect script does: clients do not
 * agree on how to spell one here.
 */
const noProxyFor = (api: URL, gateway: SessionGateway): string => {
  const hosts = ["localhost", "127.0.0.1"];
  for (const host of [api.hostname, hostOfAddress(gateway.address)]) {
    if (host !== "" && !host.includes(":") && !host.startsWith("[") && !hosts.includes(host)) hosts.push(host);
  }
  return hosts.join(",");
};

/** The environment for the sandbox. It holds the session's token. */
export const buildSessionEnv = (input: SessionEnvInput): Record<string, string> => {
  if (typeof input.token !== "string" || !TOKEN_RE.test(input.token)) {
    throw new OneCLIError("The server's answer had no agent session token that is safe to use.");
  }
  if (!ID_RE.test(input.sessionId) || !ID_RE.test(input.vaultId)) {
    throw new OneCLIError("The server's agent session id or vault id is not safe to use.");
  }
  const gateway = checkGateway(input.gateway);
  const api = checkApiUrl(input.apiUrl);
  const home = checkHome(input.home);

  const proxy = `${gateway.scheme}://x:${input.token}@${gateway.address}`;
  const noProxy = noProxyFor(api, gateway);
  // The gateway's certificate alone, for a setting that ADDS to a trust store.
  const caFile = `${home}/gateway-ca.pem`;
  // The system's roots and the gateway's certificate, for a setting that REPLACES one.
  const bundleFile = `${home}/ca-bundle.pem`;

  return {
    ONECLI_AGENT_SESSION_ID: input.sessionId,
    ONECLI_VAULT_ID: input.vaultId,
    ONECLI_AGENT_TOKEN: input.token,
    ONECLI_API_HOST: input.apiUrl,
    ONECLI_HOME: home,
    // The script adds one line to a shell profile. A sandbox whose
    // environment is already set needs none.
    ONECLI_PROFILE: "/dev/null",
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    https_proxy: proxy,
    http_proxy: proxy,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    NODE_EXTRA_CA_CERTS: caFile,
    NODE_USE_ENV_PROXY: "1",
    SSL_CERT_FILE: bundleFile,
    CURL_CA_BUNDLE: bundleFile,
    REQUESTS_CA_BUNDLE: bundleFile,
    GIT_SSL_CAINFO: bundleFile,
    PGSSLROOTCERT: bundleFile,
    AWS_CA_BUNDLE: bundleFile,
    DENO_CERT: bundleFile,
    ...Object.fromEntries(GH_AND_GIT_ENV),
  };
};

/** The hosts a sandbox must reach, for an egress allow list: the gateway and the API. */
export const allowHostsFor = (apiUrl: string, gateway: SessionGateway): string[] => {
  const hosts = [hostOfAddress(checkGateway(gateway).address), bare(checkApiUrl(apiUrl).hostname)];
  return [...new Set(hosts)];
};

/**
 * The address form of one API's host: a base URL on the gateway, for a
 * client that cannot use a proxy. The client must send the session's token
 * as `Authorization: Bearer`.
 */
export const gatewayBaseUrl = (gateway: SessionGateway, host: string): string => {
  const upstream = typeof host === "string" ? host.trim().toLowerCase() : "";
  const match = UPSTREAM_RE.exec(upstream);
  if (!match || (match[1] !== undefined && Number(match[1]) > 65535)) {
    throw new OneCLIError("baseUrl: give the API's host, like api.example.com, with no scheme and no path.");
  }
  const { scheme, address } = checkGateway(gateway);
  const standardPort = scheme === "https" ? ":443" : ":80";
  const authority = address.endsWith(standardPort) ? address.slice(0, -standardPort.length) : address;
  return `${scheme}://${authority}/r/${upstream}`;
};
