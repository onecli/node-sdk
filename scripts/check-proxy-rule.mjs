// The proxy rule, proved on the built package through a real proxy.
//
//   pnpm run check:proxy        (after pnpm run build)
//
// The SDK's own API calls never go through the gateway. A stand-in proxy
// answers 407, the way the gateway answers a token it refuses. A stand-in
// API says the session is paused. `status()` and `end()` then run in a fresh
// process whose environment is the one `onecli connect` sets up: the proxy
// variables with the session's token, a NO_PROXY that does not cover the API
// (as a connect shell's does not cover api.onecli.sh), and
// NODE_USE_ENV_PROXY=1. The API is on 127.0.0.1 and NO_PROXY names only
// `localhost`, so the check needs no name lookup.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sdk = pathToFileURL(fileURLToPath(new URL("../lib/index.mjs", import.meta.url))).href;
// Made from parts, so no token-shaped text is in this file.
const token = `${["oc", "agent", "abcdefghijkl"].join("_")}_${"A".repeat(43)}`;

const listen = (server) => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port)));

const proxySaw = [];
const apiSaw = [];
const proxy = http.createServer((req, res) => {
  proxySaw.push(`${req.method} ${req.url}`);
  res.writeHead(407, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "unauthenticated", message: "stand-in" }));
});
proxy.on("connect", (req, socket) => {
  proxySaw.push(`CONNECT ${req.url}`);
  socket.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n");
});
const paused = (req, res) => {
  apiSaw.push(`${req.method} ${req.url} ${req.headers.authorization === `Bearer ${token}` ? "token" : "no token"}`);
  res.writeHead(401, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code: "session_paused", message: "This agent session is paused." } }));
};
const api = http.createServer(paused);

// The same API over TLS, with a certificate no machine trusts: the direct
// path must check it as fetch does, and take NODE_EXTRA_CA_CERTS as fetch does.
const tlsDir = mkdtempSync(join(tmpdir(), "onecli-check-proxy-"));
const certFile = join(tlsDir, "cert.pem");
const keyFile = join(tlsDir, "key.pem");
const confFile = join(tlsDir, "openssl.cnf");
writeFileSync(
  confFile,
  [
    "[req]",
    "distinguished_name = dn",
    "x509_extensions = ext",
    "prompt = no",
    "[dn]",
    "CN = 127.0.0.1",
    "[ext]",
    "subjectAltName = IP:127.0.0.1",
    "basicConstraints = critical, CA:TRUE",
    "",
  ].join("\n"),
);
execFileSync(
  "openssl",
  ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-config", confFile, "-keyout", keyFile, "-out", certFile],
  { stdio: "ignore" },
);
const tlsApi = https.createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, paused);

const proxyPort = await listen(proxy);
const apiPort = await listen(api);
const tlsPort = await listen(tlsApi);

const CHILD = `
  const { OneCLI, OneCLIApiError } = await import(${JSON.stringify(sdk)});
  const me = OneCLI.agentSession({ maxRetries: 0 });
  const calls = [];
  for (const call of ["status", "end"]) {
    try {
      await me[call]();
      calls.push("none");
    } catch (error) {
      calls.push(error instanceof OneCLIApiError ? error.code : error.constructor.name);
    }
  }
  process.stdout.write(JSON.stringify(calls));
`;

/** A script that calls end() must exit by itself: the child is never told to. */
const EXIT_WITHIN_MS = 15_000;

const inShell = (env, apiOrigin = `http://127.0.0.1:${apiPort}`) =>
  new Promise((resolve, reject) => {
    proxySaw.length = 0;
    apiSaw.length = 0;
    const child = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", CHILD], {
      env: {
        PATH: process.env.PATH ?? "",
        ONECLI_AGENT_TOKEN: token,
        ONECLI_API_HOST: apiOrigin,
        ...env,
      },
    });
    let hung = false;
    const limit = setTimeout(() => {
      hung = true;
      child.kill("SIGKILL");
    }, EXIT_WITHIN_MS);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      clearTimeout(limit);
      if (hung) {
        reject(new Error(`the child did not exit by itself in ${EXIT_WITHIN_MS} ms: something holds the process open`));
        return;
      }
      try {
        resolve({ calls: JSON.parse(out), proxy: [...proxySaw], api: [...apiSaw], code });
      } catch {
        reject(new Error(`the child did not answer: ${out} ${err}`));
      }
    });
  });

