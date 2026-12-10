// OneCLI.requestSession and AgentSessionRequest#wait, through the public client against a
// fetch stub, with the clock and the waits faked.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSession, AgentSessionRequest, OneCLI, OneCLIApiError, OneCLIError } from "../src/index.js";
import { jsonAnswer, recordFetch, type Answer, type RecordedCall } from "./helpers/record.js";
import { startedSession } from "./helpers/session.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const POLL = ["oc", "poll", "requesttest0123456789"].join("_");
const TOKEN = ["oc", "agent", "requesttest0123456789"].join("_");

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const ahead = (seconds: number): string => new Date(NOW + seconds * 1000).toISOString();

const started = {
  id: "asr_1",
  userCode: "BCDF-GHJK",
  verificationUrl: "https://app.test/connect",
  pollToken: POLL,
  expiresAt: ahead(15 * 60),
  interval: 5,
};

const collected = startedSession(TOKEN, {
  name: "research-bot",
  runtime: "linux",
  provider: null,
  expiresAt: null,
  startedBy: { via: "request", person: "Dana", keyName: null, yourKey: null, identity: null },
  gateway: { address: "gw.test:443", scheme: "https" },
});

const apiError = (status: number, code: string, headers: Record<string, string> = {}): Response =>
  jsonAnswer(status, { error: { code, message: `${code} happened`, details: [], requestId: null } }, headers);
const pending = (): Response => apiError(400, "authorization_pending");

const line = (call: RecordedCall): string => `${call.method} ${call.path}`;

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

/** The seconds since the start at which each poll was sent. */
const pollTimes = (times: number[]): Answer => (call) => {
  times.push((Date.now() - NOW) / 1000);
  return call.path.endsWith("/token") ? pending() : jsonAnswer(201, started);
};

const askForSession = (): Promise<AgentSessionRequest> =>
  OneCLI.requestSession({ name: "research-bot", runtime: "linux", kind: "claude" }, { url: URL_ });

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_TOKEN", "ONECLI_API_HOST"]) vi.stubEnv(v, "");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("OneCLI.requestSession", () => {
  it("starts a request with no key, and answers what to show the person", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    const request = await askForSession();
    expect(request).toBeInstanceOf(AgentSessionRequest);
    expect(request).toMatchObject({
      id: "asr_1",
      userCode: "BCDF-GHJK",
      verificationUrl: "https://app.test/connect",
      expiresAt: started.expiresAt,
      interval: 5,
    });
    expect(calls.map(line)).toEqual(["POST /v2/agent-session-requests"]);
    expect(calls[0]?.body).toEqual({ name: "research-bot", runtime: "linux", kind: "claude" });
    expect(calls[0]?.headers.authorization).toBeUndefined();
    // The server refuses a key on this call.
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("sends only the words the request takes, never home", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    await OneCLI.requestSession({ home: "/srv/onecli" }, { url: URL_ });
    expect(calls[0]?.body).toEqual({});
  });

  it.each([
    ["the url option", { url: "https://given.test" }, {}, "https://given.test"],
    ["ONECLI_URL", {}, { ONECLI_URL: "https://url.test" }, "https://url.test"],
    ["ONECLI_API_HOST", {}, { ONECLI_API_HOST: "https://host.test" }, "https://host.test"],
    ["the hosted API", {}, {}, "https://api.onecli.sh"],
  ])("goes to %s", async (_, options, envs, origin) => {
    for (const [name, value] of Object.entries(envs)) vi.stubEnv(name, value);
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      urls.push(String(input));
      return jsonAnswer(201, started);
    });
    await OneCLI.requestSession({}, options);
    expect(urls).toEqual([`${origin}/v2/agent-session-requests`]);
  });

  it("refuses a bad home before any call", async () => {
    const calls = recordFetch();
    await expect(OneCLI.requestSession({ home: "relative/dir" }, { url: URL_ })).rejects.toThrow(OneCLIError);
    await expect(OneCLI.requestSession({ home: "/tmp/../etc" }, { url: URL_ })).rejects.toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });

  it("is tried again when the server was too busy (429), and never after a 503", async () => {
    const busy = recordFetch(inOrder(apiError(429, "rate_limited", { "retry-after": "1" }), jsonAnswer(201, started)));
    const request = askForSession();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(request).resolves.toBeInstanceOf(AgentSessionRequest);
    expect(busy).toHaveLength(2);
    vi.restoreAllMocks();

    const down = recordFetch(inOrder(apiError(503, "unavailable")));
    await expect(askForSession()).rejects.toMatchObject({ statusCode: 503 });
    expect(down).toHaveLength(1);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no poll token", { pollToken: undefined }],
    ["an id that is not safe in a path", { id: "../agent-sessions" }],
    ["a user code with a control character", { userCode: "BCDF\u001b[2J" }],
    ["a link that is not http or https", { verificationUrl: "javascript:alert(1)" }],
    ["a link with a password in it", { verificationUrl: "https://user:pass@app.test/connect" }],
    ["a link with a line break in it", { verificationUrl: "https://app.test/connect\nRun this" }],
    ["no end time", { expiresAt: "" }],
  ])("refuses an answer with %s", async (_, change) => {
    recordFetch(inOrder(jsonAnswer(201, { ...started, ...change })));
    const error = await caught(askForSession());
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).not.toContain(POLL);
  });

  it.each([0, 0.5, -3, Number.NaN, "5", undefined])("polls every 5 seconds when the server's interval is %s", async (interval) => {
    recordFetch(inOrder(jsonAnswer(201, { ...started, interval })));
    expect((await askForSession()).interval).toBe(5);
  });
});

