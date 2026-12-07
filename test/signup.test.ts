// OneCLI.signUp and AgentSignup#wait, through the public client against a
// fetch stub, with the clock and the waits faked.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSignup, OneCLI, OneCLIApiError, OneCLIError, SandboxAgent } from "../src/index.js";
import { jsonAnswer, recordFetch, type Answer, type RecordedCall } from "./helpers/record.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const POLL = ["oc", "poll", "signuptest0123456789"].join("_");
const CRED = ["oc", "agent", "signuptest0123456789"].join("_");

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const ahead = (seconds: number): string => new Date(NOW + seconds * 1000).toISOString();

const started = {
  id: "sgn_1",
  userCode: "BCDF-GHJK",
  verificationUrl: "https://app.test/connect",
  pollToken: POLL,
  expiresAt: ahead(15 * 60),
  interval: 5,
};

const collected = {
  id: "agt_1",
  name: "research-bot",
  vaultId: "vlt_1",
  runtime: "linux",
  provider: null,
  kind: "claude",
  createdAt: ahead(0),
  expiresAt: null,
  gateway: { address: "gw.test:443", scheme: "https" },
  credential: CRED,
};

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

const signUp = (): Promise<AgentSignup> => OneCLI.signUp({ name: "research-bot", runtime: "linux", kind: "claude" }, { url: URL_ });

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_CREDENTIAL", "ONECLI_API_HOST"]) vi.stubEnv(v, "");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("OneCLI.signUp", () => {
  it("starts a sign-up with no key, and answers what to show the person", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    const signup = await signUp();
    expect(signup).toBeInstanceOf(AgentSignup);
    expect(signup).toMatchObject({
      id: "sgn_1",
      userCode: "BCDF-GHJK",
      verificationUrl: "https://app.test/connect",
      expiresAt: started.expiresAt,
      interval: 5,
    });
    expect(calls.map(line)).toEqual(["POST /v2/agent-signups"]);
    expect(calls[0]?.body).toEqual({ name: "research-bot", runtime: "linux", kind: "claude" });
    expect(calls[0]?.headers.authorization).toBeUndefined();
    // The server refuses a key on this call.
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("sends only the words the sign-up takes, never home", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    await OneCLI.signUp({ home: "/srv/onecli" }, { url: URL_ });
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
    await OneCLI.signUp({}, options);
    expect(urls).toEqual([`${origin}/v2/agent-signups`]);
  });

  it("refuses a bad home before any call", async () => {
    const calls = recordFetch();
    await expect(OneCLI.signUp({ home: "relative/dir" }, { url: URL_ })).rejects.toThrow(OneCLIError);
    await expect(OneCLI.signUp({ home: "/tmp/../etc" }, { url: URL_ })).rejects.toThrow(OneCLIError);
    expect(calls).toEqual([]);
  });

  it("is tried again when the server was too busy (429), and never after a 503", async () => {
    const busy = recordFetch(inOrder(apiError(429, "rate_limited", { "retry-after": "1" }), jsonAnswer(201, started)));
    const signup = signUp();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(signup).resolves.toBeInstanceOf(AgentSignup);
    expect(busy).toHaveLength(2);
    vi.restoreAllMocks();

    const down = recordFetch(inOrder(apiError(503, "unavailable")));
    await expect(signUp()).rejects.toMatchObject({ statusCode: 503 });
    expect(down).toHaveLength(1);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no poll token", { pollToken: undefined }],
    ["an id that is not safe in a path", { id: "../agents" }],
    ["a user code with a control character", { userCode: "BCDF\u001b[2J" }],
    ["a link that is not http or https", { verificationUrl: "javascript:alert(1)" }],
    ["a link with a password in it", { verificationUrl: "https://user:pass@app.test/connect" }],
    ["a link with a line break in it", { verificationUrl: "https://app.test/connect\nRun this" }],
    ["no end time", { expiresAt: "" }],
  ])("refuses an answer with %s", async (_, change) => {
    recordFetch(inOrder(jsonAnswer(201, { ...started, ...change })));
    const error = await caught(signUp());
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).not.toContain(POLL);
  });

  it.each([0, 0.5, -3, Number.NaN, "5", undefined])("polls every 5 seconds when the server's interval is %s", async (interval) => {
    recordFetch(inOrder(jsonAnswer(201, { ...started, interval })));
    expect((await signUp()).interval).toBe(5);
  });
});

