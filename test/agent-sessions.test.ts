// agentSessions and accessRequests on the owner part, a vault by name, and the
// client's retry options, through the public client against a fetch stub.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSession, OneCLI, OneCLIApiError, OneCLIError } from "../src/index.js";
import type { OneCLIIdentity, OneCLIOptions, ResponseInfo, StartAgentSessionInput } from "../src/index.js";
import { jsonAnswer, recordFetch, type Answer, type RecordedCall } from "./helpers/record.js";
import { accessRequest, authKeyOf, errorBody, startedSession, tokenOf } from "./helpers/session.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const KEY = ["oc", "key", "sessionstest0123456789"].join("_");
const TOKEN = tokenOf("sessionstest0123456789");
const AUTH_KEY = authKeyOf("sessionstest0123456789");

const started = startedSession(TOKEN, { gateway: { address: "gw.test:443", scheme: "https" } });
const { token: _never, gateway: _gateway, ...details } = started;
void [_never, _gateway];

const vault = (id: string, name: string): Record<string, unknown> => ({
  id,
  name,
  slug: null,
  logoUrl: null,
  sessionCount: 0,
  serviceCount: 0,
  memberCount: 1,
  canManage: true,
  members: [],
  lastUsedAt: null,
  createdAt: "2026-11-28T00:00:00Z",
});

const page = (data: unknown[], nextCursor: string | null = null): Response => jsonAnswer(200, { data, nextCursor });

const line = (call: RecordedCall): string => {
  const query = new URLSearchParams(call.query).toString();
  return `${call.method} ${call.path}${query ? `?${query}` : ""}`;
};

const owner = (options: OneCLIOptions = {}): OneCLI => new OneCLI({ key: KEY, url: URL_, ...options });
const identity = (): OneCLIIdentity => OneCLI.identity({ authKey: AUTH_KEY, url: URL_ });

/** Answer the queued responses in order, then fail the test's call. */
const inOrder = (...answers: Array<Response | Answer>): Answer => {
  const queue = [...answers];
  return (call) => {
    const next = queue.shift();
    if (next === undefined) throw new Error(`no answer queued for ${line(call)}`);
    return typeof next === "function" ? next(call) : next;
  };
};

const caught = async (work: Promise<unknown>): Promise<unknown> => work.then(() => "no error", (e: unknown) => e);

