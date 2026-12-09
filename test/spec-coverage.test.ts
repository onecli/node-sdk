// Pins the SDK to the server's API description (openapi/v2.json).
//
// It calls every public method of both parts once against a fetch stub, then
// checks the recorded calls against the operations of the spec. A wrong path
// fails. So does a new operation that nobody looked at: add a method for it,
// or name it in NOT_COVERED with the reason.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OneCLI, TOKEN_PREFIXES, type OneCLIAgentSession } from "../src/index.js";
import { jsonAnswer, recordFetch, type RecordedCall } from "./helpers/record.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const KEY = ["oc", "key", "speccoverage0123456789"].join("_");
const TOKEN = ["oc", "agent", "speccoverage0123456789"].join("_");

/**
 * One body that every SDK method can read: a page, a session with its own
 * vault and gateway, an access request that a person already answered.
 */
const BODY = {
  data: [],
  nextCursor: null,
  truncated: false,
  id: "a1",
  name: "box",
  vaultId: "v1",
  vault: { id: "v1", name: "Prod" },
  gateway: { address: "gateway.test:443", scheme: "https" },
  status: "allowed",
  token: TOKEN,
};

/** A started agent session request. Its poll collects BODY, a session with its token. */
const STARTED = {
  id: "s1",
  userCode: "BCDF-GHJK",
  verificationUrl: "https://app.test/connect",
  pollToken: ["oc", "poll", "speccoverage0123456789"].join("_"),
  expiresAt: "2099-01-01T00:00:00.000Z",
  interval: 5,
};

/** Ask for a session, poll once with the poll's wait skipped, and end the session that came. */
const requestSessionAndWait = async (): Promise<void> => {
  const request = await OneCLI.requestSession({ name: "box", runtime: "linux", kind: "claude" }, { url: URL_ });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const session = request.wait();
    await vi.advanceTimersByTimeAsync(request.interval * 1000);
    await (await session).end();
  } finally {
    vi.useRealTimers();
  }
};

/** The answer each call gets. */
const answerFor = (call: RecordedCall): Response => {
  if (call.path === "/v2/vaults" && call.query.q === "Prod") return jsonAnswer(200, FOUND);
  if (call.path === "/v2/agent-session-requests") return jsonAnswer(201, STARTED);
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
  skill: (oc) => oc.skill(),
  "vaults.get": (oc) => oc.vaults.get("v1"),
  "vaults.getByName": (oc) => oc.vaults.getByName("Prod"),
  "vaults.create": (oc) => oc.vaults.create({ name: "Prod" }),
  "vaults.rename": (oc) => oc.vaults.rename("v1", { name: "Prod2" }),
  "vaults.delete": (oc) => oc.vaults.delete("v1"),

  "vaults.sources": (oc) => oc.vaults.sources("v1", { limit: 5, cursor: "c1" }),
  "vaults.iterateSources": (oc) => drain(oc.vaults.iterateSources("v1")),

  "services.list": (oc) => oc.services.list("v1", { deleted: true, limit: 5, cursor: "c1" }),
  "services.iterate": (oc) => drain(oc.services.iterate("v1")),
  "services.create": (oc) =>
    oc.services.create("v1", { kind: "api_key", name: "k", value: "made-up-value", hostPattern: "api.example.com", injectionConfig: { headerName: "authorization", valueFormat: "Bearer {value}" } }),
  "services.get": (oc) => oc.services.get("i1"),
  "services.update": (oc) => oc.services.update("i1", { name: "n" }, { ifMatch: 3 }),
  "services.setValue": (oc) => oc.services.setValue("i1", "another-made-up-value", { ifMatch: 4 }),
  "services.delete": (oc) => oc.services.delete("i1", { destroy: true }),
  "services.restore": (oc) => oc.services.restore("i1"),
  "services.versions": (oc) => oc.services.versions("i1"),
  "services.restoreVersion": (oc) => oc.services.restoreVersion("i1", 2),
  "services.getPermissions": (oc) => oc.services.getPermissions("i1"),
  "services.setPermissions": (oc) => oc.services.setPermissions("i1", { service: "ask" }),

  "agentSessions.list": (oc) => oc.agentSessions.list({ vault: "v1", q: "nightly", service: "i1", status: "live", limit: 5, cursor: "c1" }),
  "agentSessions.iterate": (oc) => drain(oc.agentSessions.iterate()),
  "agentSessions.get": (oc) => oc.agentSessions.get("a1"),
  "agentSessions.create": (oc) => oc.agentSessions.create({ vaultId: "v1", services: "all" }),
  "agentSessions.rename": (oc) => oc.agentSessions.rename("a1", { name: "x" }),
  "agentSessions.extend": (oc) => oc.agentSessions.extend("a1", { ttlSeconds: 600 }),
  "agentSessions.addService": (oc) => oc.agentSessions.addService("a1", "i1"),
  "agentSessions.removeService": (oc) => oc.agentSessions.removeService("a1", "i1"),
  "agentSessions.end": (oc) => oc.agentSessions.end("a1"),

  "accessRequests.list": (oc) => oc.accessRequests.list({ vault: "v1", session: "a1", status: "pending", limit: 5, cursor: "c1" }),
  "accessRequests.iterate": (oc) => drain(oc.accessRequests.iterate()),
  "accessRequests.get": (oc) => oc.accessRequests.get("q1"),
  "accessRequests.allow": (oc) => oc.accessRequests.allow("q1", { serviceId: "i1" }),
  "accessRequests.deny": (oc) => oc.accessRequests.deny("q1"),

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
      session: "a1",
      result: "blocked",
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-01-02T00:00:00Z"),
      limit: 5,
      cursor: "c1",
    }),
  "activity.iterate": (oc) => drain(oc.activity.iterate()),
  "activity.usage": (oc) => oc.activity.usage({ days: 4, vault: "v1", session: "a1" }),
};