const shell = (proxyUrl) => ({
  HTTPS_PROXY: proxyUrl,
  HTTP_PROXY: proxyUrl,
  https_proxy: proxyUrl,
  http_proxy: proxyUrl,
  NO_PROXY: "localhost",
  no_proxy: "localhost",
  NODE_USE_ENV_PROXY: "1",
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const direct = ["GET /v2/agent-sessions/me token", "DELETE /v2/agent-sessions/me token"];
const pausedTwice = ["session_paused", "session_paused"];

const cases = [
  {
    name: "the gateway's proxy (a session token in it): straight to the API, the proxy sees nothing",
    env: shell(`http://x:${token}@127.0.0.1:${proxyPort}`),
    ok: (r) => same(r.calls, pausedTwice) && r.code === 0 && r.proxy.length === 0 && same(r.api, direct),
  },
  {
    name: "the forwarder of onecli run (user onecli on loopback): straight to the API",
    env: shell(`http://onecli:RUNPASS@127.0.0.1:${proxyPort}`),
    ok: (r) => same(r.calls, pausedTwice) && r.code === 0 && r.proxy.length === 0 && same(r.api, direct),
  },
  {
    name: "the forwarder of onecli exec --service-id (user service-<id> on loopback): straight to the API",
    env: shell(`http://service-svc_1:RUNPASS@127.0.0.1:${proxyPort}`),
    ok: (r) => same(r.calls, pausedTwice) && r.code === 0 && r.proxy.length === 0 && same(r.api, direct),
  },
  {
    name: "another proxy: still used, the API sees nothing",
    env: shell(`http://127.0.0.1:${proxyPort}`),
    ok: (r) => same(r.calls, ["OneCLIError", "OneCLIError"]) && r.proxy.length === 2 && r.api.length === 0,
  },
  {
    name: "no proxy: straight to the API, as before",
    env: {},
    ok: (r) => same(r.calls, pausedTwice) && r.code === 0 && r.proxy.length === 0 && same(r.api, direct),
  },
  {
    name: "the gateway's proxy, an https API with a certificate nobody trusts: refused, nothing is sent",
    env: shell(`http://x:${token}@127.0.0.1:${proxyPort}`),
    api: `https://127.0.0.1:${tlsPort}`,
    ok: (r) => same(r.calls, ["OneCLIError", "OneCLIError"]) && r.proxy.length === 0 && r.api.length === 0,
  },
  {
    name: "the same, with the certificate in NODE_EXTRA_CA_CERTS: straight to the API over TLS",
    env: { ...shell(`http://x:${token}@127.0.0.1:${proxyPort}`), NODE_EXTRA_CA_CERTS: certFile },
    api: `https://127.0.0.1:${tlsPort}`,
    ok: (r) => same(r.calls, pausedTwice) && r.code === 0 && r.proxy.length === 0 && same(r.api, direct),
  },
];

let failed = 0;
for (const c of cases) {
  const result = await inShell(c.env, c.api);
  const ok = c.ok(result);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${c.name}`);
  if (!ok) console.log(`     calls ${JSON.stringify(result.calls)}, proxy saw ${result.proxy.length}, api saw ${JSON.stringify(result.api)}`);
}
proxy.close();
api.close();
tlsApi.close();
rmSync(tlsDir, { recursive: true, force: true });
if (failed > 0) {
  console.error(`check-proxy: ${failed} of ${cases.length} failed on Node ${process.version}`);
  process.exit(1);
}
console.log(`check-proxy: ok (${cases.length} cases, Node ${process.version})`);
