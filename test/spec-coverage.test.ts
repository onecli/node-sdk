// Pins the SDK to the server's API description (openapi/v2.json).
//
// It calls every public method of both parts once against a fetch stub, then
// checks the recorded calls against the operations of the spec. A wrong path
// fails. So does a new operation that nobody looked at: add a method for it,
// or name it in NOT_COVERED with the reason.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OneCLI, OneCLIAgent } from "../src/index.js";
import { jsonAnswer, recordFetch, type RecordedCall } from "./helpers/record.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const KEY = ["oc", "key", "speccoverage0123456789"].join("_");
const CRED = ["oc", "agent", "speccoverage0123456789"].join("_");
const CONNECT = ["oc", "connect", "speccoverage0123456789"].join("_");

/**
 * One body that every SDK method can read: a page, an agent with its own
 * vault and gateway, the app's address.
 */
const BODY = {
  data: [],
  nextCursor: null,
  truncated: false,
  id: "a1",
  name: "box",
  vault: { id: "v1", name: "Prod" },
  gateway: { address: "gateway.test:443", scheme: "https" },
  origins: { external: "https://app.test" },
};

/** A started sign-up, and the agent its poll collects. */
const STARTED = {
  id: "s1",
  userCode: "BCDF-GHJK",
  verificationUrl: "https://app.test/connect",
  pollToken: ["oc", "poll", "speccoverage0123456789"].join("_"),
  expiresAt: "2099-01-01T00:00:00.000Z",
  interval: 5,
};
const COLLECTED = { ...BODY, vaultId: "v1", credential: CRED };

/** Start a sign-up and poll it once, with the poll's wait skipped. */
const signUpAndWait = async (): Promise<void> => {
  const signup = await OneCLI.signUp({ name: "box", runtime: "linux", kind: "claude" }, { url: URL_ });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(signup.interval * 1000);
    await agent;
  } finally {
    vi.useRealTimers();
  }
};

/** The answer each call gets. */
const answerFor = (call: RecordedCall): Response => {
  if (call.path === "/v2/vaults" && call.query.q === "Prod") return jsonAnswer(200, FOUND);
  if (call.path === "/v2/agent-signups") return jsonAnswer(201, STARTED);
  if (call.path === "/v2/agent-signups/s1/token") return jsonAnswer(200, COLLECTED);
  return jsonAnswer(200, BODY);
};

/** The answer to a search for the vault named Prod, which `vaults.getByName` needs. */
const FOUND = { data: [{ id: "v1", name: "Prod" }], nextCursor: null };

const drain = async (pages: AsyncGenerator<unknown>): Promise<void> => {
  for await (const row of pages) void row;
};

