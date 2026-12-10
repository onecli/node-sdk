// The proxy rule (plan/proxy-rule.md): the SDK's own API calls never go
// through the gateway. The vectors are the CLI's, so the CLI and both SDKs
// decide the same way. Here the direct path is tested in this process
// against a real stand-in API. scripts/check-proxy-rule.mjs proves the whole
// behaviour on the built package, through a real proxy, in a process whose
// environment is a connect shell's.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { OneCLIApiError, OneCLIError } from "../src/errors.js";
import { OneCLI } from "../src/index.js";
import { envProxyFor, gatewayWouldProxy, isGatewayProxy } from "../src/proxy-rule.js";

describe("which proxy is the gateway", () => {
  // The CLI's TestIsGatewayProxy, row for row.
  it.each([
    ["http://x:oc_agent_abc_DEF@gw.example.com:10255", true],
    ["https://x:oc_agent_abc@gw.example.com:443", true],
    ["http://corp-proxy:3128", false],
    ["http://user:pass@corp-proxy:3128", false],
    ["http://oc_key_x:@corp-proxy:3128", false],
    ["http://onecli:RUNPASS@127.0.0.1:52011", true],
    ["http://onecli:RUNPASS@localhost:52011", true],
    ["http://onecli:pass@corp-proxy:3128", false],
    // The forwarder of `onecli exec --service-id` (C4).
    ["http://service-svc_1:RUNPASS@127.0.0.1:52011", true],
    ["http://service-svc_1:RUNPASS@corp-proxy:3128", false],
    // The id must be a service id: 1 to 128 of letters, digits, _ and - (N9).
    ["http://service-:RUNPASS@127.0.0.1:52011", false],
    ["http://service-a.b:RUNPASS@127.0.0.1:52011", false],
    [`http://service-${"a".repeat(128)}:RUNPASS@127.0.0.1:52011`, true],
    [`http://service-${"a".repeat(129)}:RUNPASS@127.0.0.1:52011`, false],
    ["http://service:RUNPASS@127.0.0.1:52011", false],
    ["http://services-1:RUNPASS@127.0.0.1:52011", false],
  ])("%s -> %s", (proxy, gateway) => {
    expect(isGatewayProxy(proxy)).toBe(gateway);
  });

  it.each([
    ["a token as the user", "http://oc_agent_abc:@gw.example.com:10255", true],
    ["a token with an escaped character", "http://x:oc%5Fagent_abc@gw.example.com:10255", true],
    ["the run forwarder on another loopback address", "http://onecli:p@127.8.9.10:52011", true],
    ["the run forwarder on IPv6 loopback", "http://onecli:p@[::1]:52011", true],
    ["words that are no URL", "not a url", false],
    ["nothing", "", false],
  ])("%s", (_name, proxy, gateway) => {
    expect(isGatewayProxy(proxy)).toBe(gateway);
  });
});

describe("the proxy the environment names for an address", () => {
  const api = new URL("https://api.onecli.sh/v2/agent-sessions/me");
  const gw = "http://x:oc_agent_abc@gw.example.com:10255";

  it("is the https one for https and the http one for http, lower case first", () => {
    expect(envProxyFor(api, { HTTPS_PROXY: "http://a:1", HTTP_PROXY: "http://b:1" })).toBe("http://a:1");
    expect(envProxyFor(new URL("http://api.local/x"), { HTTPS_PROXY: "http://a:1", HTTP_PROXY: "http://b:1" })).toBe(
      "http://b:1",
    );
    expect(envProxyFor(api, { HTTPS_PROXY: "http://a:1", https_proxy: "http://c:1" })).toBe("http://c:1");
  });

  it("is none when no variable is set, or one is empty", () => {
    expect(envProxyFor(api, {})).toBeNull();
    expect(envProxyFor(api, { HTTPS_PROXY: "" })).toBeNull();
  });

  it.each([
    ["the host", "api.onecli.sh"],
    ["its parent, with and without a dot", "localhost,.onecli.sh"],
    ["its parent, bare", "onecli.sh"],
    ["a star", "*"],
    ["the host with its port", "api.onecli.sh:443"],
    ["a wildcard parent", "*.onecli.sh"],
    ["spaces between names", "localhost api.onecli.sh"],
  ])("NO_PROXY covers the address by %s", (_name, noProxy) => {
    expect(envProxyFor(api, { HTTPS_PROXY: gw, NO_PROXY: noProxy })).toBeNull();
  });

  it.each([
    ["other hosts", "localhost,127.0.0.1"],
    ["the host on another port", "api.onecli.sh:8443"],
    ["a name that only ends the same", "cli.sh"],
  ])("NO_PROXY of %s does not cover it", (_name, noProxy) => {
    expect(envProxyFor(api, { HTTPS_PROXY: gw, NO_PROXY: noProxy })).toBe(gw);
  });

  it("says a call would reach the gateway only for a gateway proxy that NO_PROXY does not cover", () => {
    expect(gatewayWouldProxy(api.href, { HTTPS_PROXY: gw, NO_PROXY: "localhost,127.0.0.1" })).toBe(true);
    expect(gatewayWouldProxy(api.href, { HTTPS_PROXY: gw, NO_PROXY: "api.onecli.sh" })).toBe(false);
    expect(gatewayWouldProxy(api.href, { HTTPS_PROXY: "http://corp-proxy:3128" })).toBe(false);
    expect(gatewayWouldProxy(api.href, {})).toBe(false);
    expect(gatewayWouldProxy("no url", { HTTPS_PROXY: gw })).toBe(false);
  });
});

