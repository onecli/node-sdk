// The session's own part, OneCLI.agentSession(): what an agent does with its
// session's token. Through the public client against a fetch stub.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OneCLI, OneCLIApiError, OneCLIError, SandboxSession } from "../src/index.js";
import { jsonAnswer, recordFetch, type RecordedCall } from "./helpers/record.js";
import { accessRequest, errorBody, sessionSelf, tokenOf } from "./helpers/session.js";

const URL_ = "https://api.test";
const TOKEN = tokenOf("heldtoken0123456789");
const self = sessionSelf();

const me = (options: { url?: string; maxRetries?: number } = {}) =>
  OneCLI.agentSession({ token: TOKEN, url: URL_, ...options });

const lines = (calls: RecordedCall[]): string[] => calls.map((c) => `${c.method} ${c.path}`);
const caught = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "no error",
    (e: unknown) => e,
  );

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_TOKEN", "ONECLI_AGENT_CREDENTIAL", "ONECLI_API_HOST"]) {
    vi.stubEnv(v, "");
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the token", () => {
  it("comes from the options, or from ONECLI_AGENT_TOKEN", async () => {
    vi.stubEnv("ONECLI_AGENT_TOKEN", TOKEN);
    const calls = recordFetch(() => jsonAnswer(200, self));
    await OneCLI.agentSession({ url: URL_ }).status();
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("is never read from the old variable", () => {
    vi.stubEnv("ONECLI_AGENT_CREDENTIAL", TOKEN);
    expect(() => OneCLI.agentSession({ url: URL_ })).toThrow("set ONECLI_AGENT_TOKEN");
  });

  it.each([
    ["a managing key", ["oc", "key", "abcdefgh"].join("_")],
    ["a poll token", ["oc", "poll", "abcdefgh"].join("_")],
    ["a token with a space", `${TOKEN} x`],
  ])("refuses %s before any call, and keeps it out of the error", (_, token) => {
    const error: unknown = (() => {
      try {
        return OneCLI.agentSession({ token, url: URL_ });
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).not.toContain("abcdefgh");
    expect(String(error)).not.toContain(TOKEN);
  });

  it("never shows from the part itself", () => {
    const part = me();
    for (const shown of [JSON.stringify(part), inspect(part, { showHidden: true, depth: null }), String(part)]) {
      expect(shown).not.toContain(TOKEN);
    }
    expect(JSON.parse(JSON.stringify(part))).toEqual({ part: "agentSession", url: URL_ });
  });
});

describe("status and services", () => {
  it("read the session's own routes with its token", async () => {
    const calls = recordFetch((call) =>
      call.path.endsWith("/services") ? jsonAnswer(200, { data: [], nextCursor: null }) : jsonAnswer(200, self),
    );
    await expect(me().status()).resolves.toEqual(self);
    await expect(me().services({ limit: 5, cursor: "c1" })).resolves.toEqual({ data: [], nextCursor: null });
    expect(lines(calls)).toEqual(["GET /v2/agent-sessions/me", "GET /v2/agent-sessions/me/services"]);
    expect(calls[1]?.query).toEqual({ limit: "5", cursor: "c1" });
    expect(calls.every((c) => c.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("iterateServices walks every page", async () => {
    const calls = recordFetch((call) =>
      jsonAnswer(200, call.query.cursor ? { data: [{ id: "b" }], nextCursor: null } : { data: [{ id: "a" }], nextCursor: "c2" }),
    );
    const ids: string[] = [];
    for await (const service of me().iterateServices()) ids.push(service.id);
    expect(ids).toEqual(["a", "b"]);
    expect(calls).toHaveLength(2);
  });

  it("has no owner calls", () => {
    const part = me();
    for (const name of ["vaults", "agentSessions", "accessRequests", "keys"]) {
      expect(name in part).toBe(false);
    }
  });
});

describe("check", () => {
  it("posts the call and answers the decision, with the service by its id", async () => {
    const answer = { decision: "no_service", service: { id: "svc_2" }, rule: null, reason: "Not in this session.", code: "not_in_session" };
    const calls = recordFetch(() => jsonAnswer(200, answer));
    await expect(me().check("get", "https://api.github.com/user")).resolves.toEqual(answer);
    expect(lines(calls)).toEqual(["POST /v2/agent-sessions/me/check"]);
    expect(calls[0]?.body).toEqual({ method: "GET", url: "https://api.github.com/user" });
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("maps a 503 to unknown", async () => {
    recordFetch(() => jsonAnswer(503, errorBody("unavailable", "The gateway cannot tell now.")));
    await expect(me().check("GET", "https://api.github.com/user")).resolves.toEqual({
      decision: "unknown",
      reason: "The gateway cannot tell now.",
    });
  });

  it("refuses a bad method or url before any call", async () => {
    const calls = recordFetch();
    await expect(me().check("GET 1", "https://x.test")).rejects.toThrow(OneCLIError);
    await expect(me().check("GET", "ftp://x.test")).rejects.toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });
});

describe("request", () => {
  it("asks for a service by id, app or host, and answers the request with the link for a person", async () => {
    const calls = recordFetch(() => jsonAnswer(201, accessRequest()));
    const asked = await me().request({ service: " github ", reason: "to open the pull request" });
    expect(asked).toEqual(accessRequest());
    expect(asked.url).toBe("https://app.test/v/vlt_1?request=req_1");
    expect(lines(calls)).toEqual(["POST /v2/access-requests"]);
    expect(calls[0]?.body).toEqual({ service: "github", reason: "to open the pull request" });
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("asks for more time", async () => {
    const calls = recordFetch(() => jsonAnswer(201, accessRequest({ kind: "time", service: null, moreSeconds: 3600 })));
    const asked = await me().request({ moreSeconds: 3600 });
    expect(asked.kind).toBe("time");
    expect(calls[0]?.body).toEqual({ moreSeconds: 3600 });
  });

  it("answers the first request when the same thing is asked again (200)", async () => {
    recordFetch(() => jsonAnswer(200, accessRequest()));
    await expect(me().request({ service: "github" })).resolves.toMatchObject({ id: "req_1", status: "pending" });
  });

  it("sends no Idempotency-Key: the server refuses one here", async () => {
    const calls = recordFetch(() => jsonAnswer(201, accessRequest()));
    await me().request({ service: "github" });
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ["nothing", {}],
    ["both a service and more time", { service: "github", moreSeconds: 600 }],
    ["an empty service", { service: "  " }],
    ["a service that is too long", { service: "a".repeat(256) }],
    ["under a minute", { moreSeconds: 59 }],
    ["over 90 days", { moreSeconds: 7_776_001 }],
    ["half a second", { moreSeconds: 60.5 }],
    ["an empty reason", { service: "github", reason: "" }],
    ["a reason that is too long", { service: "github", reason: "a".repeat(501) }],
  ])("refuses %s before any call", (_, ask) => {
    const calls = recordFetch();
    expect(() => me().request(JSON.parse(JSON.stringify(ask)))).toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });

  it("can never give itself a service: the part has no call that adds one", () => {
    const part = me();
    for (const name of ["addService", "extend", "allow", "create"]) expect(name in part).toBe(false);
  });
});

describe("getRequest and waitForRequest", () => {
  const fakeTime = (): void => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  };

  it("getRequest reads one request with the session's token", async () => {
    const calls = recordFetch(() => jsonAnswer(200, accessRequest({ status: "allowed" })));
    await expect(me().getRequest("req_1")).resolves.toMatchObject({ status: "allowed" });
    expect(lines(calls)).toEqual(["GET /v2/access-requests/req_1"]);
  });

  it("answers at once when a person already answered", async () => {
    const calls = recordFetch(() => jsonAnswer(200, accessRequest({ status: "denied" })));
    await expect(me().waitForRequest("req_1")).resolves.toMatchObject({ status: "denied" });
    expect(calls).toHaveLength(1);
  });

  it("reads every 3 seconds until a person answers", async () => {
    fakeTime();
    let reads = 0;
    const calls = recordFetch(() => {
      reads += 1;
      return jsonAnswer(200, accessRequest({ status: reads < 3 ? "pending" : "allowed" }));
    });
    const waited = me().waitForRequest("req_1");
    await vi.advanceTimersByTimeAsync(2_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(waited).resolves.toMatchObject({ status: "allowed" });
    expect(calls).toHaveLength(3);
  });

  it.each(["denied", "expired"] as const)("answers a %s request as data, never as an error", async (status) => {
    recordFetch(() => jsonAnswer(200, accessRequest({ status })));
    await expect(me().waitForRequest("req_1")).resolves.toMatchObject({ status });
  });

  it("waits 15 minutes by default, then answers the request still pending", async () => {
    fakeTime();
    const calls = recordFetch(() => jsonAnswer(200, accessRequest()));
    const waited = me().waitForRequest("req_1");
    let done = false;
    void waited.then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(waited).resolves.toMatchObject({ status: "pending" });
    expect(calls.length).toBeGreaterThan(290);
  });

  it("takes its own timeoutSeconds, and 0 reads once", async () => {
    fakeTime();
    const calls = recordFetch(() => jsonAnswer(200, accessRequest()));
    const waited = me().waitForRequest("req_1", { timeoutSeconds: 5 });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(waited).resolves.toMatchObject({ status: "pending" });
    expect(calls).toHaveLength(3);
    await expect(me().waitForRequest("req_1", { timeoutSeconds: 0 })).resolves.toMatchObject({ status: "pending" });
    expect(calls).toHaveLength(4);
  });

  it("waits as long as the server says after a 429, and goes on", async () => {
    fakeTime();
    let reads = 0;
    const calls = recordFetch(() => {
      reads += 1;
      return reads === 1
        ? jsonAnswer(429, errorBody("rate_limited"), { "retry-after": "20" })
        : jsonAnswer(200, accessRequest({ status: "allowed" }));
    });
    const waited = me({ maxRetries: 0 }).waitForRequest("req_1");
    await vi.advanceTimersByTimeAsync(19_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(waited).resolves.toMatchObject({ status: "allowed" });
  });

  it("passes any other failure on: a request that is not this session's is 404", async () => {
    recordFetch(() => jsonAnswer(404, errorBody("not_found")));
    const error = await caught(me().waitForRequest("req_9"));
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 404 });
  });

  it("stops at once when the signal aborts", async () => {
    fakeTime();
    recordFetch(() => jsonAnswer(200, accessRequest()));
    const controller = new AbortController();
    const waited = caught(me().waitForRequest("req_1", { signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain("cancelled");
  });

  it("refuses a bad timeoutSeconds or id before any call", async () => {
    const calls = recordFetch();
    await expect(me().waitForRequest("req_1", { timeoutSeconds: -1 })).rejects.toThrow(OneCLIError);
    await expect(me().waitForRequest("req_1", { timeoutSeconds: Number.NaN })).rejects.toThrow(OneCLIError);
    await expect(me().waitForRequest("")).rejects.toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });
});

describe("end", () => {
  it("ends the session with its own token", async () => {
    const calls = recordFetch(() => jsonAnswer(204, null));
    await me().end();
    expect(lines(calls)).toEqual(["DELETE /v2/agent-sessions/me"]);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("twice is fine: one call", async () => {
    const calls = recordFetch(() => jsonAnswer(204, null));
    const part = me();
    await Promise.all([part.end(), part.end()]);
    await part.end();
    expect(calls).toHaveLength(1);
  });

  it("counts a 401 session_over as done: the token stopped, so the session is over", async () => {
    recordFetch(() => jsonAnswer(401, errorBody("session_over")));
    await expect(me().end()).resolves.toBeUndefined();
  });

  const UNKNOWN = "The server does not know this token, so the SDK cannot tell that the session ended.";

  it("does not count a 401 unauthenticated as done: a wrong address answers that while the session lives on", async () => {
    recordFetch(() => jsonAnswer(401, errorBody("unauthenticated")));
    const part = me();
    const error = await part.end().then(
      () => "no error",
      (e: unknown) => e,
    );
    // The server's error, with its fields, and the sentence after its words.
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 401, code: "unauthenticated" });
    expect((error as OneCLIApiError).reason.endsWith(` ${UNKNOWN}`)).toBe(true);
    expect((error as OneCLIApiError).reason.length).toBeGreaterThan(UNKNOWN.length + 1);
    // Not remembered as done: the next end() asks again.
    await expect(part.end()).rejects.toThrow(UNKNOWN);
  });

  it("does not count a 401 with no OneCLI code as done: a proxy's own answer", async () => {
    recordFetch(() => new Response("<html>401</html>", { status: 401, headers: { "content-type": "text/html" } }));
    const error = await me()
      .end()
      .then(
        () => "no error",
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 401, code: "unknown" });
    expect((error as OneCLIApiError).reason).toBe(`OneCLI returned 401 ${UNKNOWN}`);
  });

  it.each([403, 404, 500])("passes a %s on as it is", async (status) => {
    recordFetch(() => jsonAnswer(status, errorBody("some_code")));
    await expect(me({ maxRetries: 0 }).end()).rejects.toMatchObject({ statusCode: status, code: "some_code" });
  });

  it("does not count a paused session as ended: it is not over, and the 401 is passed on", async () => {
    recordFetch(() => jsonAnswer(401, errorBody("session_paused")));
    const part = me();
    await expect(part.end()).rejects.toMatchObject({ statusCode: 401, code: "session_paused" });
    // Not remembered as done: the next end() asks again.
    await expect(part.end()).rejects.toMatchObject({ code: "session_paused" });
  });

  it("is done when the first try ended it and its answer was lost", async () => {
    let tries = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      tries += 1;
      if (tries === 1) throw new TypeError("fetch failed");
      // What the API tells an ended session's own token.
      return jsonAnswer(401, errorBody("session_over"));
    });
    await expect(me().end()).resolves.toBeUndefined();
    expect(tries).toBe(2);
  });

  it("passes any other failure on, and the next call tries again", async () => {
    let tries = 0;
    const calls = recordFetch(() => {
      tries += 1;
      return tries === 1 ? jsonAnswer(500, errorBody("internal")) : jsonAnswer(204, null);
    });
    const part = me();
    await expect(part.end()).rejects.toMatchObject({ statusCode: 500 });
    await part.end();
    expect(calls).toHaveLength(2);
  });
});

describe("sandbox, for a token you hold", () => {
  it("makes one call and answers the session with everything the sandbox needs", async () => {
    const calls = recordFetch(() => jsonAnswer(200, self));
    const session = await me().sandbox();
    expect(lines(calls)).toEqual(["GET /v2/agent-sessions/me"]);
    expect(session).toBeInstanceOf(SandboxSession);
    expect(session).toMatchObject({
      id: "ses_1",
      name: "research-bot",
      vaultId: "vlt_1",
      expiresAt: "2026-12-07T13:00:00.000Z",
      gateway: { address: "gw.test:443", scheme: "https" },
    });
    expect(session.token).toBe(TOKEN);
    expect(session.env).toMatchObject({
      ONECLI_AGENT_TOKEN: TOKEN,
      ONECLI_AGENT_SESSION_ID: "ses_1",
      ONECLI_VAULT_ID: "vlt_1",
      ONECLI_API_HOST: URL_,
      HTTPS_PROXY: `https://x:${TOKEN}@gw.test:443`,
      NODE_EXTRA_CA_CERTS: "/tmp/onecli/gateway-ca.pem",
      SSL_CERT_FILE: "/tmp/onecli/ca-bundle.pem",
    });
    expect(session.setupCommand).toContain("/v1/install/connect");
    expect(session.setupCommand).not.toContain(TOKEN);
    expect(session.allowHosts).toEqual(["gw.test", "api.test"]);
    expect(session.baseUrl("api.example.com")).toBe("https://gw.test/r/api.example.com");
  });

  it("does not count a paused session as ended: its end() passes the 401 session_paused on as it came", async () => {
    const calls = recordFetch((call) =>
      call.method === "DELETE" ? jsonAnswer(401, errorBody("session_paused", "This agent session is paused.")) : jsonAnswer(200, self),
    );
    const session = await me().sandbox();
    const error: unknown = await session.end().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OneCLIApiError);
    const paused = error as OneCLIApiError;
    expect(paused).toMatchObject({ statusCode: 401, code: "session_paused" });
    // The server's own words, with nothing about an unknown token after them.
    expect(paused.reason).toBe("This agent session is paused.");
    // Not remembered as done: the next end() asks again.
    await expect(session.end()).rejects.toMatchObject({ code: "session_paused" });
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.path)).toEqual([
      "/v2/agent-sessions/me",
      "/v2/agent-sessions/me",
    ]);
  });

  it("puts the certificate files in the home it is given", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const session = await me().sandbox({ home: "/home/user/.onecli/" });
    expect(session.env.ONECLI_HOME).toBe("/home/user/.onecli");
    expect(session.env.NODE_EXTRA_CA_CERTS).toBe("/home/user/.onecli/gateway-ca.pem");
  });

  it("uses ONECLI_API_HOST for the API, the way a sandbox that ran onecli connect has it", async () => {
    vi.stubEnv("ONECLI_API_HOST", "https://host.test");
    vi.stubEnv("ONECLI_AGENT_TOKEN", TOKEN);
    const calls = recordFetch(() => jsonAnswer(200, self));
    const session = await OneCLI.agentSession().sandbox();
    expect(calls).toHaveLength(1);
    expect(session.env.ONECLI_API_HOST).toBe("https://host.test");
    expect(session.allowHosts).toEqual(["gw.test", "host.test"]);
  });

  it("refuses a bad home before any call", async () => {
    const calls = recordFetch(() => jsonAnswer(200, self));
    await expect(me().sandbox({ home: "tmp" })).rejects.toThrow(OneCLIError);
    await expect(me().sandbox({ home: "/" })).rejects.toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no gateway", { gateway: undefined }],
    ["a gateway that is not http or https", { gateway: { address: "gw.test:443", scheme: "ftp" } }],
    ["a gateway address with a space", { gateway: { address: "gw test:443", scheme: "https" } }],
    ["a session id that is not safe in a shell", { id: "ses_1; rm -rf /" }],
    ["no vault", { vault: undefined }],
    ["a vault id that is not safe in a shell", { vault: { id: "$(id)", name: "x" } }],
  ])("fails at the call when the server's answer has %s", async (_, change) => {
    recordFetch(() => jsonAnswer(200, { ...self, ...change }));
    const error = await caught(me().sandbox());
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).not.toContain(TOKEN);
  });

  it("passes the server's refusal on, with the token kept out of it", async () => {
    recordFetch(() => jsonAnswer(401, errorBody("unauthenticated", `bad ${TOKEN}`)));
    const error = await caught(me({ maxRetries: 0 }).sandbox());
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 401, code: "unauthenticated" });
    expect(String(error)).not.toContain(TOKEN);
  });

  it("takes the call's options: a signal stops it", async () => {
    recordFetch(() => jsonAnswer(200, self));
    await expect(me().sandbox({ signal: AbortSignal.abort() })).rejects.toThrow("cancelled");
  });

  it("never shows the token by accident", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const session = await me().sandbox();
    for (const shown of [
      JSON.stringify(session),
      inspect(session, { showHidden: true, depth: null, getters: true }),
      inspect(session, { customInspect: false, showHidden: true }),
      String(session),
      JSON.stringify({ ...session }),
      JSON.stringify(Object.entries(session)),
    ]) {
      expect(shown).not.toContain(TOKEN);
    }
    expect(JSON.parse(JSON.stringify(session))).toEqual({
      id: "ses_1",
      name: "research-bot",
      vaultId: "vlt_1",
      expiresAt: "2026-12-07T13:00:00.000Z",
      gateway: { address: "gw.test:443", scheme: "https" },
      token: "[redacted]",
    });
    expect(String(session)).toBe("SandboxSession(ses_1)");
  });

  it("can end the session with its own token, and does not end it by leaving a scope", async () => {
    const calls = recordFetch((call) => (call.method === "DELETE" ? jsonAnswer(204, null) : jsonAnswer(200, self)));
    const session = await me().sandbox();
    expect(Symbol.asyncDispose in session).toBe(false);
    await session.end();
    await session.end();
    expect(lines(calls)).toEqual(["GET /v2/agent-sessions/me", "DELETE /v2/agent-sessions/me"]);
  });

  it("hands out a copy of env each time", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const session = await me().sandbox();
    const first = session.env;
    first.HTTPS_PROXY = "changed";
    expect(session.env.HTTPS_PROXY).toBe(`https://x:${TOKEN}@gw.test:443`);
    expect(Object.isFrozen(session.gateway)).toBe(true);
  });
});