/** Every public method of the owner part, by its name on the client. */
const OWNER_CALLS: Record<string, (oc: OneCLI) => Promise<unknown>> = {
  health: (oc) => oc.health(),

  "vaults.list": (oc) => oc.vaults.list({ q: "pr", limit: 5, cursor: "c1" }),
  "vaults.iterate": (oc) => drain(oc.vaults.iterate()),
  "vaults.get": (oc) => oc.vaults.get("v1"),
  "vaults.getByName": (oc) => oc.vaults.getByName("Prod"),
  "vaults.create": (oc) => oc.vaults.create({ name: "Prod" }),
  "vaults.rename": (oc) => oc.vaults.rename("v1", { name: "Prod2" }),
  "vaults.delete": (oc) => oc.vaults.delete("v1"),

  "vaults.connectToken.get": (oc) => oc.vaults.connectToken.get("v1"),
  "vaults.connectToken.create": (oc) => oc.vaults.connectToken.create("v1"),
  "vaults.connectToken.disable": (oc) => oc.vaults.connectToken.disable("v1"),

  "vaults.connectTokens.list": (oc) => oc.vaults.connectTokens.list("v1", { limit: 5, cursor: "c1" }),
  "vaults.connectTokens.iterate": (oc) => drain(oc.vaults.connectTokens.iterate("v1")),
  "vaults.connectTokens.create": (oc) => oc.vaults.connectTokens.create("v1", { name: "box" }),
  "vaults.connectTokens.revoke": (oc) => oc.vaults.connectTokens.revoke("v1", "t1"),

  "items.list": (oc) => oc.items.list("v1", { deleted: true, limit: 5, cursor: "c1" }),
  "items.iterate": (oc) => drain(oc.items.iterate("v1")),
  "items.create": (oc) =>
    oc.items.create("v1", { kind: "api_key", name: "k", value: "made-up-value", hostPattern: "api.example.com" }),
  "items.get": (oc) => oc.items.get("i1"),
  "items.update": (oc) => oc.items.update("i1", { name: "n" }, { ifMatch: 3 }),
  "items.setValue": (oc) => oc.items.setValue("i1", "another-made-up-value", { ifMatch: 4 }),
  "items.delete": (oc) => oc.items.delete("i1", { destroy: true }),
  "items.restore": (oc) => oc.items.restore("i1"),
  "items.versions": (oc) => oc.items.versions("i1"),
  "items.restoreVersion": (oc) => oc.items.restoreVersion("i1", 2),
  "items.getPermissions": (oc) => oc.items.getPermissions("i1"),
  "items.setPermissions": (oc) => oc.items.setPermissions("i1", { item: "ask" }),

  "agents.list": (oc) => oc.agents.list({ vault: "v1", q: "bot", limit: 5, cursor: "c1" }),
  "agents.iterate": (oc) => drain(oc.agents.iterate()),
  "agents.get": (oc) => oc.agents.get("a1"),
  "agents.create": (oc) => oc.agents.create({ vaultId: "v1" }),
  "agents.rename": (oc) => oc.agents.rename("a1", { name: "x" }),
  "agents.disconnect": (oc) => oc.agents.disconnect("a1"),

  "approvals.list": (oc) => oc.approvals.list({ vault: "v1" }),
  "approvals.decide": (oc) => oc.approvals.decide("p1", { vault: "v1", decision: "approve" }),

  "keys.list": (oc) => oc.keys.list({ limit: 5, cursor: "c1" }),
  "keys.iterate": (oc) => drain(oc.keys.iterate()),
  "keys.get": (oc) => oc.keys.get("k1"),
  "keys.revoke": (oc) => oc.keys.revoke("k1"),

  "orgRules.list": (oc) => oc.orgRules.list(),
  "orgRules.get": (oc) => oc.orgRules.get("r1"),
  "orgRules.create": (oc) =>
    oc.orgRules.create({ name: "Block", action: "block", targets: [{ kind: "network", hostPattern: "x.test" }] }),
  "orgRules.update": (oc) => oc.orgRules.update("r1", { enabled: false }),
  "orgRules.delete": (oc) => oc.orgRules.delete("r1"),

  "activity.list": (oc) =>
    oc.activity.list({
      vault: "v1",
      agent: "a1",
      result: "blocked",
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-01-02T00:00:00Z"),
      limit: 5,
      cursor: "c1",
    }),
  "activity.iterate": (oc) => drain(oc.activity.iterate()),
  "activity.usage": (oc) => oc.activity.usage({ days: 4, vault: "v1", agent: "a1" }),
};

/** Every public method of the agent part. */
const AGENT_CALLS: Record<string, (me: OneCLIAgent) => Promise<unknown>> = {
  status: (me) => me.status(),
  sandbox: (me) => me.sandbox({ home: "/tmp/box" }),
  items: (me) => me.items({ limit: 5, cursor: "c1" }),
  iterateItems: (me) => drain(me.iterateItems()),
  check: (me) => me.check("GET", "https://api.example.com/x"),
  request: (me) => me.request("github"),
};

/**
 * Not walked: `toJSON` makes no call, and `v1` holds the kept /v1 calls,
 * which this spec does not describe.
 */
const NOT_WALKED = new Set(["toJSON", "v1"]);

/**
 * The operations of the spec that the SDK does not call, each with the
 * reason. The reasons come from what the spec says about the operation.
 */
const NOT_COVERED: Record<string, string> = {
  "POST /v2/agent-signups/verify": "agent sign-up: a signed-in person looks the code up in the dashboard.",
  "POST /v2/agent-signups/{id}/approve": "agent sign-up: a signed-in person approves it in the dashboard.",
  "POST /v2/agent-signups/{id}/deny": "agent sign-up: a signed-in person denies it in the dashboard.",
  "GET /v2/apps": "no SDK call yet: the list of apps that can be connected.",
  "GET /v2/audit": "signed-in session only: the audit log.",
  "GET /v2/counts": "no SDK call yet: totals for the dashboard's overview.",
  "POST /v2/keys": "signed-in session only: a key can never make a key.",
  "GET /v2/me": "no SDK call yet: who the caller is and their organizations.",
  "PATCH /v2/me": "signed-in session only: a person changes their own name.",
  "PATCH /v2/org": "the owner, signed in: renames the organization.",
  "DELETE /v2/org": "the owner, signed in: deletes the organization.",
  "GET /v2/org/apps": "no SDK call yet: the apps that take an OAuth app of the organization's own.",
  "GET /v2/org/apps/{provider}": "no SDK call yet: the organization's own app settings.",
  "PUT /v2/org/apps/{provider}": "no SDK call yet: saves the organization's own app settings, with a secret.",
  "DELETE /v2/org/apps/{provider}": "no SDK call yet: removes the organization's own app settings.",
  "PUT /v2/org/logo": "dashboard only: an image upload, by the owner, signed in.",
  "DELETE /v2/org/logo": "dashboard only: removes the logo, by the owner, signed in.",
  "GET /v2/organization-logos/{organizationId}/{key}": "an image for an <img> tag, not a JSON call.",
  "PUT /v2/vaults/{id}/logo": "dashboard only: an image upload, signed in.",
  "DELETE /v2/vaults/{id}/logo": "dashboard only: removes the vault's image, signed in.",
  "GET /v2/vault-logos/{vaultId}/{key}": "an image for an <img> tag, not a JSON call.",
  "POST /v2/organizations": "signed-in session only: makes an organization.",
  "POST /v2/session/confirmation": "signed-in session only: checks the person's password again.",
  "GET /v2/skill": "no SDK call yet: a markdown page for agents, not JSON.",
  "GET /v2/vaults/{id}/sources": "no SDK call yet: the password managers paired with a vault.",
};

