import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_HEADER,
  OneCLI,
  OneCLIAgent,
  OneCLIApiError,
  OneCLIError,
  OneCLIRequestError,
  SDK_VERSION,
} from "../src/index.js";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

const KEY = "oc_key_ownersecret0123456789";
const CRED = "oc_agent_agentsecret0123456789";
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
  for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_CREDENTIAL", "ONECLI_API_HOST", "ONECLI_PROJECT_ID"]) {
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
const agent = () => OneCLI.agent({ credential: CRED, url: URL_ });

const vault = {
  id: "v1", name: "Prod", slug: null, private: false, agentCount: 0, itemCount: 0,
  lastUsedAt: null, createdAt: "2026-11-28T00:00:00Z",
};
const self = {
  id: "a1", name: "bot", runtime: "linux", expiresAt: null,
  vault: { id: "v1", name: "Prod" },
  gateway: { address: "gw.example:443", scheme: "https" },
};

describe("the client header", () => {
  it("names this package and its version on every call, /v1 too", async () => {
    answer(json(200, { data: [], nextCursor: null }), json(200, "skill"), json(200, self), json(200, { status: "ok", version: "x", timestamp: "t" }));
    await owner().vaults.list();
    await owner().v1.getGatewaySkill();
    await agent().status();
    await owner().health();
    expect(SDK_VERSION).toBe(pkg.version);
    for (const c of calls) expect(c.headers[CLIENT_HEADER.toLowerCase()]).toBe(`node-sdk/${pkg.version}`);
  });

  it("sends the bearer of the part, and none on public calls", async () => {
    answer(json(200, vault), json(200, self), json(200, { status: "ok", version: "x", timestamp: "t" }));
    await owner().vaults.get("v1");
    await agent().status();
    await owner().health();
    expect(calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[1].headers.authorization).toBe(`Bearer ${CRED}`);
    expect(calls[2].headers.authorization).toBeUndefined();
  });
});