describe("the poll token never shows", () => {
  it.each<[string, (request: AgentSessionRequest) => string]>([
    ["JSON.stringify", (s) => JSON.stringify(s)],
    ["util.inspect", (s) => inspect(s, { showHidden: true, depth: null, getters: true })],
    ["util.inspect without the printer", (s) => inspect(s, { customInspect: false, showHidden: true })],
    ["String()", (s) => String(s)],
    ["a spread", (s) => JSON.stringify({ ...s })],
    ["Object.entries", (s) => JSON.stringify(Object.entries(s))],
  ])("in %s", async (_, show) => {
    recordFetch(inOrder(jsonAnswer(201, started)));
    const shown = show(await askForSession());
    expect(shown).not.toContain(POLL);
    expect(shown).not.toContain("requesttest");
  });

  it("JSON shows what to show the person", async () => {
    recordFetch(inOrder(jsonAnswer(201, started)));
    const { pollToken: _never, ...shown } = started;
    void _never;
    expect(JSON.parse(JSON.stringify(await askForSession()))).toEqual(shown);
  });

  it("nor in an error that quotes it back", async () => {
    const echo = jsonAnswer(400, {
      error: { code: "bad_request", message: `pollToken ${POLL} is wrong`, details: [], requestId: null },
    });
    recordFetch(inOrder(jsonAnswer(201, started), echo));
    const request = await askForSession();
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(String(error)).not.toContain(POLL);
    expect(JSON.stringify(error)).not.toContain(POLL);
  });
});

describe("an answer that never came", () => {
  const lost = (): never => {
    throw new TypeError("fetch failed");
  };

  it("a request: says one may have started, and that nothing starts without a person", async () => {
    const calls = recordFetch(lost);
    const error = await caught(askForSession());
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).not.toBeInstanceOf(OneCLIApiError);
    expect((error as Error).message).toBe(
      "Could not reach api.test. The call may have run: a request may have started. No session starts from it unless a person approves it, and it ends by itself after 15 minutes.",
    );
    expect(calls.map(line)).toEqual(["POST /v2/agent-session-requests"]);
  });

  it("a poll: says the session may have started with its token in the lost answer, and how to find it", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), lost));
    const request = await askForSession();
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect((error as Error).message).toBe(
      'Could not reach api.test. The call may have run: the session may have started, with its token in the answer that was lost. Call wait() again. If the session started, a person finds it with agentSessions.list({ q: name, status: "live" }) and ends it with agentSessions.end(id).',
    );
    expect(String(error)).not.toContain(POLL);
    expect(calls.map(line)).toEqual(["POST /v2/agent-session-requests", "POST /v2/agent-session-requests/asr_1/token"]);
  });
});

