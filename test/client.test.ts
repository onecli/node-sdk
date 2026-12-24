import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_HEADER,
  OneCLI,
  OneCLIAgentSession,
  OneCLIApiError,
  OneCLIError,
  OneCLIIdentity,
  OneCLIRequestError,
  SDK_VERSION,
} from "../src/index.js";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

const KEY = "oc_key_ownersecret0123456789";
const TOKEN = "oc_agent_sessionsecret0123456789";
const AUTH_KEY = ["oc", "auth", "identitysecret0123456789"].join("_");
const URL_ = "https://api.test";

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

let calls: Call[] = [];
let answers: Array<(c: Call) => Response> = [];

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const answer = (...r: Array<Response | ((c: Call) => Response)>): void => {
  answers.push(...r.map((x) => (typeof x === "function" ? x : () => x)));
};

beforeEach(() => {
  calls = [];
  answers = [];
  for (const v of ["ONECLI_API_KEY", "ONECLI_AUTH_KEY", "ONECLI_URL", "ONECLI_AGENT_TOKEN", "ONECLI_API_HOST"]) {
    vi.stubEnv(v, "");
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(input),
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const next = answers.shift();
    if (!next) throw new Error("no answer queued");
    return next(call);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const owner = () => new OneCLI({ key: KEY, url: URL_ });
const session = () => OneCLI.agentSession({ token: TOKEN, url: URL_ });
const identity = () => OneCLI.identity({ authKey: AUTH_KEY, url: URL_ });

const vault = {
  id: "v1", name: "Prod", slug: null, logoUrl: null, sessionCount: 0, serviceCount: 0,
  memberCount: 1, canManage: true, members: [], lastUsedAt: null, createdAt: "2026-11-28T00:00:00Z",
  mcpUrl: "https://mcp.test/mcp/v1",
};
const self = {
  id: "s1", name: "bot", expiresAt: null,
  vault: { id: "v1", name: "Prod" },
  gateway: { address: "gw.example:443", scheme: "https" },
};

describe("the client header", () => {
  it("names this package and its version on every call", async () => {
    answer(json(200, { data: [], nextCursor: null }), new Response("# Skill"), json(200, self), json(200, { status: "ok", version: "x", timestamp: "t" }));
    await owner().vaults.list();
    await owner().skill();
    await session().status();
    await owner().health();
    expect(SDK_VERSION).toBe(pkg.version);
    for (const c of calls) expect(c.headers[CLIENT_HEADER.toLowerCase()]).toBe(`node-sdk/${pkg.version}`);
  });

  it("sends the bearer of the part, and none on public calls", async () => {
    answer(json(200, vault), json(200, self), json(200, { status: "ok", version: "x", timestamp: "t" }), json(200, vault));
    await owner().vaults.get("v1");
    await session().status();
    await owner().health();
    await identity().vaults.get("v1");
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[1]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[2]?.headers.authorization).toBeUndefined();
    expect(calls[3]?.headers.authorization).toBe(`Bearer ${AUTH_KEY}`);
  });
});

describe("the wrong key fails at once", () => {
  it("the owner part refuses an agent session's token", () => {
    expect(() => new OneCLI({ key: TOKEN })).toThrow(/OneCLI\.agentSession\(\)/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the owner part refuses a machine's auth key, and names the identity part", () => {
    expect(() => new OneCLI({ key: AUTH_KEY })).toThrow(
      "This is a machine's auth key. Use OneCLI.identity() for the identity part. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
    vi.stubEnv("ONECLI_API_KEY", AUTH_KEY);
    expect(() => new OneCLI()).toThrow(/OneCLI\.identity\(\)/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([KEY, "some-other-word", `oc_${"0123456789abcdef".repeat(4)}`])("the identity part refuses %s", (authKey) => {
    expect(() => OneCLI.identity({ authKey })).toThrow(
      "OneCLI.identity() needs a machine's auth key (oc_auth_...) or a device key (oc_device_...). For a managing key use new OneCLI({ key }).",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the identity part refuses an agent session's token, and names the session's own part", () => {
    expect(() => OneCLI.identity({ authKey: TOKEN })).toThrow(
      "This is an agent session's token. Use OneCLI.agentSession() for the session's own part. OneCLI.identity({ authKey }) needs a machine's auth key (oc_auth_...) or a device key (oc_device_...).",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "   "])("the identity part needs an auth key: %j is none", (authKey) => {
    expect(() => OneCLI.identity({ authKey })).toThrow(
      "No auth key: pass one to OneCLI.identity({ authKey }) or set ONECLI_AUTH_KEY.",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  // A caller with no type checker: a secret file read as bytes, a number.
  it.each([
    ["key", (value: never) => new OneCLI({ key: value })],
    ["authKey", (value: never) => OneCLI.identity({ authKey: value })],
    ["token", (value: never) => OneCLI.agentSession({ token: value })],
  ])("%s that is not text is refused with the package's own error", (name, make) => {
    const wrong: Array<[unknown, string]> = [[Buffer.from(AUTH_KEY), "object"], [7, "number"], [true, "boolean"]];
    for (const [value, kind] of wrong) {
      let error: unknown;
      try {
        make(value as never);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(OneCLIError);
      expect(error).toMatchObject({ message: `${name} must be a string, not ${kind}.` });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a device key works on the identity part and on the owner part", async () => {
    const deviceKey = ["oc", "device", "abcdefghijkl", "devicesecret0123456789"].join("_");
    answer(json(200, {}), json(200, {}));
    await OneCLI.identity({ authKey: deviceKey, url: URL_ }).me();
    await new OneCLI({ key: deviceKey, url: URL_ }).vaults.get("v1");
    expect(vi.mocked(fetch).mock.calls.map((c) => new Headers(c[1]?.headers).get("authorization"))).toEqual([
      `Bearer ${deviceKey}`,
      `Bearer ${deviceKey}`,
    ]);
  });

  it("the session's own part refuses a machine's auth key", () => {
    expect(() => OneCLI.agentSession({ token: AUTH_KEY })).toThrow(/an agent session's token \(oc_agent_\.\.\.\)/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the identity part reads its auth key and its address from the environment", async () => {
    vi.stubEnv("ONECLI_AUTH_KEY", AUTH_KEY);
    vi.stubEnv("ONECLI_API_HOST", "https://host.test");
    answer(json(200, {}), json(200, {}), json(200, {}));
    expect(OneCLI.identity()).toBeInstanceOf(OneCLIIdentity);
    // ONECLI_API_HOST is what the CLI on the same machine reads.
    await OneCLI.identity().me();
    // ONECLI_URL wins over it, and the option over both.
    vi.stubEnv("ONECLI_URL", URL_);
    await OneCLI.identity().me();
    await OneCLI.identity({ url: "https://option.test" }).me();
    expect(calls.map((c) => c.url)).toEqual([
      "https://host.test/v2/identity",
      `${URL_}/v2/identity`,
      "https://option.test/v2/identity",
    ]);
    for (const c of calls) expect(c.headers.authorization).toBe(`Bearer ${AUTH_KEY}`);
  });

  it("the owner part never reads ONECLI_AUTH_KEY, and the identity part never reads ONECLI_API_KEY", async () => {
    vi.stubEnv("ONECLI_AUTH_KEY", AUTH_KEY);
    await expect(new OneCLI({ url: URL_ }).vaults.list()).rejects.toThrow(/^No key/);
    vi.stubEnv("ONECLI_AUTH_KEY", "");
    vi.stubEnv("ONECLI_API_KEY", KEY);
    expect(() => OneCLI.identity()).toThrow(/^No auth key/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([KEY, "some-other-word"])("the session's own part refuses %s", (token) => {
    expect(() => OneCLI.agentSession({ token })).toThrow(/new OneCLI\(\{ key \}\)/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the session's own part needs a token", () => {
    expect(() => OneCLI.agentSession()).toThrow(/ONECLI_AGENT_TOKEN/);
  });

  it("reads keys from the environment", async () => {
    vi.stubEnv("ONECLI_AGENT_TOKEN", TOKEN);
    vi.stubEnv("ONECLI_URL", URL_);
    answer(json(200, self));
    expect(OneCLI.agentSession()).toBeInstanceOf(OneCLIAgentSession);
    await OneCLI.agentSession().status();
    expect(calls[0]?.url).toBe(`${URL_}/v2/agent-sessions/me`);
  });

  it("refuses a url with a user and password, or not http", () => {
    expect(() => new OneCLI({ key: KEY, url: "https://u:p@api.test" })).toThrow(OneCLIError);
    expect(() => new OneCLI({ key: KEY, url: "file:///etc" })).toThrow(OneCLIError);
    expect(() => new OneCLI({ key: KEY, url: "https://api.test/?x=1" })).toThrow(/query/);
    expect(() => new OneCLI({ key: KEY, url: "https://api.test/#f" })).toThrow(/query/);
  });

  it.each([0, -1, Number.NaN, 1.5])("refuses a timeout of %s before any call", (timeout) => {
    expect(() => new OneCLI({ key: KEY, url: URL_, timeout })).toThrow(/timeout/);
    expect(() => OneCLI.agentSession({ token: TOKEN, url: URL_, timeout })).toThrow(/timeout/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("owner part on /v2", () => {
  it("vaults", async () => {
    answer(json(200, { data: [vault], nextCursor: null }), json(201, vault), json(200, vault), json(204, null));
    const oc = owner();
    expect((await oc.vaults.list({ q: "pr", limit: 5 })).data).toEqual([vault]);
    await oc.vaults.create({ name: "Prod" }, { idempotencyKey: "k1" });
    await oc.vaults.rename("v1", { name: "Prod2" });
    expect(await oc.vaults.delete("v/1")).toBeUndefined();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/vaults?q=pr&limit=5`,
      `POST ${URL_}/v2/vaults`,
      `PATCH ${URL_}/v2/vaults/v1`,
      `DELETE ${URL_}/v2/vaults/v%2F1`,
    ]);
    expect(calls[1]?.headers["idempotency-key"]).toBe("k1");
    expect(calls[1]?.body).toEqual({ name: "Prod" });
  });

  it("walks every page and stops on a repeated cursor", async () => {
    answer(json(200, { data: [vault], nextCursor: "c2" }), json(200, { data: [{ ...vault, id: "v2" }], nextCursor: null }));
    const ids: string[] = [];
    for await (const v of owner().vaults.iterate()) ids.push(v.id);
    expect(ids).toEqual(["v1", "v2"]);
    expect(calls[1]?.url).toBe(`${URL_}/v2/vaults?cursor=c2`);

    answer(json(200, { data: [], nextCursor: "c" }), json(200, { data: [], nextCursor: "c" }));
    await expect(async () => {
      for await (const _ of owner().vaults.iterate()) void _;
    }).rejects.toThrow(/cursor twice/);
  });

  it("a vault's sources", async () => {
    const source = { id: "src1", provider: "bitwarden", name: null, status: "paired", lastConnectedAt: null, createdAt: "t", sessionsCanList: false, capabilities: { browse: false, search: true }, usedBy: 2 };
    answer(json(200, { data: [source], nextCursor: "c2" }), json(200, { data: [source], nextCursor: "c2" }), json(200, { data: [], nextCursor: null }));
    const oc = owner();
    expect((await oc.vaults.sources("v1", { limit: 1 })).data).toEqual([source]);
    const ids: string[] = [];
    for await (const s of oc.vaults.iterateSources("v1")) ids.push(s.id);
    expect(ids).toEqual(["src1"]);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/vaults/v1/sources?limit=1`,
      `GET ${URL_}/v2/vaults/v1/sources`,
      `GET ${URL_}/v2/vaults/v1/sources?cursor=c2`,
    ]);
  });

  it("connects, reads, browses, checks and disconnects a source, and never sends a retry of the connect", async () => {
    const source = { id: "src1", provider: "onepassword", name: "Eng", status: "paired", lastConnectedAt: null, createdAt: "t", sessionsCanList: false, capabilities: { browse: true, search: false }, usedBy: 0 };
    const field = { id: "f1", kind: "field", name: "credential", detail: "concealed", ref: "op://v/i/f1" };
    answer(
      json(201, source),
      json(200, { ...source, live: { connected: true, problem: null } }),
      json(200, { data: [field], nextCursor: "c2" }),
      json(200, { data: [], nextCursor: null }),
      json(200, { found: true }),
      json(204, null),
    );
    const oc = owner();
    const token = "made-up-service-account-token";
    expect(await oc.vaults.connectSource("v1", { provider: "onepassword", serviceAccountToken: token })).toEqual(source);
    expect((await oc.sources.get("src1")).live).toEqual({ connected: true, problem: null });
    const refs: (string | null)[] = [];
    for await (const e of oc.sources.iterateEntries("src1", { parent: "v/i", search: "cred" })) refs.push(e.ref);
    expect(refs).toEqual(["op://v/i/f1"]);
    expect(await oc.sources.check("src1", "op://v/i/f1")).toEqual({ found: true });
    await oc.sources.disconnect("src1");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${URL_}/v2/vaults/v1/sources`,
      `GET ${URL_}/v2/sources/src1`,
      `GET ${URL_}/v2/sources/src1/entries?parent=v%2Fi&search=cred`,
      `GET ${URL_}/v2/sources/src1/entries?parent=v%2Fi&search=cred&cursor=c2`,
      `POST ${URL_}/v2/sources/src1/checks`,
      `DELETE ${URL_}/v2/sources/src1`,
    ]);
    expect(calls[0]?.body).toEqual({ provider: "onepassword", serviceAccountToken: token });
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(calls[4]?.body).toEqual({ ref: "op://v/i/f1" });

    // Tried once: a connect is never sent twice.
    expect(calls).toHaveLength(6);
  });

  it.each([
    ["onepassword", "serviceAccountToken", `ops_${"eyJzaWduSW5BZGRyZXNzIjoibXkuMXBhc3N3b3JkLmNvbSJ9".repeat(3)}`],
    ["bitwarden", "pairingCode", `${"0123456789abcdef".repeat(4)}_${"fedcba9876543210".repeat(4)}`],
  ] as const)("a %s %s the server echoes never reaches an error", async (provider, field, secret) => {
    const echo = `refused ${secret} here`;
    answer(json(422, { error: { code: "validation_error", message: echo, details: [{ field, issue: "connection_rejected", message: echo }] }, requestId: "r1" }));
    const input = provider === "onepassword" ? { provider, serviceAccountToken: secret } : { provider, pairingCode: secret };
    const refused = await owner().vaults.connectSource("v1", input).catch((e: unknown) => e);
    if (!(refused instanceof OneCLIApiError)) throw new Error("expected a OneCLIApiError");
    expect(refused.details[0]?.issue).toBe("connection_rejected");
    expect(refused.details[0]?.message).toBe("refused [redacted] here");
    for (const text of [refused.message, refused.reason, String(refused), JSON.stringify(refused), inspect(refused, { depth: 10 }), refused.stack ?? ""]) {
      expect(text).not.toContain(secret);
    }
  });

  it("sends a connect or a check again only on a 429, never after a 503 that may have run", async () => {
    const token = "made-up-pairing-code";
    const busy = { error: { code: "unavailable", message: "Unavailable.", details: [] }, requestId: "r1" };
    answer(json(503, busy), json(503, busy), json(429, busy), json(200, { found: true }));
    const oc = new OneCLI({ key: KEY, url: URL_, maxRetries: 3 });
    const connect = await oc.vaults.connectSource("v1", { provider: "bitwarden", pairingCode: token }).catch((e: unknown) => e);
    expect(connect).toBeInstanceOf(OneCLIApiError);
    await expect(oc.sources.check("src1", "bw://id/password")).rejects.toBeInstanceOf(OneCLIApiError);
    expect(await oc.sources.check("src1", "bw://id/password")).toEqual({ found: true });
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => c.headers["idempotency-key"] === undefined)).toBe(true);
    expect(inspect(connect, { depth: 10 })).not.toContain(token);
  });

  it("a key that reads its value from a source", async () => {
    answer(json(201, {}), json(200, {}), json(200, {}), json(200, { data: [], nextCursor: null }));
    const oc = owner();
    const source = { provider: "onepassword" as const, ref: "op://v/i/f", label: ["v", "i", "f"] };
    await oc.services.create("v1", { kind: "api_key", name: "k", source, hostPattern: "api.example.com", injectionConfig: { headerName: "authorization", valueFormat: "Bearer {value}" } });
    await oc.services.setValue("i1", { source }, { ifMatch: 2 });
    await oc.services.setValue("i1", { value: "made-up-value" }, { ifMatch: 3 });
    await oc.services.list("v1", { source: "bitwarden" });
    expect(calls[0]?.body).toMatchObject({ source });
    expect(calls[0]?.body).not.toHaveProperty("value");
    expect(calls[1]?.body).toEqual({ source });
    expect(calls[2]?.body).toEqual({ value: "made-up-value" });
    expect(calls[3]?.url).toBe(`${URL_}/v2/vaults/v1/services?source=bitwarden`);
  });

  it("services", async () => {
    answer(json(200, { data: [], nextCursor: null }), json(201, {}), json(200, {}), json(200, {}), json(200, {}), json(204, null), json(204, null), json(200, {}), json(200, { data: [] }), json(200, {}), json(200, { service: "allow", tools: [] }), json(200, { service: "ask", tools: [] }));
    const oc = owner();
    await oc.services.list("v1", { deleted: true });
    await oc.services.create("v1", { kind: "api_key", name: "k", value: "s3cret", hostPattern: "api.example.com", injectionConfig: { headerName: "authorization", valueFormat: "Bearer {value}" } });
    await oc.services.get("i1");
    await oc.services.update("i1", { name: "n" }, { ifMatch: 3 });
    await oc.services.setValue("i1", "new", { ifMatch: 4 });
    await oc.services.delete("i1");
    await oc.services.delete("i1", { destroy: true });
    await oc.services.restore("i1");
    await oc.services.versions("i1");
    await oc.services.restoreVersion("i1", 2);
    await oc.services.getPermissions("i1");
    await oc.services.setPermissions("i1", { service: "ask" });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/vaults/v1/services?deleted=true`,
      `POST ${URL_}/v2/vaults/v1/services`,
      `GET ${URL_}/v2/services/i1`,
      `PATCH ${URL_}/v2/services/i1`,
      `PUT ${URL_}/v2/services/i1/value`,
      `DELETE ${URL_}/v2/services/i1`,
      `DELETE ${URL_}/v2/services/i1?destroy=true`,
      `POST ${URL_}/v2/services/i1/restore`,
      `GET ${URL_}/v2/services/i1/versions`,
      `POST ${URL_}/v2/services/i1/versions/2/restore`,
      `GET ${URL_}/v2/services/i1/permissions`,
      `PUT ${URL_}/v2/services/i1/permissions`,
    ]);
    expect(calls[11]?.body).toEqual({ service: "ask" });
    calls.splice(2, 1);
    expect(calls[2]?.headers["if-match"]).toBe('"3"');
    expect(calls[3]?.headers["if-match"]).toBe('"4"');
    expect(calls[3]?.body).toEqual({ value: "new" });
  });

  it("approvals", async () => {
    answer(json(200, { data: [], nextCursor: null, truncated: false }), json(200, { id: "p1", vaultId: "v1", status: "approved" }));
    expect(await owner().approvals.list({ vault: "v1" })).toEqual({ data: [], truncated: false });
    await owner().approvals.decide("p1", { vault: "v1", decision: "approve" });
    expect(calls[1]?.method).toBe("PATCH");
    expect(calls[1]?.body).toEqual({ vault: "v1", decision: "approve" });
  });

  it("approves a whole command with the decision approve_command", async () => {
    answer(json(200, { id: "p1", vaultId: "v1", status: "approved" }));
    const decided = await owner().approvals.decide("p1", { vault: "v1", decision: "approve_command" });
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.body).toEqual({ vault: "v1", decision: "approve_command" });
    expect(decided.status).toBe("approved");
  });

  it("refuses an empty id before any call", () => {
    expect(() => owner().vaults.get("")).toThrow(/id is required/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([".", ".."])("refuses the id %s, which a URL parser would collapse", (id) => {
    expect(() => owner().vaults.delete(id)).toThrow(OneCLIError);
    expect(() => owner().services.delete(id)).toThrow(OneCLIError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  it("carry the /v2 error shape", async () => {
    answer(json(404, { error: { code: "not_found", message: "No such vault.", details: [], requestId: "r1" } }));
    const err = await owner().vaults.get("v9").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OneCLIApiError);
    expect(err).toBeInstanceOf(OneCLIRequestError);
    const e = err as OneCLIApiError;
    expect([e.statusCode, e.code, e.reason, e.requestId]).toEqual([404, "not_found", "No such vault.", "r1"]);
  });

  it("read Retry-After", async () => {
    answer(json(429, { error: { code: "rate_limited", message: "slow", details: [], requestId: null } }, { "retry-after": "7" }));
    // One try: with retries on, the SDK would wait the 7 seconds and ask again.
    const once = OneCLI.agentSession({ token: TOKEN, url: URL_, maxRetries: 0 });
    const e = (await once.services().catch((x: unknown) => x)) as OneCLIApiError;
    expect(e.retryAfter).toBe(7);
  });

  it("wrap a network failure without the url's secrets", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError(`fetch failed for ${TOKEN}`));
    const e = (await session().status().catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(OneCLIError);
    expect(e.message).toBe("Could not reach api.test.");
  });
});

describe("no key, token or proxy URL with a token leaks", () => {
  const secrets = [KEY, TOKEN, AUTH_KEY, "oc_agent_fromserver", "s3cretpass"];
  const leaks = (text: string) => secrets.filter((s) => text.includes(s));

  it("from a client's toString, toJSON or inspect", () => {
    expect(JSON.stringify(identity())).toBe(JSON.stringify({ part: "identity", url: URL_ }));
    for (const c of [owner(), session(), identity()]) {
      expect(leaks(JSON.stringify(c))).toEqual([]);
      expect(leaks(String(c))).toEqual([]);
      expect(leaks(inspect(c, { depth: 10, showHidden: true }))).toEqual([]);
    }
  });

  it("from an error that echoes a token or a proxy URL", async () => {
    const msg = `bad ${TOKEN} and ${AUTH_KEY} via http://x:oc_agent_fromserver@gw:10255 and https://u:s3cretpass@h`;
    const bad = (): Response => json(400, { error: { code: "bad_request", message: msg, details: [], requestId: null } });
    answer(bad(), bad(), bad());
    const errs = [
      await session().status().catch((x: unknown) => x),
      await owner().skill().catch((x: unknown) => x),
      await identity().me().catch((x: unknown) => x),
    ] as Error[];
    for (const e of errs) {
      expect(leaks(e.message)).toEqual([]);
      expect(leaks(String(e))).toEqual([]);
      expect(leaks(JSON.stringify(e))).toEqual([]);
      expect(leaks(inspect(e, { depth: 10 }))).toEqual([]);
      expect(leaks(e.stack ?? "")).toEqual([]);
    }
  });

  it("from the wrong-key error", () => {
    const wrong = [
      () => new OneCLI({ key: TOKEN }),
      () => new OneCLI({ key: AUTH_KEY }),
      () => OneCLI.identity({ authKey: KEY }),
      () => OneCLI.identity({ authKey: TOKEN }),
      () => OneCLI.identity({ authKey: `${AUTH_KEY}-tail` }),
    ];
    for (const make of wrong) {
      let error: unknown;
      try {
        make();
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(OneCLIError);
      expect(leaks(`${String(error)} ${inspect(error)}`)).toEqual([]);
    }
  });
});

describe("keys, org rules, MCP apps, activity and usage", () => {
  it("call their routes", async () => {
    const rule = { id: "r1", name: "Block" };
    const app = { id: "claude", name: "Claude", allowed: true };
    const stopped = { ...app, allowed: false, endedSessionCount: 2 };
    answer(
      json(200, { data: [], nextCursor: null }),
      json(200, { id: "k1" }),
      json(204, null),
      json(204, null),
      json(204, null),
      json(200, { data: [rule], nextCursor: null }),
      json(201, rule),
      json(200, rule),
      json(204, null),
      json(200, { data: [app], nextCursor: null }),
      json(200, stopped),
      json(200, { data: [], nextCursor: null }),
      json(200, { days: 4 }),
    );
    const oc = owner();
    await oc.keys.list({ limit: 2 });
    await oc.keys.get("k1");
    await oc.keys.revoke("k1");
    await oc.keys.revoke("k1", { revokeAuthKeys: true });
    await oc.keys.revoke("k1", { revokeAuthKeys: false });
    expect(await oc.orgRules.list()).toEqual([rule]);
    await oc.orgRules.create({ name: "Block", action: "block", targets: [{ kind: "network", hostPattern: "x.test" }] }, { idempotencyKey: "i" });
    await oc.orgRules.update("r1", { enabled: false });
    await oc.orgRules.delete("r1");
    expect(await oc.orgMcpApps.list()).toEqual([app]);
    expect(await oc.orgMcpApps.set("claude", { allowed: false })).toEqual(stopped);
    await oc.activity.list({ session: "s1", result: "blocked", from: new Date("2026-01-01T00:00:00Z") });
    await oc.activity.usage({ days: 14, vault: "v1", session: "s1" });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/keys?limit=2`,
      `GET ${URL_}/v2/keys/k1`,
      `DELETE ${URL_}/v2/keys/k1`,
      // The auth keys the key made keep working unless the caller says otherwise.
      `DELETE ${URL_}/v2/keys/k1?revokeAuthKeys=true`,
      `DELETE ${URL_}/v2/keys/k1`,
      `GET ${URL_}/v2/org/rules`,
      `POST ${URL_}/v2/org/rules`,
      `PATCH ${URL_}/v2/org/rules/r1`,
      `DELETE ${URL_}/v2/org/rules/r1`,
      `GET ${URL_}/v2/org/mcp-apps`,
      `PATCH ${URL_}/v2/org/mcp-apps/claude`,
      `GET ${URL_}/v2/activity?session=s1&result=blocked&from=2026-01-01T00%3A00%3A00.000Z`,
      `GET ${URL_}/v2/usage?days=14&vault=v1&session=s1`,
    ]);
    expect(calls[6]?.headers["idempotency-key"]).toBe("i");
    expect(calls[10]?.body).toEqual({ allowed: false });
  });
});

describe("a client with no key", () => {
  it("refuses a call that needs one before anything is sent, and still makes the public calls", async () => {
    answer(json(200, { status: "ok", version: "x", timestamp: "t" }));
    const oc = new OneCLI({ url: URL_ });
    const error = await oc.vaults.list().catch((x: unknown) => x);
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toHaveProperty("message", "No key: pass one to new OneCLI({ key }) or set ONECLI_API_KEY.");
    expect(calls).toHaveLength(0);
    await oc.health();
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["spaces", "   "],
    ["a tab and a newline", "\t\n"],
  ])("refuses a key of %s like no key: sent, it would be a bare Bearer", async (_name, key) => {
    const error = await new OneCLI({ key, url: URL_ }).vaults.list().catch((x: unknown) => x);
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toHaveProperty("message", "No key: pass one to new OneCLI({ key }) or set ONECLI_API_KEY.");
    expect(calls).toHaveLength(0);
  });

  it("refuses a session token of spaces like no token", () => {
    expect(() => OneCLI.agentSession({ token: "   " })).toThrow(/^No agent session token/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the errors", () => {
  it("are all a OneCLIError, so one check catches every failure of the package", async () => {
    answer(json(404, { error: { code: "not_found", message: "No such vault.", details: [], requestId: null } }), new Response("<html>", { status: 200 }));
    const api = await owner().vaults.get("v1").catch((x: unknown) => x);
    const unreadable = await owner().vaults.get("v1").catch((x: unknown) => x);
    expect(api).toBeInstanceOf(OneCLIApiError);
    expect(unreadable).toBeInstanceOf(OneCLIRequestError);
    for (const error of [api, unreadable]) expect(error).toBeInstanceOf(OneCLIError);
    expect(api).toHaveProperty("name", "OneCLIApiError");
  });
});

describe("what the package exports", () => {
  it("is this list of values and no other", async () => {
    // A new export is a promise to every caller: add it here, to the README and to a test.
    expect(Object.keys(await import("../src/index.js")).sort()).toEqual([
      "AgentSession",
      "CLIENT_HEADER",
      "CreatedAuthKey",
      "OneCLI",
      "OneCLIAgentSession",
      "OneCLIApiError",
      "OneCLIError",
      "OneCLIIdentity",
      "OneCLIRequestError",
      "SDK_VERSION",
      "SERVICES_HEADER",
      "SERVICE_ID_HEADER",
      "SandboxSession",
      "SignupKey",
      "StartedSignup",
      "TOKEN_PREFIXES",
      "parseGatewayError",
    ]);
  });
});

describe("the skill", () => {
  it("is read as text with no key", async () => {
    answer(new Response("# Skill", { status: 200, headers: { "content-type": "text/markdown; charset=utf-8" } }));
    expect(await owner().skill()).toBe("# Skill");
    expect(`${calls[0]?.method} ${calls[0]?.url}`).toBe(`GET ${URL_}/v2/skill`);
    expect(calls[0]?.headers.authorization).toBeUndefined();
  });
});