describe("the wrong key fails at once", () => {
  it.each([
    ["an agent credential", CRED, /OneCLI\.agent\(\)/],
    ["a connect token", "oc_connect_abc", /connect token/],
    ["an old agent token", "aoc_abc", /old agent token\. OneCLI 3\.0 no longer accepts it/],
  ])("the owner part refuses %s", (_, key, msg) => {
    expect(() => new OneCLI({ key })).toThrow(msg);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([KEY, "oc_old_project_key", "oc_connect_abc"])("the agent part refuses %s", (credential) => {
    expect(() => OneCLI.agent({ credential })).toThrow(/new OneCLI\(\{ key \}\)/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the agent part needs a credential", () => {
    expect(() => OneCLI.agent()).toThrow(/ONECLI_AGENT_CREDENTIAL/);
  });

  it("reads keys from the environment", async () => {
    vi.stubEnv("ONECLI_AGENT_CREDENTIAL", CRED);
    vi.stubEnv("ONECLI_URL", URL_);
    answer(json(200, self));
    expect(OneCLI.agent()).toBeInstanceOf(OneCLIAgent);
    await OneCLI.agent().status();
    expect(calls[0].url).toBe(`${URL_}/v2/agents/me`);
  });

  it("refuses a url with a user and password, or not http", () => {
    expect(() => new OneCLI({ key: KEY, url: "https://u:p@api.test" })).toThrow(OneCLIError);
    expect(() => new OneCLI({ key: KEY, url: "file:///etc" })).toThrow(OneCLIError);
    expect(() => new OneCLI({ key: KEY, url: "https://api.test/?x=1" })).toThrow(/query/);
    expect(() => new OneCLI({ key: KEY, url: "https://api.test/#f" })).toThrow(/query/);
  });

  it.each([0, -1, Number.NaN, 1.5])("refuses a timeout of %s before any call", (timeout) => {
    expect(() => new OneCLI({ key: KEY, url: URL_, timeout })).toThrow(/timeout/);
    expect(() => OneCLI.agent({ credential: CRED, url: URL_, timeout })).toThrow(/timeout/);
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
    expect(calls[1].headers["idempotency-key"]).toBe("k1");
    expect(calls[1].body).toEqual({ name: "Prod" });
  });

  it("walks every page and stops on a repeated cursor", async () => {
    answer(json(200, { data: [vault], nextCursor: "c2" }), json(200, { data: [{ ...vault, id: "v2" }], nextCursor: null }));
    const ids: string[] = [];
    for await (const v of owner().vaults.iterate()) ids.push(v.id);
    expect(ids).toEqual(["v1", "v2"]);
    expect(calls[1].url).toBe(`${URL_}/v2/vaults?cursor=c2`);

    answer(json(200, { data: [], nextCursor: "c" }), json(200, { data: [], nextCursor: "c" }));
    await expect(async () => {
      for await (const _ of owner().vaults.iterate()) void _;
    }).rejects.toThrow(/cursor twice/);
  });

  it("connect token", async () => {
    answer(json(201, { enabled: true, createdAt: "t", lastUsedAt: null, connectToken: "oc_connect_x" }), json(204, null));
    const t = await owner().vaults.connectToken.create("v1");
    expect(t.connectToken).toBe("oc_connect_x");
    await owner().vaults.connectToken.disable("v1");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${URL_}/v2/vaults/v1/connect-token`,
      `DELETE ${URL_}/v2/vaults/v1/connect-token`,
    ]);
    expect(calls[0].headers["idempotency-key"]).toBeUndefined();
  });

  it("one-use connect tokens", async () => {
    const row = { id: "t1", vaultId: "v1", name: "box", provider: null, createdAt: "t", expiresAt: "t2" };
    const token = ["oc", "connect", "oneuse"].join("_");
    answer(
      json(200, { data: [row], nextCursor: "c2" }),
      json(200, { data: [row], nextCursor: "c2" }),
      json(200, { data: [{ ...row, id: "t2" }], nextCursor: null }),
      json(201, { ...row, connectToken: token }),
      json(201, { ...row, connectToken: token }),
      json(204, null),
    );
    const oc = owner();
    expect((await oc.vaults.connectTokens.list("v1", { limit: 1 })).data).toEqual([row]);
    const ids: string[] = [];
    for await (const t of oc.vaults.connectTokens.iterate("v1")) ids.push(t.id);
    expect(ids).toEqual(["t1", "t2"]);
    const made = await oc.vaults.connectTokens.create("v1", { name: "box", expiresInMinutes: 5 });
    expect(made.connectToken).toBe(token);
    await oc.vaults.connectTokens.create("v1");
    expect(await oc.vaults.connectTokens.revoke("v1", "t/1")).toBeUndefined();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/vaults/v1/connect-tokens?limit=1`,
      `GET ${URL_}/v2/vaults/v1/connect-tokens`,
      `GET ${URL_}/v2/vaults/v1/connect-tokens?cursor=c2`,
      `POST ${URL_}/v2/vaults/v1/connect-tokens`,
      `POST ${URL_}/v2/vaults/v1/connect-tokens`,
      `DELETE ${URL_}/v2/vaults/v1/connect-tokens/t%2F1`,
    ]);
    expect(calls[3].body).toEqual({ name: "box", expiresInMinutes: 5 });
    expect(calls[4].body).toEqual({});
    for (const c of calls) expect(c.headers["idempotency-key"]).toBeUndefined();
  });

  it("one-use connect tokens refuse an empty id before any call", () => {
    expect(() => owner().vaults.connectTokens.create("")).toThrow(/id is required/);
    expect(() => owner().vaults.connectTokens.revoke("v1", "")).toThrow(/id is required/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("items", async () => {
    answer(json(200, { data: [], nextCursor: null }), json(201, {}), json(200, {}), json(200, {}), json(204, null), json(204, null), json(200, { item: "allow", tools: [] }));
    const oc = owner();
    await oc.items.list("v1", { deleted: true });
    await oc.items.create("v1", { kind: "api_key", name: "k", value: "s3cret", hostPattern: "api.example.com" });
    await oc.items.update("i1", { name: "n" }, { ifMatch: 3 });
    await oc.items.setValue("i1", "new", { ifMatch: 4 });
    await oc.items.delete("i1");
    await oc.items.delete("i1", { destroy: true });
    await oc.items.setPermissions("i1", { item: "ask" });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/vaults/v1/items?deleted=true`,
      `POST ${URL_}/v2/vaults/v1/items`,
      `PATCH ${URL_}/v2/items/i1`,
      `PUT ${URL_}/v2/items/i1/value`,
      `DELETE ${URL_}/v2/items/i1`,
      `DELETE ${URL_}/v2/items/i1?destroy=true`,
      `PUT ${URL_}/v2/items/i1/permissions`,
    ]);
    expect(calls[2].headers["if-match"]).toBe('"3"');
    expect(calls[3].headers["if-match"]).toBe('"4"');
    expect(calls[3].body).toEqual({ value: "new" });
  });

  it("agents.create sends the vault and an ISO expiry, and returns the server's gateway as is", async () => {
    const created = {
      id: "a1", name: "bot", vaultId: "v1", runtime: "docker", createdAt: "t",
      expiresAt: "2026-12-01T00:00:00.000Z",
      gateway: { address: "gw.example:10255", scheme: "http" },
      credential: "oc_agent_new",
    };
    answer(json(201, created));
    const res = await owner().agents.create({
      vaultId: "v1", runtime: "docker", expiresAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(calls[0].body).toEqual({ vaultId: "v1", runtime: "docker", expiresAt: "2026-12-01T00:00:00.000Z" });
    expect(calls[0].headers["idempotency-key"]).toBeUndefined();
    expect(res.gateway).toEqual({ address: "gw.example:10255", scheme: "http" });
    expect(res.credential).toBe("oc_agent_new");
  });

  it("agents list, get, rename, disconnect", async () => {
    answer(json(200, { data: [], nextCursor: null }), json(200, {}), json(200, {}), json(204, null));
    const oc = owner();
    await oc.agents.list({ vault: "v1" });
    await oc.agents.get("a1");
    await oc.agents.rename("a1", { name: "x" });
    await oc.agents.disconnect("a1");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/agents?vault=v1`,
      `GET ${URL_}/v2/agents/a1`,
      `PATCH ${URL_}/v2/agents/a1`,
      `DELETE ${URL_}/v2/agents/a1`,
    ]);
  });

  it("approvals", async () => {
    answer(json(200, { data: [], nextCursor: null, truncated: false }), json(200, { id: "p1", vaultId: "v1", status: "approved" }));
    expect(await owner().approvals.list({ vault: "v1" })).toEqual({ data: [], truncated: false });
    await owner().approvals.decide("p1", { vault: "v1", decision: "approve" });
    expect(calls[1].method).toBe("PATCH");
    expect(calls[1].body).toEqual({ vault: "v1", decision: "approve" });
  });

  it("refuses an empty id before any call", () => {
    expect(() => owner().vaults.get("")).toThrow(/id is required/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([".", ".."])("refuses the id %s, which a URL parser would collapse", (id) => {
    expect(() => owner().vaults.delete(id)).toThrow(OneCLIError);
    expect(() => owner().items.delete(id)).toThrow(OneCLIError);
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
    const once = OneCLI.agent({ credential: CRED, url: URL_, maxRetries: 0 });
    const e = (await once.items().catch((x: unknown) => x)) as OneCLIApiError;
    expect(e.retryAfter).toBe(7);
  });

  it("wrap a network failure without the url's secrets", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError(`fetch failed for ${CRED}`));
    const e = (await agent().status().catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(OneCLIError);
    expect(e.message).toBe("Could not reach api.test.");
  });
});

describe("no key, credential or proxy URL with credentials leaks", () => {
  const secrets = [KEY, CRED, "oc_agent_fromserver", "s3cretpass"];
  const leaks = (text: string) => secrets.filter((s) => text.includes(s));

  it("from a client's toString, toJSON or inspect", () => {
    for (const c of [owner(), agent()]) {
      expect(leaks(JSON.stringify(c))).toEqual([]);
      expect(leaks(String(c))).toEqual([]);
      expect(leaks(inspect(c, { depth: 10, showHidden: true }))).toEqual([]);
    }
  });

  it("from an error that echoes a credential or a proxy URL", async () => {
    const msg = `bad ${CRED} via http://x:oc_agent_fromserver@gw:10255 and https://u:s3cretpass@h`;
    answer(json(400, { error: { code: "bad_request", message: msg, details: [], requestId: null } }), json(500, { error: msg }));
    const errs = [
      await agent().status().catch((x: unknown) => x),
      await owner().v1.getGatewaySkill().catch((x: unknown) => x),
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
    try {
      new OneCLI({ key: CRED });
    } catch (e) {
      expect(leaks(String(e))).toEqual([]);
    }
  });
});

describe("keys, org rules, activity and usage", () => {
  it("call their routes", async () => {
    const rule = { id: "r1", name: "Block" };
    answer(
      json(200, { data: [], nextCursor: null }),
      json(200, { id: "k1" }),
      json(204, null),
      json(200, { data: [rule], nextCursor: null }),
      json(201, rule),
      json(200, rule),
      json(204, null),
      json(200, { data: [], nextCursor: null }),
      json(200, { days: 4 }),
    );
    const oc = owner();
    await oc.keys.list({ limit: 2 });
    await oc.keys.get("k1");
    await oc.keys.revoke("k1");
    expect(await oc.orgRules.list()).toEqual([rule]);
    await oc.orgRules.create({ name: "Block", action: "block", targets: [{ kind: "network", hostPattern: "x.test" }] }, { idempotencyKey: "i" });
    await oc.orgRules.update("r1", { enabled: false });
    await oc.orgRules.delete("r1");
    await oc.activity.list({ result: "blocked", from: new Date("2026-01-01T00:00:00Z") });
    await oc.activity.usage({ days: 4, vault: "v1" });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${URL_}/v2/keys?limit=2`,
      `GET ${URL_}/v2/keys/k1`,
      `DELETE ${URL_}/v2/keys/k1`,
      `GET ${URL_}/v2/org/rules`,
      `POST ${URL_}/v2/org/rules`,
      `PATCH ${URL_}/v2/org/rules/r1`,
      `DELETE ${URL_}/v2/org/rules/r1`,
      `GET ${URL_}/v2/activity?result=blocked&from=2026-01-01T00%3A00%3A00.000Z`,
      `GET ${URL_}/v2/usage?days=4&vault=v1`,
    ]);
    expect(calls[4].headers["idempotency-key"]).toBe("i");
  });
});

describe("connecting an agent", () => {
  const created = { id: "a1", vaultId: "v1", credential: CRED };

  it("with a connect token sends it as the bearer and takes no vaultId", async () => {
    answer(json(201, created));
    const a = await OneCLI.connect("oc_connect_tok123456", { name: "box" }, { url: URL_ });
    expect(a).toEqual(created);
    expect(calls[0].url).toBe(`${URL_}/v2/agents`);
    expect(calls[0].headers.authorization).toBe("Bearer oc_connect_tok123456");
    expect(calls[0].body).toEqual({ name: "box" });
  });

  it("sends a held credential in its header and replace in the body", async () => {
    answer(json(200, { id: "a0", vaultId: "v1" }), json(201, created));
    await OneCLI.connect("oc_connect_tok123456", { heldCredential: CRED }, { url: URL_ });
    await owner().agents.create({ vaultId: "v2" }, { heldCredential: CRED, replace: true });
    expect(calls[0].headers["onecli-agent-credential"]).toBe(CRED);
    expect(calls[0].body).toEqual({});
    expect(calls[1].headers["onecli-agent-credential"]).toBe(CRED);
    // The owner's create gives a new agent one hour unless told otherwise.
    expect(calls[1].body).toEqual({ vaultId: "v2", replace: true, expiresAt: expect.any(String) });
  });

  it.each([KEY, CRED, "", "oc_connect_bad token"])("refuses %s as a connect token before any call", async (t) => {
    await expect(OneCLI.connect(t, {}, { url: URL_ })).rejects.toThrow(/connect token/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("agent part", () => {
  it("status and items read the agent's own routes", async () => {
    const item = { id: "i1", kind: "api_key", name: "k", service: null, hosts: ["api.example.com"], allows: ["read"], needsApproval: false, state: "working", example: null };
    answer(json(200, self), json(200, { data: [item], nextCursor: null }));
    const a = agent();
    expect((await a.status()).gateway).toEqual(self.gateway);
    const all = [];
    for await (const i of a.iterateItems()) all.push(i);
    expect(all).toEqual([item]);
    expect(calls[1].url).toBe(`${URL_}/v2/agents/me/items`);
  });

  it("check posts the call and maps a 503 to unknown", async () => {
    answer(
      json(200, { decision: "allowed", item: { id: "i1" }, rule: null, reason: "ok", code: null }),
      json(503, { decision: "unknown", reason: "policy not loaded" }),
    );
    expect((await agent().check("get", "https://api.example.com/x")).decision).toBe("allowed");
    expect(calls[0].body).toEqual({ method: "GET", url: "https://api.example.com/x" });
    expect(await agent().check("GET", "https://api.example.com/x")).toEqual({ decision: "unknown", reason: "OneCLI returned 503" });
  });

  it("check refuses a bad method or url before any call", async () => {
    await expect(agent().check("G T", "https://a")).rejects.toThrow(OneCLIError);
    await expect(agent().check("GET", "ftp://a")).rejects.toThrow(OneCLIError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("request gives an app's connect link for an app id, like the CLI and the gateway", async () => {
    answer(json(200, self), json(200, { origins: { external: "https://app.test/" } }));
    const r = await agent().request(" GitHub ");
    const path = "/w/v1/connections?connect=github&source=agent&agent_name=bot&agent_id=a1";
    expect(r).toEqual({
      service: "github", vaultId: "v1", path, url: `https://app.test${path}`,
      message: "Ask your person to add an item for github to the vault Prod. Do not ask for a key.",
    });
    expect(calls[1].headers.authorization).toBeUndefined();
  });

  it("request gives the vault's link for a host", async () => {
    answer(json(200, self), json(200, { origins: { external: "https://app.test/" } }));
    const r = await agent().request("api.example.com");
    expect(r.path).toBe("/w/v1");
    expect(r.url).toBe("https://app.test/w/v1");
  });

  it("request encodes the agent's name in the link", async () => {
    answer(json(200, { ...self, name: "my bot & co" }), json(200, { origins: { external: "https://app.test" } }));
    const r = await agent().request("google-calendar");
    expect(r.path).toBe("/w/v1/connections?connect=google-calendar&source=agent&agent_name=my+bot+%26+co&agent_id=a1");
    expect(new URLSearchParams(r.path.slice(r.path.indexOf("?") + 1)).get("agent_name")).toBe("my bot & co");
  });

  it("request leaves url null for an odd origin", async () => {
    answer(json(200, self), json(200, { origins: { external: "https://u:p@evil.test" } }));
    expect((await agent().request("github")).url).toBeNull();
    answer(json(200, self), json(200, { origins: { external: "javascript:alert(1)" } }));
    expect((await agent().request("github")).url).toBeNull();
  });

  it("request refuses a bad service", async () => {
    await expect(agent().request("../x")).rejects.toThrow(OneCLIError);
  });

  it("has no owner calls", () => {
    const a = agent() as unknown as Record<string, unknown>;
    for (const k of ["vaults", "items", "agents", "approvals", "v1"]) {
      if (k === "items") expect(typeof a[k]).toBe("function");
      else expect(a[k]).toBeUndefined();
    }
  });
});

describe("the kept /v1 call", () => {
  it("reads the gateway skill as text, sent once", async () => {
    answer(new Response("# Skill", { status: 200, headers: { "content-type": "text/markdown; charset=utf-8" } }));
    expect(await owner().v1.getGatewaySkill()).toBe("# Skill");
    expect(calls).toHaveLength(1);
    expect(`${calls[0].method} ${calls[0].url}`).toBe(`GET ${URL_}/v1/skill/gateway`);
    expect(calls[0].headers["x-project-id"]).toBeUndefined();
  });

  it("sends the project of the client, and the call's own over it", async () => {
    answer(json(200, "skill"), json(200, "skill"), json(200, "skill"));
    const oc = new OneCLI({ key: KEY, url: URL_, projectId: "p1" });
    await oc.v1.getGatewaySkill();
    await oc.v1.getGatewaySkill({ projectId: "p2" });
    vi.stubEnv("ONECLI_PROJECT_ID", "p0");
    await owner().v1.getGatewaySkill();
    expect(calls.map((c) => c.headers["x-project-id"])).toEqual(["p1", "p2", "p0"]);
  });

  it("a failed call carries the server's message, flat or nested, and is not tried again", async () => {
    answer(
      json(401, { error: "X-Workspace-Id (formerly X-Project-Id) header is required" }),
      json(503, { error: { message: "Try again soon." } }),
      new Response("<html>", { status: 502, statusText: "Bad Gateway" }),
    );
    const errs = [
      await owner().v1.getGatewaySkill().catch((x: unknown) => x),
      await owner().v1.getGatewaySkill().catch((x: unknown) => x),
      await owner().v1.getGatewaySkill().catch((x: unknown) => x),
    ];
    for (const e of errs) expect(e).toBeInstanceOf(OneCLIRequestError);
    const at = `[URL=${URL_}/v1/skill/gateway]`;
    expect(errs.map((e) => (e instanceof OneCLIRequestError ? e.message : ""))).toEqual([
      `${at} [StatusCode=401] X-Workspace-Id (formerly X-Project-Id) header is required`,
      `${at} [StatusCode=503] Try again soon.`,
      `${at} [StatusCode=502] OneCLI returned 502 Bad Gateway`,
    ]);
    expect(errs.map((e) => (e instanceof OneCLIRequestError ? e.statusCode : 0))).toEqual([401, 503, 502]);
    expect(calls).toHaveLength(3);
  });

  it("has no call whose route OneCLI 3.0 removed", () => {
    const v1 = owner().v1;
    for (const name of ["getContainerConfig", "applyContainerConfig", "listAgents", "ensureAgent"]) {
      expect(Reflect.has(v1, name)).toBe(false);
    }
    expect(typeof v1.getGatewaySkill).toBe("function");
  });

  it("the old apiKey option still works", async () => {
    answer(json(200, "skill"));
    await new OneCLI({ apiKey: KEY, url: URL_ }).v1.getGatewaySkill();
    expect(calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
  });
});