describe("a 2xx answer with no body", () => {
  const empty = (): Response => new Response(null, { status: 201 });

  it("a request: says one may have started", async () => {
    const calls = recordFetch(empty);
    const error = await caught(askForSession());
    expect(error).toBeInstanceOf(OneCLIError);
    expect((error as Error).message.endsWith(
      "OneCLI answered with no body. The call may have run: a request may have started. No session starts from it unless a person approves it, and it ends by itself after 15 minutes.",
    )).toBe(true);
    expect(calls.map(line)).toEqual(["POST /v2/agent-session-requests"]);
  });

  it("a poll: says the session may have started with its token in that answer", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), empty));
    const request = await askForSession();
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect((error as Error).message.endsWith(
      'OneCLI answered with no body. The call may have run: the session may have started, with its token in the answer that was lost. Call wait() again. If the session started, a person finds it with agentSessions.list({ q: name, status: "live" }) and ends it with agentSessions.end(id).',
    )).toBe(true);
    expect(String(error)).not.toContain(POLL);
    expect(calls.map(line)).toEqual(["POST /v2/agent-session-requests", "POST /v2/agent-session-requests/asr_1/token"]);
  });
});

describe("wait", () => {
  it("polls each interval until the person approves, and answers the session", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), pending(), pending(), jsonAnswer(200, collected)));
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(4999);
    // The first poll waits an interval too.
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_001);
    const answered = await waiting;
    expect(calls.map(line)).toEqual([
      "POST /v2/agent-session-requests",
      "POST /v2/agent-session-requests/asr_1/token",
      "POST /v2/agent-session-requests/asr_1/token",
      "POST /v2/agent-session-requests/asr_1/token",
    ]);
    for (const call of calls.slice(1)) {
      expect(call.body).toEqual({ pollToken: POLL });
      expect(call.headers.authorization).toBeUndefined();
      expect(call.headers["idempotency-key"]).toBeUndefined();
    }
    expect(answered).toBeInstanceOf(AgentSession);
    expect(answered).toMatchObject({ id: "ses_1", name: "research-bot", vaultId: "vlt_1", runtime: "linux" });
    expect(answered.services).toEqual(collected.services);
    expect(answered.startedBy.via).toBe("request");
    expect(answered.token).toBe(TOKEN);
  });

  it("answers a session with everything the sandbox needs, in the home the request named", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const request = await OneCLI.requestSession({ home: "/srv/onecli" }, { url: URL_ });
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const answered = await waiting;
    expect(answered.env).toMatchObject({
      ONECLI_AGENT_TOKEN: TOKEN,
      ONECLI_AGENT_SESSION_ID: "ses_1",
      ONECLI_VAULT_ID: "vlt_1",
      ONECLI_API_HOST: URL_,
      HTTPS_PROXY: `https://x:${TOKEN}@gw.test:443`,
      NODE_EXTRA_CA_CERTS: "/srv/onecli/gateway-ca.pem",
    });
    expect(answered.setupCommand).toContain("/v1/install/connect");
    expect(answered.setupCommand).not.toContain(TOKEN);
    expect(answered.allowHosts).toEqual(["gw.test", "api.test"]);
    expect(answered.baseUrl("api.example.com")).toBe("https://gw.test/r/api.example.com");
    expect(String(answered)).toBe("AgentSession(ses_1)");
  });

  it("still answers the token when the server's gateway is broken, so it is not lost", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, { ...collected, gateway: { address: "x y", scheme: "ftp" } })));
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const answered = await waiting;
    expect(answered.token).toBe(TOKEN);
    expect(() => answered.env).toThrow(OneCLIError);
  });

  it("waits 5 seconds longer after slow_down, or the server's Retry-After when that is longer", async () => {
    const times: number[] = [];
    let polls = 0;
    recordFetch((call) => {
      if (!call.path.endsWith("/token")) return jsonAnswer(201, started);
      times.push((Date.now() - NOW) / 1000);
      polls += 1;
      if (polls === 1) return apiError(400, "slow_down");
      if (polls === 2) return apiError(400, "slow_down", { "retry-after": "30" });
      return polls === 3 ? pending() : jsonAnswer(200, collected);
    });
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(80_000);
    await waiting;
    expect(times).toEqual([5, 15, 45, 75]);
  });

  it("waits the server's Retry-After after a 429", async () => {
    const times: number[] = [];
    let polls = 0;
    recordFetch((call) => {
      if (!call.path.endsWith("/token")) return jsonAnswer(201, started);
      times.push((Date.now() - NOW) / 1000);
      polls += 1;
      return polls === 1 ? apiError(429, "rate_limited", { "retry-after": "60" }) : jsonAnswer(200, collected);
    });
    const request = await OneCLI.requestSession({}, { url: URL_, maxRetries: 0 });
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(70_000);
    await waiting;
    expect(times).toEqual([5, 65]);
  });

  it.each([
    ["access_denied", 400],
    ["expired_token", 400],
    ["internal", 500],
  ])("stops at %s with the server's error", async (code, status) => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), apiError(status, code)));
    const request = await askForSession();
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ code, statusCode: status });
    expect(calls).toHaveLength(2);
  });

  it("says the request is over when the server no longer has it (401), keeping the answer as the cause", async () => {
    // A computer that slept past the end wakes up to this: the server deleted the request.
    const calls = recordFetch(inOrder(jsonAnswer(201, started), apiError(401, "unauthenticated")));
    const request = await askForSession();
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).not.toBeInstanceOf(OneCLIApiError);
    expect(String(error)).toContain("the server no longer has it");
    expect(error).toMatchObject({ cause: { code: "unauthenticated", statusCode: 401 } });
    expect(calls).toHaveLength(2);
  });

  it("stops by itself one interval after the request ends", async () => {
    const times: number[] = [];
    recordFetch(pollTimes(times));
    const request = await OneCLI.requestSession({}, { url: URL_ });
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).not.toBeInstanceOf(OneCLIApiError);
    expect(String(error)).toContain("OneCLI.requestSession()");
    // The start, then a poll every 5 seconds until 15 minutes and 5 seconds.
    expect(times.at(-1)).toBe(15 * 60 + 5);
    expect(times).toHaveLength(1 + (15 * 60 + 5) / 5);
  });

  it("stops after 15 minutes and one interval when the end time is not a date", async () => {
    const times: number[] = [];
    recordFetch((call) => {
      if (!call.path.endsWith("/token")) return jsonAnswer(201, { ...started, expiresAt: "soon" });
      times.push((Date.now() - NOW) / 1000);
      return pending();
    });
    const request = await OneCLI.requestSession({}, { url: URL_ });
    const waited = caught(request.wait());
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000);
    expect(await waited).toBeInstanceOf(OneCLIError);
    expect(times.at(-1)).toBe(15 * 60 + 5);
    expect(times).toHaveLength((15 * 60 + 5) / 5);
  });

  it("shares one poll between two waits, and answers the same session again with no call", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const request = await askForSession();
    const first = request.wait();
    const second = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    await expect(request.wait()).resolves.toBe(a);
    expect(calls).toHaveLength(2);
  });

  it("can wait again after an error, and keeps the longer interval", async () => {
    const times: number[] = [];
    let polls = 0;
    recordFetch((call) => {
      if (!call.path.endsWith("/token")) return jsonAnswer(201, started);
      times.push((Date.now() - NOW) / 1000);
      polls += 1;
      if (polls === 1) return apiError(400, "slow_down");
      if (polls === 2) return apiError(500, "internal");
      return jsonAnswer(200, collected);
    });
    const request = await askForSession();
    const failed = caught(request.wait());
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await failed).toMatchObject({ statusCode: 500 });
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(waiting).resolves.toBeInstanceOf(AgentSession);
    expect(times).toEqual([5, 15, 25]);
  });

  it("stops at once when the signal aborts, and can wait again", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const request = await askForSession();
    const controller = new AbortController();
    const waited = caught(request.wait({ signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain("cancelled");
    expect(calls).toHaveLength(1);

    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(waiting).resolves.toBeInstanceOf(AgentSession);
  });

  it("does not poll at all with a signal that already aborted", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    const request = await askForSession();
    await expect(request.wait({ signal: AbortSignal.abort() })).rejects.toThrow("cancelled");
    expect(calls).toHaveLength(1);
  });

  it("stops a second wait too when the first one's signal aborts", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const request = await askForSession();
    const controller = new AbortController();
    const first = caught(request.wait({ signal: controller.signal }));
    const second = caught(request.wait());
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    expect(String(await first)).toContain("cancelled");
    expect(String(await second)).toContain("cancelled");
    expect(calls).toHaveLength(1);
  });
});