describe("the poll token never shows", () => {
  it.each<[string, (signup: AgentSignup) => string]>([
    ["JSON.stringify", (s) => JSON.stringify(s)],
    ["util.inspect", (s) => inspect(s, { showHidden: true, depth: null, getters: true })],
    ["util.inspect without the printer", (s) => inspect(s, { customInspect: false, showHidden: true })],
    ["String()", (s) => String(s)],
    ["a spread", (s) => JSON.stringify({ ...s })],
    ["Object.entries", (s) => JSON.stringify(Object.entries(s))],
  ])("in %s", async (_, show) => {
    recordFetch(inOrder(jsonAnswer(201, started)));
    const shown = show(await signUp());
    expect(shown).not.toContain(POLL);
    expect(shown).not.toContain("signuptest");
  });

  it("JSON shows what to show the person", async () => {
    recordFetch(inOrder(jsonAnswer(201, started)));
    const { pollToken: _never, ...shown } = started;
    void _never;
    expect(JSON.parse(JSON.stringify(await signUp()))).toEqual(shown);
  });

  it("nor in an error that quotes it back", async () => {
    const echo = jsonAnswer(400, {
      error: { code: "bad_request", message: `pollToken ${POLL} is wrong`, details: [], requestId: null },
    });
    recordFetch(inOrder(jsonAnswer(201, started), echo));
    const signup = await signUp();
    const waited = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(String(error)).not.toContain(POLL);
    expect(JSON.stringify(error)).not.toContain(POLL);
  });
});