interface Operation {
  /** Like `GET /v2/vaults/{id}`. */
  key: string;
  method: string;
  template: string;
  /** The names of the query parameters the operation takes. */
  query: string[];
  /**
   * What the operation says about an Idempotency-Key header: it takes one,
   * it refuses one, it has no such header, or it says something this test
   * does not know yet.
   */
  idempotencyKey: "takes" | "refuses" | "none" | "unknown";
}

const METHODS = ["get", "post", "put", "patch", "delete"];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const queryNames = (operation: Record<string, unknown>): string[] => {
  const names: string[] = [];
  const parameters: unknown = operation.parameters;
  if (!Array.isArray(parameters)) return names;
  for (const p of parameters) {
    if (isRecord(p) && p.in === "query" && typeof p.name === "string") names.push(p.name);
  }
  return names;
};

/** The spec says in the header's own words whether a call takes a key. */
const idempotencyKeyOf = (operation: Record<string, unknown>): Operation["idempotencyKey"] => {
  const parameters: unknown = operation.parameters;
  if (!Array.isArray(parameters)) return "none";
  const header = parameters.find((p) => isRecord(p) && p.in === "header" && p.name === "Idempotency-Key");
  if (!isRecord(header)) return "none";
  const words = typeof header.description === "string" ? header.description : "";
  if (words.startsWith("Not accepted on this call.")) return "refuses";
  if (words.startsWith("Optional.")) return "takes";
  return "unknown";
};

const readOperations = (): Operation[] => {
  const spec: unknown = JSON.parse(readFileSync(new URL("../openapi/v2.json", import.meta.url), "utf8"));
  if (!isRecord(spec) || !isRecord(spec.paths)) throw new Error("openapi/v2.json has no paths.");
  const operations: Operation[] = [];
  for (const [template, item] of Object.entries(spec.paths)) {
    if (!isRecord(item)) continue;
    for (const method of METHODS) {
      const operation = item[method];
      if (!isRecord(operation)) continue;
      const upper = method.toUpperCase();
      operations.push({
        key: `${upper} ${template}`,
        method: upper,
        template,
        query: queryNames(operation),
        idempotencyKey: idempotencyKeyOf(operation),
      });
    }
  }
  return operations;
};

const isParam = (segment: string): boolean => segment.startsWith("{") && segment.endsWith("}");

/** Whether a sent path fits a template like `/v2/vaults/{id}/items`. */
const fits = (template: string, path: string): boolean => {
  const want = template.split("/");
  const got = path.split("/");
  return want.length === got.length && want.every((s, i) => (isParam(s) ? got[i] !== "" : s === got[i]));
};

const fixedParts = (template: string): number => template.split("/").filter((s) => !isParam(s)).length;

/** The operation a call belongs to. `/v2/agents/me` wins over `/v2/agents/{id}`. */
const operationOf = (operations: Operation[], call: RecordedCall): Operation | undefined =>
  operations
    .filter((o) => o.method === call.method && fits(o.template, call.path))
    .sort((a, b) => fixedParts(b.template) - fixedParts(a.template))[0];

/** The names of the methods on a client, like `vaults.connectTokens.list`. */
const methodNames = (target: object, prefix = ""): string[] => {
  const proto: object | null = Object.getPrototypeOf(target);
  const keys = new Set(Object.getOwnPropertyNames(target));
  for (const key of proto ? Object.getOwnPropertyNames(proto) : []) keys.add(key);
  keys.delete("constructor");
  const names: string[] = [];
  for (const key of keys) {
    if (NOT_WALKED.has(key)) continue;
    const value: unknown = Reflect.get(target, key);
    if (typeof value === "function") names.push(prefix + key);
    else if (typeof value === "object" && value !== null) names.push(...methodNames(value, `${prefix}${key}.`));
  }
  return names.sort();
};