describe("the session a request answers never shows its token", () => {
  it.each<[string, (agent: AgentSession) => string]>([
    ["JSON.stringify", (a) => JSON.stringify(a)],
    ["util.inspect", (a) => inspect(a, { showHidden: true, depth: null, getters: true })],
    ["util.inspect without the printer", (a) => inspect(a, { customInspect: false, showHidden: true })],
    ["String()", (a) => String(a)],
    ["a spread", (a) => JSON.stringify({ ...a })],
    ["Object.entries", (a) => JSON.stringify(Object.entries(a))],
  ])("in %s", async (_, show) => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const shown = show(await waiting);
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain("requesttest");
  });

  it("JSON shows its fields and [redacted] for the token", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(JSON.stringify(await waiting))).toEqual({ ...collected, token: "[redacted]" });
  });
});

describe("the session a request answers", () => {
  const collect = async (...after: Array<Response | Answer>): Promise<{ session: AgentSession; calls: RecordedCall[] }> => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected), ...after));
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    return { session: await waiting, calls };
  };

  it("ends itself with its own token: no key is in this place", async () => {
    const { session, calls } = await collect(jsonAnswer(204, null));
    await session.end();
    await session.end();
    expect(calls.map(line)).toEqual([
      "POST /v2/agent-session-requests",
      "POST /v2/agent-session-requests/asr_1/token",
      "DELETE /v2/agent-sessions/me",
    ]);
    expect(calls[2]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("counts a 401 session_over on its end as done: the session is already over", async () => {
    const { session } = await collect(apiError(401, "session_over"));
    await expect(session.end()).resolves.toBeUndefined();
  });

  it("does not count a 401 unauthenticated on its end as done", async () => {
    const { session } = await collect(apiError(401, "unauthenticated"));
    await expect(session.end()).rejects.toThrow(/The server does not know this token/);
  });

  it("does not count a paused session as ended: its 401 session_paused is passed on as it came", async () => {
    const { session, calls } = await collect(apiError(401, "session_paused"), apiError(401, "session_paused"));
    const error: unknown = await session.end().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OneCLIApiError);
    const paused = error as OneCLIApiError;
    expect(paused).toMatchObject({ statusCode: 401, code: "session_paused" });
    // The server's own words, with nothing about an unknown token after them.
    expect(paused.reason).toBe("session_paused happened");
    // Not remembered as done: the next end() asks again.
    await expect(session.end()).rejects.toMatchObject({ code: "session_paused" });
    expect(calls.map(line).slice(2)).toEqual(["DELETE /v2/agent-sessions/me", "DELETE /v2/agent-sessions/me"]);
  });

  it("ends when its `await using` scope is left", async () => {
    const { session, calls } = await collect(jsonAnswer(204, null));
    const work = async (): Promise<void> => {
      await using held = session;
      void held;
    };
    await work();
    expect(line(calls[2] ?? calls[0]!)).toBe("DELETE /v2/agent-sessions/me");
  });
});