describe("the SDK's own calls, with the gateway as the environment's proxy", () => {
  // Made from parts, so no token-shaped text is in this file.
  const TOKEN = `${["oc", "agent", "abcdefghijkl"].join("_")}_${"A".repeat(43)}`;
  const apiSaw: { line: string; authorization: string | undefined; body: string }[] = [];
  let api: http.Server;
  let origin = "";
  let answer: (res: http.ServerResponse) => void;

  beforeAll(async () => {
    api = http.createServer((req, res) => {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      req.on("end", () => {
        apiSaw.push({ line: `${req.method} ${req.url}`, authorization: req.headers.authorization, body });
        answer(res);
      });
    });
    const port = await new Promise<number>((ok) =>
      api.listen(0, "127.0.0.1", () => ok((api.address() as AddressInfo).port)),
    );
    // On 127.0.0.1, with a NO_PROXY below that names only `localhost`: the
    // API is not covered, as api.onecli.sh is not in a connect shell.
    origin = `http://127.0.0.1:${port}`;
  });

  afterAll(() => {
    api.close();
  });

  afterEach(() => {
    apiSaw.length = 0;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** The proxy variables of a shell that `onecli connect` set up. Nothing listens there. */
  const connectShell = (proxy = `http://x:${TOKEN}@127.0.0.1:9`): void => {
    for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"]) vi.stubEnv(name, proxy);
    for (const name of ["NO_PROXY", "no_proxy"]) vi.stubEnv(name, "localhost");
  };

  const json = (status: number, body: unknown) => (res: http.ServerResponse) => {
    res.writeHead(status, { "content-type": "application/json", "x-request-id": "req_direct" });
    res.end(JSON.stringify(body));
  };

  it("reach the API itself and never call fetch, so a paused session reads session_paused", async () => {
    connectShell();
    const fetched = vi.spyOn(globalThis, "fetch");
    answer = json(401, { error: { code: "session_paused", message: "This agent session is paused." } });
    const me = OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 });
    const error = await me.status().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect((error as OneCLIApiError).code).toBe("session_paused");
    expect((error as OneCLIApiError).requestId).toBe("req_direct");
    expect(fetched).not.toHaveBeenCalled();
    expect(apiSaw).toEqual([{ line: "GET /v2/agent-sessions/me", authorization: `Bearer ${TOKEN}`, body: "" }]);
  });

  it("read a 204 with no body: end() of a live session is done", async () => {
    connectShell();
    answer = (res) => {
      res.writeHead(204);
      res.end();
    };
    const me = OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 });
    await expect(me.end()).resolves.toBeUndefined();
    expect(apiSaw.map((c) => c.line)).toEqual(["DELETE /v2/agent-sessions/me"]);
  });

  it("send a body and read the answer's JSON", async () => {
    connectShell();
    answer = json(200, { decision: "allowed" });
    const me = OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 });
    await expect(me.check("GET", "https://api.example.com/x")).resolves.toMatchObject({ decision: "allowed" });
    expect(apiSaw).toHaveLength(1);
    expect(apiSaw[0]?.line).toMatch(/^POST \/v2\//);
    expect(JSON.parse(apiSaw[0]?.body ?? "{}")).toMatchObject({ method: "GET", url: "https://api.example.com/x" });
  });

  it("refuse a redirect, as fetch is told to", async () => {
    connectShell();
    answer = (res) => {
      res.writeHead(302, { location: "http://elsewhere.example/" });
      res.end();
    };
    const me = OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 });
    await expect(me.status()).rejects.toThrow(/Could not reach/);
  });

  it("go past the forwarder of onecli run too", async () => {
    connectShell("http://onecli:RUNPASS@127.0.0.1:9");
    const fetched = vi.spyOn(globalThis, "fetch");
    answer = json(200, { id: "as_1" });
    await OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 }).status();
    expect(fetched).not.toHaveBeenCalled();
  });

  it("leave every other proxy to fetch", async () => {
    connectShell("http://corp-proxy.example:3128");
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ id: "as_1" }), { status: 200 }));
    await OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 }).status();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(apiSaw).toEqual([]);
  });

  it("use fetch where the environment names no proxy", async () => {
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ id: "as_1" }), { status: 200 }));
    await OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0 }).status();
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});