/** Every public method of the session's own part. */
const SESSION_CALLS: Record<string, (me: OneCLIAgentSession) => Promise<unknown>> = {
  status: (me) => me.status(),
  sandbox: (me) => me.sandbox({ home: "/tmp/box" }),
  services: (me) => me.services({ limit: 5, cursor: "c1" }),
  iterateServices: (me) => drain(me.iterateServices()),
  check: (me) => me.check("GET", "https://api.example.com/x"),
  request: (me) => me.request({ service: "github" }),
  getRequest: (me) => me.getRequest("q1"),
  waitForRequest: (me) => me.waitForRequest("q1"),
  end: (me) => me.end(),
};

/** Not walked: `toJSON` makes no call. */
const NOT_WALKED = new Set(["toJSON"]);

/**
 * The operations of the spec that the SDK does not call, each with the
 * reason. The reasons come from what the spec says about the operation.
 */
const NOT_COVERED: Record<string, string> = {
  "POST /v2/agent-session-requests/verify": "agent session request: a signed-in person looks the code up in the dashboard.",
  "POST /v2/agent-session-requests/{id}/approve": "agent session request: a signed-in person approves it in the dashboard.",
  "POST /v2/agent-session-requests/{id}/deny": "agent session request: a signed-in person denies it in the dashboard.",
  "GET /v2/apps": "no SDK call yet: the list of apps that can be connected.",
  "GET /v2/audit": "signed-in session only: the audit log.",
  "GET /v2/counts": "no SDK call yet: totals for the dashboard's overview.",
  "POST /v2/keys": "signed-in session only: a key can never make a key.",
  "DELETE /v2/me/key": "the CLI's own: `onecli login` revokes the login key it replaces.",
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
};

interface Operation {
  /** Like `GET /v2/vaults/{id}`. */
  key: string;
  method: string;
  template: string;
  /** The names of the query parameters the operation takes. */
  query: string[];
  /** The names of the fields the operation's JSON body takes. null: it takes no body. */
  body: string[] | null;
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

/** Every field name a schema allows at its top level, through `$ref`, `oneOf`, `anyOf` and `allOf`. */
const fieldNames = (spec: Record<string, unknown>, schema: unknown, into = new Set<string>()): Set<string> => {
  if (!isRecord(schema)) return into;
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.replace("#/components/schemas/", "");
    const schemas = isRecord(spec.components) && isRecord(spec.components.schemas) ? spec.components.schemas : {};
    return fieldNames(spec, schemas[name], into);
  }
  if (isRecord(schema.properties)) for (const name of Object.keys(schema.properties)) into.add(name);
  for (const key of ["oneOf", "anyOf", "allOf"]) {
    const parts: unknown = schema[key];
    if (Array.isArray(parts)) for (const part of parts) fieldNames(spec, part, into);
  }
  return into;
};