/** Plain JavaScript can pass what the types refuse. */
const loose = (input: unknown): StartAgentSessionInput => JSON.parse(JSON.stringify(input));

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_AUTH_KEY", "ONECLI_URL", "ONECLI_AGENT_TOKEN", "ONECLI_API_HOST"]) {
    vi.stubEnv(v, "");
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("agentSessions.create", () => {
  it("answers a session with everything the sandbox needs", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    const session = await owner().agentSessions.create({ vaultId: "vlt_1", services: ["svc_1"] });
    expect(session).toBeInstanceOf(AgentSession);
    expect(session.id).toBe("ses_1");
    expect(session.token).toBe(TOKEN);
    expect(session.services).toEqual(started.services);
    expect(session.env.HTTPS_PROXY).toBe(`https://x:${TOKEN}@gw.test:443`);
    expect(session.env.ONECLI_API_HOST).toBe(URL_);
    expect(session.allowHosts).toEqual(["gw.test", "api.test"]);
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions"]);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("sends the services as given: ids, or the word all", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(201, started)));
    await owner().agentSessions.create({ vaultId: "vlt_1", services: ["svc_1", "svc_2"], sourceIds: ["src_1"] });
    await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1", services: ["svc_1", "svc_2"], sourceIds: ["src_1"] });
    expect(calls[1]?.body).toEqual({ vaultId: "vlt_1", services: "all" });
  });

  it("sends an empty list as an empty list: a session with no service, never all", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    await owner().agentSessions.create({ vaultId: "vlt_1", services: [] });
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1", services: [] });
  });

  it("left out, services is left out of the body too, and the server's 422 is what the caller gets", async () => {
    const calls = recordFetch(
      inOrder(
        jsonAnswer(422, {
          error: {
            code: "validation_failed",
            message: "services is required.",
            details: [{ field: "services", issue: "required", message: "Name the services, or all." }],
            requestId: null,
          },
        }),
      ),
    );
    const error = await caught(owner().agentSessions.create(loose({ vaultId: "vlt_1" })));
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1" });
    expect(JSON.stringify(calls[0]?.body)).not.toContain("all");
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 422, code: "validation_failed" });
    expect(calls).toHaveLength(1);
  });

  it("sends no lifetime when none is given: the server gives one hour", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    expect(Object.keys(calls[0]?.body ?? {}).sort()).toEqual(["services", "vaultId"]);
  });

  it("sends ttlSeconds as expiresIn, expiresAt as it is, and noExpiry only as true", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(201, started), jsonAnswer(201, started)));
    const sessions = owner().agentSessions;
    await sessions.create({ vaultId: "vlt_1", services: "all", ttlSeconds: 600 });
    await sessions.create({ vaultId: "vlt_1", services: "all", expiresAt: new Date("2026-12-24T00:00:00Z") });
    await sessions.create({ vaultId: "vlt_1", services: "all", noExpiry: true });
    expect(calls.map((call) => call.body)).toEqual([
      { vaultId: "vlt_1", services: "all", expiresIn: 600 },
      { vaultId: "vlt_1", services: "all", expiresAt: "2026-12-24T00:00:00.000Z" },
      { vaultId: "vlt_1", services: "all", noExpiry: true },
    ]);
  });

  it("sends a vault name as it is: the server finds the vault", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    await owner().agentSessions.create({ vaultName: "Production", services: "all" });
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions"]);
    expect(calls[0]?.body).toEqual({ vaultName: "Production", services: "all" });
  });

  it("sends the words that describe the agent, and keeps home to itself", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    const session = await owner().agentSessions.create({
      vaultId: "vlt_1",
      services: "all",
      name: "nightly",
      runtime: "docker",
      provider: "e2b",
      kind: "claude",
      home: "/home/agent/.onecli",
    });
    expect(calls[0]?.body).toEqual({
      vaultId: "vlt_1",
      services: "all",
      name: "nightly",
      runtime: "docker",
      provider: "e2b",
      kind: "claude",
    });
    expect(session.env.ONECLI_HOME).toBe("/home/agent/.onecli");
  });

  it("sends no Idempotency-Key: the server refuses one on this call", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("is never sent twice when the answer is lost: a second send could start a second session", async () => {
    const calls = recordFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await caught(owner().agentSessions.create({ vaultId: "vlt_1", services: "all" }));
    expect(error).toBeInstanceOf(OneCLIError);
    // It says what may have happened, and how to find and end what started.
    expect(error).toMatchObject({
      message:
        'Could not reach api.test. The call may have run: a session may have started. Find it with agentSessions.list({ q: name, status: "live" }) and end it with agentSessions.end(id).',
    });
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions"]);
  });

  const MAY_HAVE_RUN =
    'The call may have run: a session may have started. Find it with agentSessions.list({ q: name, status: "live" }) and end it with agentSessions.end(id).';

  it("says the call may have run when it is cancelled after it was sent", async () => {
    const stop = new AbortController();
    const calls = recordFetch(() => {
      stop.abort();
      throw new DOMException("aborted", "AbortError");
    });
    const error = await caught(
      owner().agentSessions.create({ vaultId: "vlt_1", services: "all" }, { signal: stop.signal }),
    );
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: `The request to api.test was cancelled. ${MAY_HAVE_RUN}` });
    expect(calls).toHaveLength(1);
  });

  it("says nothing of the kind when it is cancelled before it is sent", async () => {
    const calls = recordFetch();
    const error = await caught(
      owner().agentSessions.create({ vaultId: "vlt_1", services: "all" }, { signal: AbortSignal.abort() }),
    );
    expect(error).toMatchObject({ message: "The request to api.test was cancelled." });
    expect(calls).toEqual([]);
  });

  it("says the call may have run when the answer is too large to read", async () => {
    recordFetch(() => new Response("x".repeat(11 * 1024 * 1024), { status: 201 }));
    const error = await caught(owner().agentSessions.create({ vaultId: "vlt_1", services: "all" }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: `OneCLI answered with a body that is too large. ${MAY_HAVE_RUN}` });
  });

  it("an answered error says nothing of the kind", async () => {
    recordFetch(inOrder(jsonAnswer(403, { error: { code: "forbidden", message: "No.", details: [], requestId: null } })));
    const error = await caught(owner().agentSessions.create({ vaultId: "vlt_1", services: "all" }));
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(String(error)).not.toContain("may have run");
  });

  it.each([500, 502, 503, 504])("is never sent twice after a %s: the call may have run", async (status) => {
    const calls = recordFetch(() => jsonAnswer(status, errorBody("unavailable")));
    await expect(owner().agentSessions.create({ vaultId: "vlt_1", services: "all" })).rejects.toMatchObject({
      statusCode: status,
    });
    expect(calls).toHaveLength(1);
  });

  it("is sent again only after a 429: the limiter answered before the call ran", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const calls = recordFetch(inOrder(jsonAnswer(429, errorBody("rate_limited")), jsonAnswer(201, started)));
    const session = await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    expect(session.token).toBe(TOKEN);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.headers["idempotency-key"] === undefined)).toBe(true);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["no vault", { services: "all" }, /needs a vaultId or a vaultName/],
    ["an empty vaultId", { vaultId: "", services: "all" }, /needs a vaultId or a vaultName/],
    ["both a vaultId and a vaultName", { vaultId: "vlt_1", vaultName: "Prod", services: "all" }, /not both/],
    ["two lifetimes", { vaultId: "vlt_1", services: "all", ttlSeconds: 600, expiresAt: "2026-12-24T00:00:00Z" }, /only one of/],
    ["ttlSeconds with noExpiry", { vaultId: "vlt_1", services: "all", ttlSeconds: 600, noExpiry: true }, /only one of/],
    ["ttlSeconds: 0, which never means forever", { vaultId: "vlt_1", services: "all", ttlSeconds: 0 }, /ttlSeconds must be/],
    ["a ttlSeconds under 5 minutes", { vaultId: "vlt_1", services: "all", ttlSeconds: 299 }, /ttlSeconds must be/],
    ["a ttlSeconds that is not whole", { vaultId: "vlt_1", services: "all", ttlSeconds: 600.5 }, /ttlSeconds must be/],
    ["noExpiry as a word", { vaultId: "vlt_1", services: "all", noExpiry: "yes" }, /noExpiry must be true/],
    ["noExpiry: false", { vaultId: "vlt_1", services: "all", noExpiry: false }, /noExpiry must be true/],
    ["a home that is not absolute", { vaultId: "vlt_1", services: "all", home: "onecli" }, /home must be an absolute path/],
    ["a home with a shell character", { vaultName: "Prod", services: "all", home: "/tmp/$(id)" }, /home must be an absolute path/],
  ])("refuses %s before any call", async (_, input, message) => {
    const calls = recordFetch();
    await expect(owner().agentSessions.create(loose(input))).rejects.toThrow(message);
    expect(calls).toEqual([]);
  });

  it("keeps the token out of the error when the server's answer cannot be used", async () => {
    recordFetch(inOrder(jsonAnswer(201, { ...started, gateway: { address: "gw test", scheme: "https" } })));
    const session = await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    // The session is still answered, so its one-time token is not lost.
    expect(session.token).toBe(TOKEN);
    const error = (() => {
      try {
        return session.env;
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).not.toContain(TOKEN);
  });
});