const owner = (): OneCLI => new OneCLI({ key: KEY, url: URL_ });
const agent = (): OneCLIAgent => OneCLI.agent({ credential: CRED, url: URL_ });

const operations = readOperations();
const specKeys = operations.map((o) => o.key);

describe("the SDK and openapi/v2.json", () => {
  let calls: RecordedCall[] = [];

  beforeEach(async () => {
    for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_CREDENTIAL", "ONECLI_API_HOST", "ONECLI_PROJECT_ID"]) {
      vi.stubEnv(v, "");
    }
    calls = recordFetch(answerFor);
    const oc = owner();
    for (const call of Object.values(OWNER_CALLS)) await call(oc);
    // The static calls: an agent connects with a vault's connect token, and
    // an agent with no credential signs up and is approved.
    await OneCLI.connect(CONNECT, { name: "box" }, { url: URL_ });
    await signUpAndWait();
    const me = agent();
    for (const call of Object.values(AGENT_CALLS)) await call(me);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("calls every public method of both parts", () => {
    expect(Object.keys(OWNER_CALLS).sort()).toEqual(methodNames(owner()));
    expect(Object.keys(AGENT_CALLS).sort()).toEqual(methodNames(agent()));
    // One call or more for each method.
    expect(calls.length).toBeGreaterThanOrEqual(Object.keys(OWNER_CALLS).length + Object.keys(AGENT_CALLS).length + 3);
  });

  it("sends every /v2 call to an operation of the spec", () => {
    const v2 = calls.filter((c) => c.path.startsWith("/v2/"));
    expect(v2.length).toBeGreaterThan(0);
    const unknown = v2.filter((c) => !operationOf(operations, c)).map((c) => `${c.method} ${c.path}`);
    expect(unknown).toEqual([]);
  });

  it("sends only query names the operation takes", () => {
    const wrong: string[] = [];
    for (const call of calls) {
      const operation = operationOf(operations, call);
      if (!operation) continue;
      for (const name of Object.keys(call.query)) {
        if (!operation.query.includes(name)) wrong.push(`${operation.key} ?${name}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("calls every operation of the spec, or says why not", () => {
    const called = new Set<string>();
    for (const call of calls) {
      const operation = operationOf(operations, call);
      if (operation) called.add(operation.key);
    }
    const missed = specKeys.filter((key) => !called.has(key) && !(key in NOT_COVERED));
    expect(missed).toEqual([]);
    // An operation the SDK calls has no place in NOT_COVERED.
    expect(Object.keys(NOT_COVERED).filter((key) => called.has(key))).toEqual([]);
  });

  it("NOT_COVERED names only operations the spec has", () => {
    expect(Object.keys(NOT_COVERED).filter((key) => !specKeys.includes(key))).toEqual([]);
    for (const reason of Object.values(NOT_COVERED)) expect(reason.length).toBeGreaterThan(10);
  });

  it("understands what every operation says about an Idempotency-Key", () => {
    // A new wording in the spec must be read by a person before the SDK trusts it.
    expect(operations.filter((o) => o.idempotencyKey === "unknown").map((o) => o.key)).toEqual([]);
    // Only a POST has the header at all.
    expect(operations.filter((o) => o.idempotencyKey !== "none" && o.method !== "POST").map((o) => o.key)).toEqual([]);
    expect(operations.filter((o) => o.method === "POST" && o.idempotencyKey === "none").map((o) => o.key)).toEqual([]);
  });

  it("sends its own Idempotency-Key to every POST that takes one, and to no POST that refuses one", () => {
    // The key is what makes a POST safe to try again. On a call that refuses
    // one the server answers 400, and the SDK must never send that call twice.
    const wrong: string[] = [];
    let withKey = 0;
    let withoutKey = 0;
    for (const call of calls) {
      if (call.method !== "POST") {
        if (call.headers["idempotency-key"] !== undefined) wrong.push(`${call.method} ${call.path} sent a key`);
        continue;
      }
      const operation = operationOf(operations, call);
      if (!operation) continue;
      const sent = call.headers["idempotency-key"] !== undefined;
      if (sent) withKey += 1;
      else withoutKey += 1;
      if (operation.idempotencyKey === "takes" && !sent) wrong.push(`${operation.key} takes a key and got none`);
      if (operation.idempotencyKey === "refuses" && sent) wrong.push(`${operation.key} refuses a key and got one`);
    }
    expect(wrong).toEqual([]);
    // Both kinds were seen, so the check above looked at something.
    expect(withKey).toBeGreaterThan(0);
    expect(withoutKey).toBeGreaterThan(0);
  });
});