describe("wait", () => {
  it("polls each interval until the person approves, and answers the agent", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), pending(), pending(), jsonAnswer(200, collected)));
    const signup = await signUp();
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(4999);
    // The first poll waits an interval too.
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_001);
    const answered = await agent;
    expect(calls.map(line)).toEqual([
      "POST /v2/agent-signups",
      "POST /v2/agent-signups/sgn_1/token",
      "POST /v2/agent-signups/sgn_1/token",
      "POST /v2/agent-signups/sgn_1/token",
    ]);
    for (const call of calls.slice(1)) {
      expect(call.body).toEqual({ pollToken: POLL });
      expect(call.headers.authorization).toBeUndefined();
      expect(call.headers["idempotency-key"]).toBeUndefined();
    }
    expect(answered).toBeInstanceOf(SandboxAgent);
    expect(answered).toMatchObject({ id: "agt_1", name: "research-bot", vaultId: "vlt_1", runtime: "linux" });
    expect(answered.credential).toBe(CRED);
  });

  it("answers an agent with everything the sandbox needs, in the home the sign-up named", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const signup = await OneCLI.signUp({ home: "/srv/onecli" }, { url: URL_ });
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const answered = await agent;
    expect(answered.env).toMatchObject({
      ONECLI_AGENT_CREDENTIAL: CRED,
      ONECLI_AGENT_ID: "agt_1",
      ONECLI_VAULT_ID: "vlt_1",
      ONECLI_API_HOST: URL_,
      HTTPS_PROXY: `https://x:${CRED}@gw.test:443`,
      NODE_EXTRA_CA_CERTS: "/srv/onecli/gateway-ca.pem",
    });
    expect(answered.setupCommand).toContain("/v1/install/connect");
    expect(answered.setupCommand).not.toContain(CRED);
    expect(answered.allowHosts).toEqual(["gw.test", "api.test"]);
    expect(answered.baseUrl("api.example.com")).toBe("https://gw.test/r/api.example.com");
    expect(String(answered)).toBe("SandboxAgent(agt_1)");
    expect("disconnect" in answered).toBe(false);
  });

  it("still answers the credential when the server's gateway is broken, so it is not lost", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, { ...collected, gateway: { address: "x y", scheme: "ftp" } })));
    const signup = await signUp();
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const answered = await agent;
    expect(answered.credential).toBe(CRED);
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
    const signup = await signUp();
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(80_000);
    await agent;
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
    const signup = await OneCLI.signUp({}, { url: URL_, maxRetries: 0 });
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(70_000);
    await agent;
    expect(times).toEqual([5, 65]);
  });

  it.each([
    ["access_denied", 400],
    ["expired_token", 400],
    ["internal", 500],
  ])("stops at %s with the server's error", async (code, status) => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), apiError(status, code)));
    const signup = await signUp();
    const waited = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ code, statusCode: status });
    expect(calls).toHaveLength(2);
  });

  it("says the sign-up is over when the server no longer has it (401), keeping the answer as the cause", async () => {
    // A computer that slept past the end wakes up to this: the server deleted the sign-up.
    const calls = recordFetch(inOrder(jsonAnswer(201, started), apiError(401, "unauthenticated")));
    const signup = await signUp();
    const waited = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(5000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).not.toBeInstanceOf(OneCLIApiError);
    expect(String(error)).toContain("the server no longer has it");
    expect(error).toMatchObject({ cause: { code: "unauthenticated", statusCode: 401 } });
    expect(calls).toHaveLength(2);
  });

  it("stops by itself one interval after the sign-up ends", async () => {
    const times: number[] = [];
    recordFetch(pollTimes(times));
    const signup = await OneCLI.signUp({}, { url: URL_ });
    const waited = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000);
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).not.toBeInstanceOf(OneCLIApiError);
    expect(String(error)).toContain("OneCLI.signUp()");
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
    const signup = await OneCLI.signUp({}, { url: URL_ });
    const waited = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000);
    expect(await waited).toBeInstanceOf(OneCLIError);
    expect(times.at(-1)).toBe(15 * 60 + 5);
    expect(times).toHaveLength((15 * 60 + 5) / 5);
  });

  it("shares one poll between two waits, and answers the same agent again with no call", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const signup = await signUp();
    const first = signup.wait();
    const second = signup.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    await expect(signup.wait()).resolves.toBe(a);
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
    const signup = await signUp();
    const failed = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await failed).toMatchObject({ statusCode: 500 });
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(agent).resolves.toBeInstanceOf(SandboxAgent);
    expect(times).toEqual([5, 15, 25]);
  });

  it("stops at once when the signal aborts, and can wait again", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const signup = await signUp();
    const controller = new AbortController();
    const waited = caught(signup.wait({ signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    const error = await waited;
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain("cancelled");
    expect(calls).toHaveLength(1);

    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(agent).resolves.toBeInstanceOf(SandboxAgent);
  });

  it("does not poll at all with a signal that already aborted", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started)));
    const signup = await signUp();
    await expect(signup.wait({ signal: AbortSignal.abort() })).rejects.toThrow("cancelled");
    expect(calls).toHaveLength(1);
  });

  it("stops a second wait too when the first one's signal aborts", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const signup = await signUp();
    const controller = new AbortController();
    const first = caught(signup.wait({ signal: controller.signal }));
    const second = caught(signup.wait());
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    expect(String(await first)).toContain("cancelled");
    expect(String(await second)).toContain("cancelled");
    expect(calls).toHaveLength(1);
  });
});

describe("the agent a sign-up answers never shows its credential", () => {
  it.each<[string, (agent: SandboxAgent) => string]>([
    ["JSON.stringify", (a) => JSON.stringify(a)],
    ["util.inspect", (a) => inspect(a, { showHidden: true, depth: null, getters: true })],
    ["util.inspect without the printer", (a) => inspect(a, { customInspect: false, showHidden: true })],
    ["String()", (a) => String(a)],
    ["a spread", (a) => JSON.stringify({ ...a })],
    ["Object.entries", (a) => JSON.stringify(Object.entries(a))],
  ])("in %s", async (_, show) => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const signup = await signUp();
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(5000);
    const shown = show(await agent);
    expect(shown).not.toContain(CRED);
    expect(shown).not.toContain("signuptest");
  });

  it("JSON shows its fields and [redacted] for the credential", async () => {
    recordFetch(inOrder(jsonAnswer(201, started), jsonAnswer(200, collected)));
    const signup = await signUp();
    const agent = signup.wait();
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(JSON.stringify(await agent))).toEqual({
      id: "agt_1",
      name: "research-bot",
      vaultId: "vlt_1",
      runtime: "linux",
      provider: null,
      expiresAt: null,
      gateway: { address: "gw.test:443", scheme: "https" },
      credential: "[redacted]",
    });
  });
});