describe("agentSessions.create on the identity part", () => {
  const byIdentity = startedSession(TOKEN, {
    gateway: { address: "gw.test:443", scheme: "https" },
    startedBy: {
      via: "identity",
      person: null,
      keyName: null,
      yourKey: null,
      identity: { id: "idn_1", name: "nightly-ci", kind: "vault", paused: false, deleted: false },
    },
  });

  it("starts with no vault named: a vault's identity has one, and the server picks it", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, byIdentity)));
    const session = await identity().agentSessions.create({ services: "all", name: "nightly" });
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions"]);
    expect(calls[0]?.body).toEqual({ services: "all", name: "nightly" });
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${AUTH_KEY}`);
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(session).toBeInstanceOf(AgentSession);
    expect(session.startedBy.identity).toEqual({ id: "idn_1", name: "nightly-ci", kind: "vault", paused: false, deleted: false });
  });

  it("sends the vault that was given, by id or by name: a computer names one", async () => {
    const calls = recordFetch(() => jsonAnswer(201, byIdentity));
    await identity().agentSessions.create({ vaultId: "vlt_1", services: ["svc_1"] });
    await identity().agentSessions.create({ vaultName: "Production", services: "all" });
    expect(calls.map((c) => c.body)).toEqual([
      { vaultId: "vlt_1", services: ["svc_1"] },
      { vaultName: "Production", services: "all" },
    ]);
  });

  it("refuses both a vaultId and a vaultName before any call", async () => {
    const calls = recordFetch();
    const error = await caught(identity().agentSessions.create(loose({ vaultId: "v", vaultName: "n", services: "all" })));
    expect(error).toMatchObject({ message: "agentSessions.create takes a vaultId or a vaultName, not both." });
    expect(calls).toEqual([]);
  });

  it.each([{ vaultId: "" }, { vaultName: "" }, { vaultId: 7 }, { vaultId: null }, { vaultId: "", vaultName: "" }])(
    "refuses a vault that is given and names nothing (%j): only both left out means its own vault",
    async (vault) => {
      const calls = recordFetch();
      const error = await caught(identity().agentSessions.create(loose({ ...vault, services: "all" })));
      expect(error).toBeInstanceOf(OneCLIError);
      expect(error).toMatchObject({
        message:
          "agentSessions.create: a vaultId or a vaultName that is given must be text that is not empty. Leave both out to start on the identity's own vault.",
      });
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ["no body", (): Response => new Response(null, { status: 201 }), "OneCLI answered with no body."],
    ["a body that is not JSON", (): Response => new Response("<html>", { status: 201 }), "OneCLI answered with a body that is not JSON."],
  ])("a 2xx answer with %s says a session may have started", async (_, answer, words) => {
    const calls = recordFetch(answer);
    const error = await caught(identity().agentSessions.create({ services: "all" }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain(`${words} The call may have run: a session may have started.`);
    expect(calls).toHaveLength(1);
  });

  it("the owner part still refuses a start with no vault, before any call", async () => {
    const calls = recordFetch();
    const error = await caught(owner().agentSessions.create(loose({ services: "all" })));
    expect(error).toMatchObject({ message: "agentSessions.create needs a vaultId or a vaultName, and not both." });
    expect(calls).toEqual([]);
  });

  it("is never sent twice when the answer is lost, and ends its session with the auth key", async () => {
    let tries = 0;
    const calls = recordFetch((call) => {
      if (call.method === "DELETE") return jsonAnswer(204, null);
      tries += 1;
      if (tries === 1) throw new TypeError("fetch failed");
      return jsonAnswer(201, byIdentity);
    });
    const error = await caught(identity().agentSessions.create({ services: "all" }));
    expect(String(error)).toContain("The call may have run: a session may have started.");
    expect(calls).toHaveLength(1);
    const session = await identity().agentSessions.create({ services: "all" });
    await session.end();
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions", "POST /v2/agent-sessions", "DELETE /v2/agent-sessions/ses_1"]);
    expect(calls[2]?.headers.authorization).toBe(`Bearer ${AUTH_KEY}`);
  });

  it("passes on the server's 403 for a paused identity and 404 for a vault it does not reach", async () => {
    recordFetch(
      inOrder(
        jsonAnswer(403, { error: { code: "forbidden", message: "This identity is paused.", details: [{ field: "", issue: "identity_paused", message: "Paused." }], requestId: null } }),
        jsonAnswer(404, errorBody("not_found")),
      ),
    );
    const paused = await caught(identity().agentSessions.create({ services: "all" }));
    expect(paused).toBeInstanceOf(OneCLIApiError);
    expect(paused).toMatchObject({ statusCode: 403, code: "forbidden", details: [{ issue: "identity_paused" }] });
    await expect(identity().agentSessions.create({ vaultId: "vlt_other", services: "all" })).rejects.toMatchObject({
      statusCode: 404,
      code: "not_found",
    });
  });
});

describe("the session's end, after agentSessions.create", () => {
  it("ends this session with the key, once, however often it is called", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(204, null)));
    const session = await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    await Promise.all([session.end(), session.end()]);
    await session.end();
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions", "DELETE /v2/agent-sessions/ses_1"]);
    expect(calls[1]?.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("counts a 404 as done", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(404, errorBody("not_found"))));
    const session = await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    await expect(session.end()).resolves.toBeUndefined();
  });

  it("passes any other failure on", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(403, errorBody("forbidden"))));
    const session = await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
    await expect(session.end()).rejects.toMatchObject({ statusCode: 403 });
  });

  it("runs when an `await using` scope ends, and a failing end does not hide the scope's error", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(403, errorBody("forbidden"))));
    const failure = new Error("the work failed");
    const work = async (): Promise<void> => {
      await using session = await owner().agentSessions.create({ vaultId: "vlt_1", services: "all" });
      void session;
      throw failure;
    };
    await expect(work()).rejects.toBe(failure);
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions", "DELETE /v2/agent-sessions/ses_1"]);
  });
});

describe("agentSessions: list, get, rename, extend, services, end", () => {
  it("lists with its filters and walks every page", async () => {
    const calls = recordFetch(inOrder(page([details], "c2"), page([details], "c2"), page([details]), page([])));
    const sessions = owner().agentSessions;
    await sessions.list({ vault: "vlt_1", q: "box", service: "svc_1", status: "live", limit: 5 });
    const ids: string[] = [];
    for await (const session of sessions.iterate({ status: "ended" })) ids.push(session.id);
    expect(ids).toEqual(["ses_1", "ses_1"]);
    await sessions.list({ identity: "idn_1", status: "live" });
    expect(calls.map(line)).toEqual([
      "GET /v2/agent-sessions?vault=vlt_1&q=box&service=svc_1&status=live&limit=5",
      "GET /v2/agent-sessions?status=ended",
      "GET /v2/agent-sessions?status=ended&cursor=c2",
      // Only what one identity started.
      "GET /v2/agent-sessions?identity=idn_1&status=live",
    ]);
  });

  it("get answers one session as plain data, with no token", async () => {
    recordFetch(inOrder(jsonAnswer(200, details)));
    const session = await owner().agentSessions.get("ses_1");
    expect(session).toEqual(details);
    expect(session).not.toBeInstanceOf(AgentSession);
    expect("token" in session).toBe(false);
  });

  it("get answers a paused session as it is: not over, and its token does not work now", async () => {
    const paused = { ...details, status: "paused" as const };
    recordFetch(inOrder(jsonAnswer(200, paused)));
    const session = await owner().agentSessions.get("ses_1");
    expect(session.status).toBe("paused");
    expect(session.endedAt).toBeNull();
  });

  it("rename sends only the name", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(200, details)));
    await owner().agentSessions.rename("ses_1", { name: "nightly" });
    expect(calls.map(line)).toEqual(["PATCH /v2/agent-sessions/ses_1"]);
    expect(calls[0]?.body).toEqual({ name: "nightly" });
  });

  it("extend sends a new end: seconds from now, a moment, or none", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(200, details), jsonAnswer(200, details), jsonAnswer(200, details)));
    const sessions = owner().agentSessions;
    await sessions.extend("ses_1", { ttlSeconds: 7200 });
    await sessions.extend("ses_1", { expiresAt: "2026-12-24T00:00:00Z" });
    await sessions.extend("ses_1", { noExpiry: true });
    expect(calls.map((call) => `${line(call)} ${JSON.stringify(call.body)}`)).toEqual([
      'PATCH /v2/agent-sessions/ses_1 {"expiresIn":7200}',
      'PATCH /v2/agent-sessions/ses_1 {"expiresAt":"2026-12-24T00:00:00Z"}',
      'PATCH /v2/agent-sessions/ses_1 {"noExpiry":true}',
    ]);
  });

  it.each<[string, unknown]>([
    ["nothing", {}],
    ["two ends", { ttlSeconds: 600, noExpiry: true }],
    ["a ttlSeconds under 5 minutes", { ttlSeconds: 60 }],
  ])("extend refuses %s before any call", (_, input) => {
    const calls = recordFetch();
    expect(() => owner().agentSessions.extend("ses_1", JSON.parse(JSON.stringify(input)))).toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });

  it("says a name a live session has is taken: a 409 whose details[0].issue is name_taken", async () => {
    const message = "A live agent session in this vault already has this name.";
    const calls = recordFetch(() =>
      jsonAnswer(409, {
        error: { code: "conflict", message, details: [{ field: "name", issue: "name_taken", message }], requestId: "req_9" },
      }),
    );
    const error: unknown = await owner()
      .agentSessions.create({ vaultId: "vlt_1", services: ["svc_1"], name: "nightly" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OneCLIApiError);
    const refused = error as OneCLIApiError;
    expect(refused.statusCode).toBe(409);
    expect(refused.code).toBe("conflict");
    expect(refused.details[0]?.issue).toBe("name_taken");
    expect(refused.details).toEqual([{ field: "name", issue: "name_taken", message }]);
    // Asked once: a 409 on the first try is the answer.
    expect(calls).toHaveLength(1);
  });

  it("passes on the 409 of a session that is no longer live", async () => {
    recordFetch(() => jsonAnswer(409, errorBody("conflict", "This session has ended.")));
    await expect(owner().agentSessions.extend("ses_1", { ttlSeconds: 600 })).rejects.toMatchObject({
      statusCode: 409,
      code: "conflict",
    });
  });

  it("adds and removes one service, and ends a session", async () => {
    const calls = recordFetch(() => jsonAnswer(204, null));
    const sessions = owner().agentSessions;
    await expect(sessions.addService("ses_1", "svc_2")).resolves.toBeUndefined();
    await sessions.removeService("ses_1", "svc_2");
    await sessions.end("ses_1");
    await sessions.end("ses_1");
    expect(calls.map(line)).toEqual([
      "PUT /v2/agent-sessions/ses_1/services/svc_2",
      "DELETE /v2/agent-sessions/ses_1/services/svc_2",
      "DELETE /v2/agent-sessions/ses_1",
      "DELETE /v2/agent-sessions/ses_1",
    ]);
    expect(calls.every((call) => call.body === undefined)).toBe(true);
  });

  it("refuses an empty id before any call", () => {
    const calls = recordFetch();
    const sessions = owner().agentSessions;
    expect(() => sessions.get("")).toThrow("An id is required.");
    expect(() => sessions.end("..")).toThrow(OneCLIError);
    expect(() => sessions.addService("ses_1", "")).toThrow("An id is required.");
    expect(() => sessions.removeService("", "svc_1")).toThrow("An id is required.");
    expect(calls).toEqual([]);
  });
});

describe("accessRequests", () => {
  it("lists what waits, on every vault or on one, and walks every page", async () => {
    const calls = recordFetch(inOrder(page([accessRequest()]), page([accessRequest()], "c2"), page([])));
    const requests = owner().accessRequests;
    await expect(requests.list({ vault: "vlt_1", limit: 5 })).resolves.toEqual({ data: [accessRequest()], nextCursor: null });
    const ids: string[] = [];
    for await (const request of requests.iterate()) ids.push(request.id);
    expect(ids).toEqual(["req_1"]);
    expect(calls.map(line)).toEqual([
      "GET /v2/access-requests?vault=vlt_1&limit=5",
      "GET /v2/access-requests",
      "GET /v2/access-requests?cursor=c2",
    ]);
  });

  it("get reads one", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(200, accessRequest())));
    await expect(owner().accessRequests.get("req_1")).resolves.toEqual(accessRequest());
    expect(calls.map(line)).toEqual(["GET /v2/access-requests/req_1"]);
  });

  it("allow and deny send the decision, and allow may name the service that was added", async () => {
    const allowed = accessRequest({ status: "allowed", decidedAt: "2026-12-07T12:05:00.000Z" });
    const calls = recordFetch(() => jsonAnswer(200, allowed));
    const requests = owner().accessRequests;
    await expect(requests.allow("req_1")).resolves.toEqual(allowed);
    await requests.allow("req_1", { serviceId: "svc_9" });
    await requests.deny("req_1");
    expect(calls.map((call) => `${line(call)} ${JSON.stringify(call.body)}`)).toEqual([
      'PATCH /v2/access-requests/req_1 {"decision":"allow"}',
      'PATCH /v2/access-requests/req_1 {"decision":"allow","serviceId":"svc_9"}',
      'PATCH /v2/access-requests/req_1 {"decision":"deny"}',
    ]);
  });

  it("passes on the 409 of a request that was already answered, and the 403 of a key without approve", async () => {
    recordFetch(inOrder(jsonAnswer(409, errorBody("conflict")), jsonAnswer(403, errorBody("forbidden"))));
    await expect(owner().accessRequests.allow("req_1")).rejects.toMatchObject({ statusCode: 409 });
    await expect(owner().accessRequests.list()).rejects.toMatchObject({ statusCode: 403, code: "forbidden" });
  });

  it("refuses an empty id before any call", () => {
    const calls = recordFetch();
    expect(() => owner().accessRequests.allow("")).toThrow("An id is required.");
    expect(() => owner().accessRequests.deny("")).toThrow("An id is required.");
    expect(calls).toEqual([]);
  });
});

describe("a vault by name", () => {
  it("getByName finds the one vault with exactly that name", async () => {
    const calls = recordFetch(
      inOrder(page([vault("vlt_9", "Production EU"), vault("vlt_1", "Production"), vault("vlt_8", "production")])),
    );
    expect((await owner().vaults.getByName("Production")).id).toBe("vlt_1");
    expect(calls.map(line)).toEqual(["GET /v2/vaults?q=Production&limit=100"]);
  });

  it("reads every page before it answers", async () => {
    const calls = recordFetch(
      inOrder(page([vault("vlt_9", "Production EU")], "c2"), page([vault("vlt_1", "Production")])),
    );
    expect((await owner().vaults.getByName(" Production ")).id).toBe("vlt_1");
    expect(calls.map(line)).toEqual([
      "GET /v2/vaults?q=Production&limit=100",
      "GET /v2/vaults?q=Production&limit=100&cursor=c2",
    ]);
  });

  it("says so when no vault has the name", async () => {
    recordFetch(inOrder(page([vault("vlt_9", "Production EU")])));
    await expect(owner().vaults.getByName("Production")).rejects.toThrow(
      'No vault is named "Production". The name must match exactly, capital letters too.',
    );
  });

  it("lists the ids when more than one vault has the name, on any page", async () => {
    recordFetch(inOrder(page([vault("vlt_1", "Production")], "c2"), page([vault("vlt_2", "Production")])));
    await expect(owner().vaults.getByName("Production")).rejects.toThrow(
      '2 vaults are named "Production": vlt_1, vlt_2. Use a vault\'s id instead.',
    );
  });

  it.each(["", "   "])("refuses the name %j before any call", async (name) => {
    const calls = recordFetch();
    await expect(owner().vaults.getByName(name)).rejects.toThrow("A vault name is required.");
    expect(calls).toEqual([]);
  });
});

describe("the client's retry options", () => {
  const busy = (): Response =>
    jsonAnswer(503, { error: { code: "unavailable", message: "Not now.", details: [], requestId: null } });

  beforeEach(() => {
    // No wait between tries.
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  it("tries a read again by default: two more tries", async () => {
    const calls = recordFetch(inOrder(busy(), busy(), page([])));
    await owner().vaults.list();
    expect(calls).toHaveLength(3);
  });

  it("maxRetries: 0 on the client turns that off", async () => {
    const calls = recordFetch(inOrder(busy()));
    await expect(owner({ maxRetries: 0 }).vaults.list()).rejects.toMatchObject({ statusCode: 503 });
    expect(calls).toHaveLength(1);
  });

  it("maxRetries on one call wins over the client's", async () => {
    const calls = recordFetch(inOrder(busy(), page([])));
    await owner({ maxRetries: 0 }).vaults.list({}, { maxRetries: 1 });
    expect(calls).toHaveLength(2);
  });

  it.each([-1, 1.5, 11, Number.NaN])("refuses maxRetries %s when the client is made", (maxRetries) => {
    expect(() => owner({ maxRetries })).toThrow("maxRetries must be a whole number from 0 to 10.");
    expect(() => OneCLI.agentSession({ token: TOKEN, url: URL_, maxRetries })).toThrow(/maxRetries/);
  });

  it("a create that takes a key gets one from the SDK, the same on every try", async () => {
    const calls = recordFetch(inOrder(busy(), jsonAnswer(201, vault("vlt_1", "Prod"))));
    await owner().vaults.create({ name: "Prod" });
    const keys = calls.map((call) => call.headers["idempotency-key"]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("a caller's own idempotencyKey is the one sent", async () => {
    const calls = recordFetch(inOrder(busy(), jsonAnswer(201, vault("vlt_1", "Prod"))));
    await owner().vaults.create({ name: "Prod" }, { idempotencyKey: "mine" });
    expect(calls.map((call) => call.headers["idempotency-key"])).toEqual(["mine", "mine"]);
  });

  it.each<[string, unknown]>([
    ["an empty one", ""],
    ["one with a space", "two words"],
    ["one with a line break", "a\nb"],
    ["one with a letter outside ASCII", "clé"],
    ["one of 256 characters", "k".repeat(256)],
    ["one that is not text", null],
    ["a number", 7],
  ])("refuses an idempotencyKey that is %s, before any call", async (_, idempotencyKey) => {
    const calls = recordFetch();
    // As plain JavaScript could pass it, past the type checker.
    const options: { idempotencyKey?: string } = JSON.parse(JSON.stringify({ idempotencyKey }));
    const error = await owner()
      .vaults.create({ name: "Prod" }, options)
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: "idempotencyKey must be 1 to 255 letters, digits or signs, with no space." });
    expect(calls).toEqual([]);
  });

  it("takes an idempotencyKey of 255 visible characters", async () => {
    const key = "k".repeat(255);
    const calls = recordFetch(inOrder(jsonAnswer(201, vault("vlt_1", "Prod"))));
    await owner().vaults.create({ name: "Prod" }, { idempotencyKey: key });
    expect(calls[0]?.headers["idempotency-key"]).toBe(key);
  });

  it("a signal on one call stops it before anything is sent", async () => {
    const calls = recordFetch();
    await expect(owner().vaults.list({}, { signal: AbortSignal.abort() })).rejects.toThrow(
      "The request to api.test was cancelled.",
    );
    await expect(owner().agentSessions.create({ vaultId: "vlt_1", services: "all" }, { signal: AbortSignal.abort() })).rejects.toThrow(
      "The request to api.test was cancelled.",
    );
    expect(calls).toEqual([]);
  });

  it("onResponse hears of every answer with its request id, and never a secret", async () => {
    const seen: ResponseInfo[] = [];
    recordFetch(
      inOrder(
        jsonAnswer(503, { error: { code: "unavailable", message: "Not now.", details: [], requestId: "req_1" } }, { "x-request-id": "req_1" }),
        jsonAnswer(201, started, { "x-request-id": "req_2" }),
      ),
    );
    const oc = owner({ onResponse: (info) => seen.push(info) });
    await expect(oc.vaults.get("vlt_1", { maxRetries: 0 })).rejects.toMatchObject({ requestId: "req_1" });
    await oc.agentSessions.create({ vaultId: "vlt_1", services: "all" });
    expect(seen.map((info) => [info.method, info.path, info.status, info.requestId, info.attempt])).toEqual([
      ["GET", "/v2/vaults/vlt_1", 503, "req_1", 1],
      ["POST", "/v2/agent-sessions", 201, "req_2", 1],
    ]);
    for (const info of seen) {
      expect(Object.keys(info).sort()).toEqual(["attempt", "durationMs", "method", "path", "requestId", "status"]);
    }
    expect(JSON.stringify(seen)).not.toContain(KEY);
    expect(JSON.stringify(seen)).not.toContain(TOKEN);
  });

  it("refuses an onResponse that is not a function", () => {
    const loose: OneCLIOptions = JSON.parse('{"onResponse":"log"}');
    expect(() => owner(loose)).toThrow("onResponse must be a function.");
  });
});