describe("the calls that show a token once", () => {
  it("send no Idempotency-Key and no bearer: the start and every poll", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), pending(), jsonAnswer(200, collected)));
    const request = await askForSession();
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(10_000);
    await waiting;
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.headers["idempotency-key"]).toBeUndefined();
      expect(call.headers.authorization).toBeUndefined();
    }
  });

  it("a poll whose answer was lost is not sent again by itself: wait() fails, and the next wait() polls", async () => {
    let polls = 0;
    const calls = recordFetch((call) => {
      if (!call.path.endsWith("/token")) return jsonAnswer(201, started);
      polls += 1;
      if (polls === 1) throw new TypeError("fetch failed");
      return jsonAnswer(200, collected);
    });
    const request = await askForSession();
    const failed = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    expect(await failed).toBeInstanceOf(OneCLIError);
    expect(calls).toHaveLength(2);
    const waiting = request.wait();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(waiting).resolves.toBeInstanceOf(AgentSession);
    expect(calls).toHaveLength(3);
  });

  it.each([502, 503, 504])("a poll answered %s is not sent again by itself", async (status) => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), apiError(status, "unavailable")));
    const request = await askForSession();
    const failed = caught(request.wait());
    await vi.advanceTimersByTimeAsync(5000);
    expect(await failed).toMatchObject({ statusCode: status });
    expect(calls).toHaveLength(2);
  });
});
