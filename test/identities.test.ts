// identities and authKeys on the owner part, and the identity part's own
// calls, through the public client against a fetch stub.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreatedAuthKey, OneCLI, OneCLIApiError, OneCLIError } from "../src/index.js";
import type { OneCLIIdentity, RequestOptions } from "../src/index.js";
import { jsonAnswer, recordFetch, type RecordedCall } from "./helpers/record.js";
import { authKey, authKeyOf, errorBody, identity, identitySelf } from "./helpers/session.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const KEY = ["oc", "key", "identitiestest0123456789"].join("_");
const AUTH_KEY = authKeyOf("identitiestest0123456789");

const page = (data: unknown[], nextCursor: string | null = null): Response => jsonAnswer(200, { data, nextCursor });

const line = (call: RecordedCall): string => {
  const query = new URLSearchParams(call.query).toString();
  return `${call.method} ${call.path}${query ? `?${query}` : ""}`;
};

const owner = (): OneCLI => new OneCLI({ key: KEY, url: URL_ });
const identityPart = (): OneCLIIdentity => OneCLI.identity({ authKey: AUTH_KEY, url: URL_ });

const caught = async (work: Promise<unknown>): Promise<unknown> => work.then(() => "no error", (e: unknown) => e);

const drain = async (walk: AsyncIterable<unknown>): Promise<void> => {
  for await (const _ of walk) void _;
};

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const MAY_HAVE_RUN =
  "The call may have run: an auth key may have been made. List the identity's auth keys with authKeys.list(identityId) and revoke the one with your name with authKeys.revoke(identityId, keyId).";

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_AUTH_KEY", "ONECLI_URL", "ONECLI_AGENT_TOKEN", "ONECLI_API_HOST"]) {
    vi.stubEnv(v, "");
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("identities", () => {
  it("lists a vault's identities, or the computers of its people, and walks every page", async () => {
    const calls = recordFetch((call) => (call.query.cursor === undefined && call.query.limit === undefined ? page([identity()], "c2") : page([identity()])));
    const identities = owner().identities;
    expect((await identities.list("vlt_1", { limit: 5 })).data).toEqual([identity()]);
    await identities.list("vlt_1", { kind: "computer", limit: 5, cursor: "c9" });
    const names: string[] = [];
    for await (const one of identities.iterate("vlt_1", { kind: "computer" })) names.push(one.name);
    expect(names).toEqual(["nightly-ci", "nightly-ci"]);
    for await (const one of identities.iterate("vlt_1", { limit: 2 })) names.push(one.name);
    expect(calls.map(line)).toEqual([
      // No kind sent: the server lists the vault's own identities.
      "GET /v2/vaults/vlt_1/identities?limit=5",
      "GET /v2/vaults/vlt_1/identities?kind=computer&limit=5&cursor=c9",
      "GET /v2/vaults/vlt_1/identities?kind=computer",
      "GET /v2/vaults/vlt_1/identities?kind=computer&cursor=c2",
      // The page size of a walk is the caller's.
      "GET /v2/vaults/vlt_1/identities?limit=2",
    ]);
  });

  it("makes one with a key of the SDK's own, so the call is safe to try again", async () => {
    let tries = 0;
    const calls = recordFetch(() => {
      tries += 1;
      return tries === 1 ? jsonAnswer(503, errorBody("unavailable")) : jsonAnswer(201, identity());
    });
    vi.spyOn(Math, "random").mockReturnValue(0);
    const made = await owner().identities.create("vlt_1", { name: "nightly-ci", description: "The nightly run." });
    expect(made).toEqual(identity());
    expect(calls.map(line)).toEqual(["POST /v2/vaults/vlt_1/identities", "POST /v2/vaults/vlt_1/identities"]);
    expect(calls[0]?.body).toEqual({ name: "nightly-ci", description: "The nightly run." });
    expect(calls[0]?.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[1]?.headers["idempotency-key"]).toBe(calls[0]?.headers["idempotency-key"]);
  });

  it("sends a caller's own idempotencyKey", async () => {
    const calls = recordFetch(() => jsonAnswer(201, identity()));
    await owner().identities.create("vlt_1", { name: "nightly-ci" }, { idempotencyKey: "mine" });
    expect(calls[0]?.headers["idempotency-key"]).toBe("mine");
  });

  it("reads, renames, pauses, turns on and deletes one", async () => {
    const calls = recordFetch((call) => (call.method === "DELETE" ? jsonAnswer(204, null) : jsonAnswer(200, identity({ paused: true }))));
    const identities = owner().identities;
    await identities.get("idn_1");
    expect((await identities.update("idn_1", { paused: true })).paused).toBe(true);
    await identities.update("idn_1", { name: "ci", description: null, paused: false });
    expect(await identities.delete("idn_1")).toBeUndefined();
    expect(calls.map(line)).toEqual([
      "GET /v2/identities/idn_1",
      "PATCH /v2/identities/idn_1",
      "PATCH /v2/identities/idn_1",
      "DELETE /v2/identities/idn_1",
    ]);
    expect(calls[1]?.body).toEqual({ paused: true });
    expect(calls[2]?.body).toEqual({ name: "ci", description: null, paused: false });
    expect(calls[3]?.body).toBeUndefined();
  });

  it("passes on the server's answers: a taken name, and a computer a vault manager may not change", async () => {
    recordFetch((call) =>
      call.method === "POST"
        ? jsonAnswer(409, { error: { code: "conflict", message: "Taken.", details: [{ field: "name", issue: "name_taken", message: "Taken." }], requestId: null } })
        : jsonAnswer(403, errorBody("forbidden")),
    );
    const taken = await caught(owner().identities.create("vlt_1", { name: "nightly-ci" }));
    expect(taken).toBeInstanceOf(OneCLIApiError);
    expect(taken).toMatchObject({ statusCode: 409, code: "conflict", details: [{ issue: "name_taken" }] });
    await expect(owner().identities.update("idn_2", { paused: true })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses an empty id before any call", async () => {
    const calls = recordFetch();
    const oc = owner();
    // The one call that shows a key is refused the same way.
    await expect(oc.authKeys.create("", { name: "x" })).rejects.toThrow("An id is required.");
    expect(() => oc.authKeys.revoke("", "ak_1")).toThrow("An id is required.");
    await expect(drain(oc.authKeys.iterate(""))).rejects.toThrow("An id is required.");
    expect(() => oc.identities.list("")).toThrow("An id is required.");
    expect(() => oc.identities.create("", { name: "x" })).toThrow("An id is required.");
    expect(() => oc.identities.get("")).toThrow("An id is required.");
    expect(() => oc.identities.update("..", { paused: true })).toThrow("An id cannot be . or ..");
    expect(() => oc.identities.delete("")).toThrow("An id is required.");
    expect(() => oc.authKeys.list("")).toThrow("An id is required.");
    expect(() => oc.authKeys.revoke("idn_1", "")).toThrow("An id is required.");
    expect(calls).toEqual([]);
  });
});

describe("authKeys", () => {
  const created = { ...authKey(), key: AUTH_KEY };

  it("lists an identity's auth keys, never the key itself, and walks every page", async () => {
    const calls = recordFetch((call) => (call.query.cursor === undefined && call.query.limit === undefined ? page([authKey()], "c2") : page([authKey({ id: "ak_2" })])));
    const keys = owner().authKeys;
    await keys.list("idn_1", { limit: 2 });
    const ids: string[] = [];
    for await (const key of keys.iterate("idn_1")) ids.push(key.id);
    expect(ids).toEqual(["ak_1", "ak_2"]);
    expect(calls.map(line)).toEqual([
      "GET /v2/identities/idn_1/auth-keys?limit=2",
      "GET /v2/identities/idn_1/auth-keys",
      "GET /v2/identities/idn_1/auth-keys?cursor=c2",
    ]);
  });

  it("create answers the key once, with its end date as the server set it", async () => {
    const calls = recordFetch(() => jsonAnswer(201, created));
    const made = await owner().authKeys.create("idn_1", { name: "runner", expiresInDays: 30 });
    expect(made).toBeInstanceOf(CreatedAuthKey);
    expect(made.key).toBe(AUTH_KEY);
    expect(made).toMatchObject({ id: "ak_1", name: "runner", expiresAt: "2027-03-07T12:00:00.000Z", lastUsedAt: null });
    expect(calls.map(line)).toEqual(["POST /v2/identities/idn_1/auth-keys"]);
    expect(calls[0]?.body).toEqual({ name: "runner", expiresInDays: 30 });
  });

  it("create sends the body as given: with no expiresInDays the server gives 90 days", async () => {
    const calls = recordFetch(() => jsonAnswer(201, created));
    await owner().authKeys.create("idn_1", { name: "runner" });
    expect(calls[0]?.body).toEqual({ name: "runner" });
  });

  it("the created key shows in no print of the object, only in its key", async () => {
    recordFetch(() => jsonAnswer(201, created));
    const made = await owner().authKeys.create("idn_1", { name: "runner" });
    expect(JSON.parse(JSON.stringify(made))).toEqual({ ...authKey(), key: "[redacted]" });
    expect(String(made)).toBe("CreatedAuthKey(ak_1)");
    const shown = [
      JSON.stringify(made),
      JSON.stringify({ ...made }),
      JSON.stringify(Object.entries(made)),
      inspect(made, { showHidden: true, depth: null, getters: true }),
      inspect(made, { customInspect: false, showHidden: true, depth: null }),
      `${made}`,
    ].join(" ");
    expect(shown).not.toContain(AUTH_KEY);
  });

  it("create sends no Idempotency-Key: the server refuses one on this call", async () => {
    const calls = recordFetch(() => jsonAnswer(201, created));
    await owner().authKeys.create("idn_1", { name: "runner" });
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("create is never sent twice when the answer is lost, and says how to find the stray key", async () => {
    const calls = recordFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await caught(owner().authKeys.create("idn_1", { name: "runner" }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: `Could not reach api.test. ${MAY_HAVE_RUN}` });
    expect(calls).toHaveLength(1);
  });

  it.each([500, 502, 503, 504])("create is never sent twice after a %s: the call may have run", async (status) => {
    const calls = recordFetch(() => jsonAnswer(status, errorBody("unavailable")));
    await expect(owner().authKeys.create("idn_1", { name: "runner" })).rejects.toMatchObject({ statusCode: status });
    expect(calls).toHaveLength(1);
  });

  it("create is sent again only after a 429: the limiter answered before the call ran", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let tries = 0;
    const calls = recordFetch(() => {
      tries += 1;
      return tries === 1 ? jsonAnswer(429, errorBody("rate_limited"), { "retry-after": "0" }) : jsonAnswer(201, created);
    });
    expect((await owner().authKeys.create("idn_1", { name: "runner" })).key).toBe(AUTH_KEY);
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.headers["idempotency-key"]).toBeUndefined();
  });

  it("an answered error says nothing of a lost call, and never holds a key", async () => {
    recordFetch(() =>
      jsonAnswer(409, { error: { code: "conflict", message: `A computer's auth key is made by onecli login. ${AUTH_KEY}`, details: [], requestId: null } }),
    );
    const error = await caught(owner().authKeys.create("idn_1", { name: "runner" }));
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(String(error)).not.toContain("may have run");
    expect(`${String(error)} ${inspect(error, { depth: null })} ${JSON.stringify(error)}`).not.toContain(AUTH_KEY);
  });

  it.each([
    ["an empty body", (): Response => new Response(null, { status: 201 }), "OneCLI answered with no body."],
    ["a body that is not JSON", (): Response => new Response("<html>", { status: 201 }), "OneCLI answered with a body that is not JSON."],
    ["no key", (): Response => jsonAnswer(201, authKey()), "OneCLI answered without the auth key."],
    ["a key that is no auth key", (): Response => jsonAnswer(201, { ...authKey(), key: KEY }), "OneCLI answered without the auth key."],
    ["a key that is not text", (): Response => jsonAnswer(201, { ...authKey(), key: 7 }), "OneCLI answered without the auth key."],
    ["no object", (): Response => jsonAnswer(201, null), "OneCLI answered without the auth key."],
  ])("create refuses a 2xx answer with %s, and says a key may have been made", async (_, answer, words) => {
    const calls = recordFetch(answer);
    const error = await caught(owner().authKeys.create("idn_1", { name: "runner" }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: expect.stringMatching(new RegExp(`${escape(`${words} ${MAY_HAVE_RUN}`)}$`)) });
    expect(`${String(error)} ${inspect(error, { depth: null })}`).not.toContain(KEY);
    expect(calls).toHaveLength(1);
  });

  it("revoke leaves the sessions running unless told to end them", async () => {
    const calls = recordFetch(() => jsonAnswer(204, null));
    const keys = owner().authKeys;
    expect(await keys.revoke("idn_1", "ak_1")).toBeUndefined();
    await keys.revoke("idn_1", "ak_1", { endSessions: false });
    await keys.revoke("idn_1", "ak_1", { endSessions: true });
    expect(calls.map(line)).toEqual([
      "DELETE /v2/identities/idn_1/auth-keys/ak_1",
      "DELETE /v2/identities/idn_1/auth-keys/ak_1",
      "DELETE /v2/identities/idn_1/auth-keys/ak_1?endSessions=true",
    ]);
    // A DELETE carries no body: the option is part of the address.
    for (const call of calls) expect(call.body).toBeUndefined();
  });
});

describe("the identity part", () => {
  it("me answers the identity, its organization and the auth key that called, never the key", async () => {
    const calls = recordFetch(() => jsonAnswer(200, identitySelf()));
    const me = await identityPart().me();
    expect(me).toEqual(identitySelf());
    expect(me.identity.canChange).toBe(false);
    expect(JSON.stringify(me)).not.toContain(AUTH_KEY);
    expect(calls.map(line)).toEqual(["GET /v2/identity"]);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${AUTH_KEY}`);
  });

  it("reads the vaults it reaches, their services and their sources, with the owner part's own calls", async () => {
    const calls = recordFetch((call) => (call.path === "/v2/vaults/vlt_1" ? jsonAnswer(200, { id: "vlt_1", name: "Production" }) : page([{ id: "vlt_1", name: "Production" }])));
    const id = identityPart();
    await id.vaults.list({ limit: 5 });
    await id.vaults.get("vlt_1");
    expect((await id.vaults.getByName("Production")).id).toBe("vlt_1");
    await id.vaults.sources("vlt_1");
    await id.services.list("vlt_1");
    const names: string[] = [];
    for await (const service of id.services.iterate("vlt_1")) names.push(service.name);
    expect(calls.map(line)).toEqual([
      "GET /v2/vaults?limit=5",
      "GET /v2/vaults/vlt_1",
      "GET /v2/vaults?q=Production&limit=100",
      "GET /v2/vaults/vlt_1/sources",
      "GET /v2/vaults/vlt_1/services",
      "GET /v2/vaults/vlt_1/services",
    ]);
    for (const call of calls) expect(call.headers.authorization).toBe(`Bearer ${AUTH_KEY}`);
  });

  it("has the reads and the sessions, and nothing that manages", () => {
    const id = identityPart();
    expect(Object.keys(id).sort()).toEqual(["agentSessions", "me", "services", "toJSON", "vaults"]);
    expect(Object.keys(id.vaults).sort()).toEqual(["get", "getByName", "iterate", "iterateSources", "list", "sources"]);
    expect(Object.keys(id.services).sort()).toEqual(["iterate", "list"]);
  });

  it("passes on the 401 of an auth key that ran out or was revoked, once: it is not tried again", async () => {
    const calls = recordFetch(() => jsonAnswer(401, errorBody("unauthenticated", "This auth key is not valid.")));
    const error = await caught(identityPart().me());
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 401, code: "unauthenticated", reason: "This auth key is not valid." });
    expect(calls).toHaveLength(1);
  });

  it("passes on the 403 of a paused identity with its issue", async () => {
    recordFetch(() =>
      jsonAnswer(403, { error: { code: "forbidden", message: "This identity is paused.", details: [{ field: "", issue: "identity_paused", message: "Paused." }], requestId: null } }),
    );
    await expect(identityPart().vaults.list()).rejects.toMatchObject({
      statusCode: 403,
      code: "forbidden",
      details: [{ issue: "identity_paused" }],
    });
  });
});

// A flag that ends sessions or revokes keys is true, false or left out. A
// caller with no type checker who passes the text "false" must not get "true".
describe("an option that destroys", () => {
  const loose = <T>(value: unknown): T => JSON.parse(JSON.stringify(value));

  it.each([
    ["endSessions", (v: unknown) => owner().authKeys.revoke("idn_1", "ak_1", loose({ endSessions: v }))],
    ["revokeAuthKeys", (v: unknown) => owner().keys.revoke("k1", loose({ revokeAuthKeys: v }))],
    ["destroy", (v: unknown) => owner().services.delete("svc_1", loose({ destroy: v }))],
  ])("%s takes true or false only, and refuses any other value before any call", async (name, call) => {
    const calls = recordFetch(() => jsonAnswer(204, null));
    for (const wrong of ["false", "true", 0, 1, null]) {
      expect(() => call(wrong)).toThrow(`${name} must be true or false.`);
    }
    expect(calls).toEqual([]);
    await call(true);
    await call(false);
    expect(calls.map((c) => c.query)).toEqual([{ [name]: "true" }, {}]);
  });
});

// A delete is sent again after a lost answer. When the first try did the
// work, the second finds nothing: that is the call's success.
describe("a delete that is sent again", () => {
  const first = (answers: Array<() => Response>): RecordedCall[] => {
    let tries = 0;
    vi.spyOn(Math, "random").mockReturnValue(0);
    return recordFetch(() => {
      const answer = answers[tries] ?? answers[answers.length - 1];
      tries += 1;
      if (!answer) throw new Error("no answer queued");
      return answer();
    });
  };
  const lost = (): Response => {
    throw new TypeError("fetch failed");
  };
  const gone = (): Response => jsonAnswer(404, errorBody("not_found"));

  const deletes: Array<[string, (oc: OneCLI) => Promise<void>]> = [
    ["identities.delete", (oc) => oc.identities.delete("idn_1")],
    ["authKeys.revoke", (oc) => oc.authKeys.revoke("idn_1", "ak_1", { endSessions: true })],
    ["keys.revoke", (oc) => oc.keys.revoke("k1", { revokeAuthKeys: true })],
  ];

  it.each(deletes)("%s is done when the try after a lost answer finds nothing", async (_, call) => {
    const calls = first([lost, gone]);
    expect(await call(owner())).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it.each([502, 503, 504])("is done when the try after a %s finds nothing", async (status) => {
    const calls = first([() => jsonAnswer(status, errorBody("unavailable")), gone]);
    expect(await owner().authKeys.revoke("idn_1", "ak_1")).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it.each(deletes)("%s still fails when its first try finds nothing", async (_, call) => {
    const calls = first([gone]);
    await expect(call(owner())).rejects.toMatchObject({ statusCode: 404, code: "not_found" });
    expect(calls).toHaveLength(1);
  });

  it("still fails when only the limiter answered before: that try never ran", async () => {
    const calls = first([() => jsonAnswer(429, errorBody("rate_limited"), { "retry-after": "0" }), gone]);
    await expect(owner().identities.delete("idn_1")).rejects.toMatchObject({ statusCode: 404 });
    expect(calls).toHaveLength(2);
  });

  it("a read that is sent again and finds nothing still fails: the rule is for a delete", async () => {
    const calls = first([lost, gone]);
    await expect(owner().identities.get("idn_1")).rejects.toMatchObject({ statusCode: 404 });
    expect(calls).toHaveLength(2);
  });

  it("tells onResponse about every try with its real status", async () => {
    first([lost, gone]);
    const seen: Array<number | null> = [];
    const oc = new OneCLI({ key: KEY, url: URL_, onResponse: (info) => seen.push(info.status) });
    await oc.identities.delete("idn_1");
    expect(seen).toEqual([null, 404]);
  });
});

// Every new call hands its per-call options to the transport. Each option is
// proven by what the transport does with it, before anything is sent.
describe("the per-call options of the new calls", () => {
  const calls: Array<[string, (options: RequestOptions) => Promise<unknown>]> = [
    ["identities.list", (o) => owner().identities.list("vlt_1", {}, o)],
    ["identities.iterate", (o) => drain(owner().identities.iterate("vlt_1", {}, o))],
    ["identities.create", (o) => owner().identities.create("vlt_1", { name: "ci" }, o)],
    ["identities.get", (o) => owner().identities.get("idn_1", o)],
    ["identities.update", (o) => owner().identities.update("idn_1", { paused: true }, o)],
    ["identities.delete", (o) => owner().identities.delete("idn_1", o)],
    ["authKeys.list", (o) => owner().authKeys.list("idn_1", {}, o)],
    ["authKeys.iterate", (o) => drain(owner().authKeys.iterate("idn_1", o))],
    ["authKeys.create", (o) => owner().authKeys.create("idn_1", { name: "runner" }, o)],
    ["authKeys.revoke", (o) => owner().authKeys.revoke("idn_1", "ak_1", o)],
    ["keys.revoke", (o) => owner().keys.revoke("k1", o)],
    ["the identity part's me", (o) => identityPart().me(o)],
    ["the identity part's vaults.list", (o) => identityPart().vaults.list({}, o)],
    ["the identity part's services.list", (o) => identityPart().services.list("vlt_1", {}, o)],
    ["the identity part's agentSessions.create", (o) => identityPart().agentSessions.create({ services: "all" }, o)],
  ];

  it.each(calls)("%s passes on signal, timeout and maxRetries", async (_, call) => {
    const sent = recordFetch();
    await expect(call({ signal: AbortSignal.abort() })).rejects.toThrow("was cancelled");
    await expect(call({ timeout: 0 })).rejects.toThrow("The timeout must be a whole number of milliseconds above 0.");
    await expect(call({ maxRetries: -1 })).rejects.toThrow("maxRetries must be a whole number from 0 to 10.");
    expect(sent).toEqual([]);
  });
});