const bodyFields = (spec: Record<string, unknown>, operation: Record<string, unknown>): string[] | null => {
  const content = isRecord(operation.requestBody) ? operation.requestBody.content : undefined;
  const json = isRecord(content) ? content["application/json"] : undefined;
  return isRecord(json) ? [...fieldNames(spec, json.schema)] : null;
};

/** The spec says in the header's own words whether a call takes a key. */
const idempotencyKeyOf = (operation: Record<string, unknown>): Operation["idempotencyKey"] => {
  const parameters: unknown = operation.parameters;
  if (!Array.isArray(parameters)) return "none";
  const header = parameters.find((p) => isRecord(p) && p.in === "header" && p.name === "Idempotency-Key");
  if (!isRecord(header)) return "none";
  const words = typeof header.description === "string" ? header.description : "";
  // The reason between the two parts differs by call ("its answer is never
  // stored", "a session's own calls are safe to send again"). What the SDK
  // must know is in the two parts: no key here, and one is answered 400.
  if (words.startsWith("Not accepted on this call: ") && words.endsWith(" Sending it is 400 bad_request.")) {
    return "refuses";
  }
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
        body: bodyFields(spec, operation),
        idempotencyKey: idempotencyKeyOf(operation),
      });
    }
  }
  return operations;
};

const isParam = (segment: string): boolean => segment.startsWith("{") && segment.endsWith("}");

/** Whether a sent path fits a template like `/v2/vaults/{id}/services`. */
const fits = (template: string, path: string): boolean => {
  const want = template.split("/");
  const got = path.split("/");
  return want.length === got.length && want.every((s, i) => (isParam(s) ? got[i] !== "" : s === got[i]));
};

const fixedParts = (template: string): number => template.split("/").filter((s) => !isParam(s)).length;

/** The operation a call belongs to. `/v2/agent-sessions/me` wins over `/v2/agent-sessions/{id}`. */
const operationOf = (operations: Operation[], call: RecordedCall): Operation | undefined =>
  operations
    .filter((o) => o.method === call.method && fits(o.template, call.path))
    .sort((a, b) => fixedParts(b.template) - fixedParts(a.template))[0];

/** The names of the methods on a client, like `agentSessions.list`. */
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
const session = (): OneCLIAgentSession => OneCLI.agentSession({ token: TOKEN, url: URL_ });

const operations = readOperations();
const specKeys = operations.map((o) => o.key);

describe("the SDK and openapi/v2.json", () => {
  let calls: RecordedCall[] = [];

  beforeEach(async () => {
    for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_TOKEN", "ONECLI_API_HOST"]) {
      vi.stubEnv(v, "");
    }
    calls = recordFetch(answerFor);
    const oc = owner();
    for (const call of Object.values(OWNER_CALLS)) await call(oc);
    // The static call: an agent with no token asks for a session and is approved.
    await requestSessionAndWait();
    const me = session();
    for (const call of Object.values(SESSION_CALLS)) await call(me);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("calls every public method of both parts", () => {
    expect(Object.keys(OWNER_CALLS).sort()).toEqual(methodNames(owner()));
    expect(Object.keys(SESSION_CALLS).sort()).toEqual(methodNames(session()));
    // One call or more for each method.
    expect(calls.length).toBeGreaterThanOrEqual(Object.keys(OWNER_CALLS).length + Object.keys(SESSION_CALLS).length + 3);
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

  it("sends only body fields the operation takes, and a body only where it takes one", () => {
    const wrong: string[] = [];
    let bodies = 0;
    for (const call of calls) {
      const operation = operationOf(operations, call);
      if (!operation || call.body === undefined) continue;
      bodies += 1;
      if (operation.body === null || !isRecord(call.body)) {
        wrong.push(`${operation.key} takes no such body`);
        continue;
      }
      for (const name of Object.keys(call.body)) {
        if (!operation.body.includes(name)) wrong.push(`${operation.key} body.${name}`);
      }
    }
    expect(bodies).toBeGreaterThan(10);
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

  it("knows every token prefix the spec names", () => {
    const text = readFileSync(new URL("../openapi/v2.json", import.meta.url), "utf8");
    const named = [...new Set(text.match(/\boc_[a-z]+_/g) ?? [])];
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((prefix) => !Object.values<string>(TOKEN_PREFIXES).includes(prefix))).toEqual([]);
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