describe("the direct path is the same call as fetch's", () => {
  // Made from parts, so no token-shaped or key-shaped text is in this file.
  const TOKEN = `${["oc", "agent", "abcdefghijkl"].join("_")}_${"B".repeat(43)}`;
  const KEY = ["oc", "key", "directpath0123456789"].join("_");
  const GW = `http://x:${TOKEN}@127.0.0.1:9`;
  type Seen = { line: string; headers: http.IncomingHttpHeaders };
  const seen: Seen[] = [];
  let closed = 0;
  let api: http.Server;
  let origin = "";
  let host = "";
  let answer: (req: http.IncomingMessage, res: http.ServerResponse) => void;

  beforeAll(async () => {
    api = http.createServer((req, res) => {
      req.socket.once("close", () => (closed += 1));
      req.resume();
      req.on("end", () => {
        seen.push({ line: `${req.method} ${req.url}`, headers: req.headers });
        answer(req, res);
      });
    });
    const port = await new Promise<number>((ok) =>
      api.listen(0, "127.0.0.1", () => ok((api.address() as AddressInfo).port)),
    );
    host = `127.0.0.1:${port}`;
    origin = `http://${host}`;
  });

  afterAll(() => {
    api.closeAllConnections();
    api.close();
  });

  afterEach(() => {
    seen.length = 0;
    closed = 0;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const gatewayShell = (): void => {
    for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"]) vi.stubEnv(name, GW);
    for (const name of ["NO_PROXY", "no_proxy"]) vi.stubEnv(name, "localhost");
  };
  const noShell = (): void => {
    for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "NO_PROXY", "no_proxy"]) {
      vi.stubEnv(name, "");
    }
  };
  const json =
    (status: number, body: unknown, headers: Record<string, string> = {}) =>
    (_req: http.IncomingMessage, res: http.ServerResponse): void => {
      res.writeHead(status, { "content-type": "application/json", "x-request-id": "req_direct", ...headers });
      res.end(JSON.stringify(body));
    };
  const never = (): void => undefined;
  const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => "no error", (e: unknown) => e);
  const until = async (done: () => boolean, tries = 200): Promise<void> => {
    for (let i = 0; i < tries && !done(); i += 1) await new Promise((ok) => setTimeout(ok, 10));
  };
  const me = (options: { maxRetries?: number; timeout?: number } = {}) =>
    OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0, ...options });

  it("the deadline stops it with fetch's words, and the socket is closed", async () => {
    gatewayShell();
    const fetched = vi.spyOn(globalThis, "fetch");
    answer = never;
    // On a starved machine the deadline can fire before the server has the
    // request, and then there is no socket of its to count. Such a try says
    // nothing, so the deadline doubles until the server has had one and has
    // seen it close. A socket left open is still red: nothing ever counts.
    for (let timeout = 100; timeout <= 6400 && closed === 0; timeout *= 2) {
      const error = await caught(me({ timeout }).status());
      expect(error).toBeInstanceOf(OneCLIError);
      expect(error).not.toBeInstanceOf(OneCLIApiError);
      expect((error as Error).message).toBe(`The request to ${host} timed out.`);
      await until(() => closed > 0, 30);
    }
    expect(fetched).not.toHaveBeenCalled();
    expect(closed).toBeGreaterThan(0);
  }, 30_000);

  it("the caller's signal stops it with fetch's words, and the socket is closed", async () => {
    gatewayShell();
    answer = never;
    const stop = new AbortController();
    const work = caught(me().status({ signal: stop.signal }));
    await until(() => seen.length === 1);
    stop.abort();
    const error = await work;
    expect(error).toBeInstanceOf(OneCLIError);
    expect((error as Error).message).toBe(`The request to ${host} was cancelled.`);
    await until(() => closed === 1);
    expect(closed).toBe(1);
  });

  it("a network failure is the same error on both paths, field for field", async () => {
    // Nothing listens on port 9 of this machine.
    const dead = { token: TOKEN, url: "http://127.0.0.1:9", maxRetries: 0 };
    gatewayShell();
    const direct = (await caught(OneCLI.agentSession(dead).status())) as OneCLIError;
    noShell();
    const fetched = (await caught(OneCLI.agentSession(dead).status())) as OneCLIError;
    for (const error of [direct, fetched]) {
      expect(error).toBeInstanceOf(OneCLIError);
      expect(error).not.toBeInstanceOf(OneCLIApiError);
      expect(error.message).toBe("Could not reach 127.0.0.1:9.");
    }
    expect(direct.name).toBe(fetched.name);
    expect(Object.keys(direct).sort()).toEqual(Object.keys(fetched).sort());
    expect(String(direct)).not.toContain(TOKEN);
  });

  it("a start is sent once and never again when its answer is lost", async () => {
    gatewayShell();
    answer = (req) => req.socket.destroy();
    const owner = new OneCLI({ key: KEY, url: origin, maxRetries: 3 });
    const error = await caught(owner.agentSessions.create({ vaultId: "vlt_1", services: "all" }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect((error as Error).message).toMatch(/^Could not reach .*\. The call may have run: a session may have started\./);
    expect(seen.map((c) => c.line)).toEqual(["POST /v2/agent-sessions"]);
    expect(seen[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("a 429 waits its Retry-After and is sent again", async () => {
    gatewayShell();
    const at: number[] = [];
    answer = (req, res) => {
      at.push(Date.now());
      if (at.length === 1) json(429, { error: { code: "rate_limited", message: "Slow down." } }, { "retry-after": "1" })(req, res);
      else json(200, { id: "as_1" })(req, res);
    };
    await me({ maxRetries: 1 }).status();
    expect(seen.map((c) => c.line)).toEqual(["GET /v2/agent-sessions/me", "GET /v2/agent-sessions/me"]);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(950);
  });

  it("an error that quotes the token back does not carry it, and onResponse gets the request id", async () => {
    gatewayShell();
    answer = json(400, { error: { code: "bad_request", message: `token ${TOKEN} is wrong`, details: [], requestId: null } });
    const told: unknown[] = [];
    const session = OneCLI.agentSession({ token: TOKEN, url: origin, maxRetries: 0, onResponse: (r) => told.push(r) });
    const error = await caught(session.status());
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect((error as OneCLIApiError).requestId).toBe("req_direct");
    expect(String(error)).not.toContain(TOKEN);
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ method: "GET", status: 400, requestId: "req_direct", attempt: 1 });
    expect(JSON.stringify(told)).not.toContain(TOKEN);
  });

  it("sends the headers fetch sends: the same call on both paths", async () => {
    // What fetch adds for a browser's sake, or for the connection, and no server of ours reads.
    const FETCH_ONLY = ["accept-encoding", "accept-language", "sec-fetch-mode", "connection"];
    const strip = (h: http.IncomingHttpHeaders): Record<string, unknown> =>
      Object.fromEntries(Object.entries(h).filter(([name]) => !FETCH_ONLY.includes(name)));
    answer = json(201, { id: "sv_1" });
    const call = (): Promise<unknown> =>
      new OneCLI({ key: KEY, url: origin, maxRetries: 0 }).vaults.create({ name: "v" }, { idempotencyKey: "idem-1" });

    gatewayShell();
    const fetched = vi.spyOn(globalThis, "fetch");
    await call();
    expect(fetched).not.toHaveBeenCalled();
    noShell();
    await call();
    expect(fetched).toHaveBeenCalledTimes(1);

    const [direct, viaFetch] = seen;
    expect(direct?.line).toBe(viaFetch?.line);
    expect(strip(direct?.headers ?? {})).toEqual(strip(viaFetch?.headers ?? {}));
    expect(direct?.headers).toMatchObject({
      "user-agent": "node",
      "content-type": "application/json",
      "idempotency-key": "idem-1",
      authorization: `Bearer ${KEY}`,
      host,
    });
    expect(direct?.headers["content-length"]).toBeDefined();
    expect(direct?.headers["transfer-encoding"]).toBeUndefined();
    expect(direct?.headers["proxy-authorization"]).toBeUndefined();
  });
});
