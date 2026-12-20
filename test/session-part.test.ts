// The session's own part, OneCLI.agentSession(): what an agent does with its
// session's token. Through the public client against a fetch stub.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OneCLI, OneCLIApiError, OneCLIError, SandboxSession } from "../src/index.js";
import { jsonAnswer, recordFetch, type RecordedCall } from "./helpers/record.js";
import { errorBody, sessionSelf, tokenOf } from "./helpers/session.js";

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
    ["a directory sync token", ["oc", "scim", "abcdefgh"].join("_")],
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
    for (const name of ["vaults", "agentSessions", "keys"]) {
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

  it("sends serviceId only when given", async () => {
    const calls = recordFetch(() => jsonAnswer(200, { decision: "allowed" }));
    await me().check("GET", "https://api.github.com/user", { serviceId: "svc_1" });
    expect(calls[0]?.body).toEqual({ method: "GET", url: "https://api.github.com/user", serviceId: "svc_1" });
  });

  it("refuses a serviceId that is empty or longer than 64 characters before any call", async () => {
    const calls = recordFetch();
    await expect(me().check("GET", "https://x.test", { serviceId: "" })).rejects.toThrow(OneCLIError);
    await expect(me().check("GET", "https://x.test", { serviceId: "s".repeat(65) })).rejects.toThrow(OneCLIError);
    expect(calls).toEqual([]);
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

describe("what a session cannot do", () => {
  it("can never give itself a service: the part has no call that adds one", () => {
    const part = me();
    for (const name of ["addService", "extend", "allow", "create"]) expect(name in part).toBe(false);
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
