// The transport's retry loop, with a clock the test owns: no real waiting.
import { afterEach, describe, expect, it, vi } from "vitest";
import { OneCLIApiError, OneCLIError } from "../src/errors.js";
import { Http, type HttpClock, type HttpSettings, type ResponseInfo } from "../src/http.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const BEARER = ["oc", "key", "transport0123456789"].join("_");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

type Step = Response | Error | ((call: Sent) => Response);

/** Replace `fetch`: each call takes the next step. Returns the list of calls made. */
const stubFetch = (...steps: Step[]): Sent[] => {
  const sent: Sent[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const call: Sent = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    sent.push(call);
    const step = steps.shift();
    if (step === undefined) throw new Error("no answer queued");
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step(call) : step;
  });
  return sent;
};

const json = (status: number, body: unknown = {}, headers: Record<string, string> = {}): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const fail = (status: number, headers: Record<string, string> = {}): Response =>
  json(status, { error: { code: "x", message: `status ${status}`, details: [], requestId: null } }, headers);

const lost = (): Error => new TypeError("fetch failed");

/** A clock that only moves when the test or a sleep moves it. `random` is always the middle. */
const fakeClock = (): { clock: HttpClock; sleeps: number[]; advance: (ms: number) => void } => {
  let now = 1_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    advance: (ms) => {
      now += ms;
    },
    clock: {
      now: () => now,
      sleep: async (ms, signal) => {
        if (signal?.aborted) throw new Error("aborted");
        sleeps.push(ms);
        now += ms;
      },
      random: () => 0.5,
    },
  };
};

const SETTINGS: HttpSettings = { timeout: 10_000, maxRetries: 2 };

const caught = async (work: Promise<unknown>): Promise<unknown> => work.then(() => "no error", (e: unknown) => e);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("trying a call again", () => {
  it("tries a GET again when the server says not now, then returns the good answer", async () => {
    const sent = stubFetch(fail(503), json(200, { ok: true }));
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method: "GET", path: "/v2/vaults" })).toEqual({ ok: true });
    expect(sent).toHaveLength(2);
    // Half of the first cap of 0.5 s.
    expect(sleeps).toEqual([250]);
  });

  it("tries a GET again when no answer came", async () => {
    const sent = stubFetch(lost(), lost(), json(200, { ok: true }));
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method: "GET", path: "/v2/vaults" })).toEqual({ ok: true });
    expect(sent).toHaveLength(3);
    expect(sleeps).toEqual([250, 500]);
  });

  it("gives up after maxRetries more tries, with the last error", async () => {
    const sent = stubFetch(fail(503), fail(502), fail(504));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    const error = await caught(http.json({ method: "DELETE", path: "/v2/vaults/v1" }));
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 504 });
    expect(sent).toHaveLength(3);
  });

  it.each([400, 401, 403, 404, 409, 422, 500])("never tries a %s again", async (status) => {
    const sent = stubFetch(fail(status));
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "GET", path: "/v2/vaults" }))).toMatchObject({ statusCode: status });
    expect(sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("sends a POST with no key once: after a lost answer it may have run", async () => {
    const sent = stubFetch(lost());
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    const error = await caught(http.json({ method: "POST", path: "/v2/agent-sessions", body: { vaultId: "v1" } }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: "Could not reach api.test." });
    expect(sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it.each([502, 503, 504])("sends a POST with no key once on a %s too", async (status) => {
    const sent = stubFetch(fail(status));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "POST", path: "/v2/agent-sessions", body: {} }))).toMatchObject({
      statusCode: status,
    });
    expect(sent).toHaveLength(1);
  });

  it("sends a PATCH once when no answer came", async () => {
    const sent = stubFetch(lost());
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "PATCH", path: "/v2/vaults/v1", body: {} }))).toBeInstanceOf(OneCLIError);
    expect(sent).toHaveLength(1);
  });

  it.each(["POST", "PATCH"] as const)("tries a %s again on 429: the limiter answered before the call ran", async (method) => {
    const sent = stubFetch(fail(429), json(200, { ok: true }));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method, path: "/v2/agent-sessions", body: {} })).toEqual({ ok: true });
    expect(sent).toHaveLength(2);
  });
});

describe("the Idempotency-Key", () => {
  it("is made once for a call and sent again on every try", async () => {
    const sent = stubFetch(lost(), fail(503), json(201, { id: "v1" }));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method: "POST", path: "/v2/vaults", body: { name: "Prod" }, keyed: true })).toEqual({
      id: "v1",
    });
    const keys = sent.map((call) => call.headers["idempotency-key"]);
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(UUID);
    expect(new Set(keys).size).toBe(1);
    // The same body on every try, or the server would refuse the key.
    expect(new Set(sent.map((call) => call.body)).size).toBe(1);
  });

  it("is a new one for each call", async () => {
    const sent = stubFetch(json(201), json(201));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    await http.json({ method: "POST", path: "/v2/vaults", body: {}, keyed: true });
    await http.json({ method: "POST", path: "/v2/vaults", body: {}, keyed: true });
    expect(sent[0]?.headers["idempotency-key"]).not.toBe(sent[1]?.headers["idempotency-key"]);
  });

  it("is the caller's own when one is given, and that call is tried again too", async () => {
    const sent = stubFetch(lost(), json(201));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    await http.json({
      method: "POST",
      path: "/v2/vaults",
      body: {},
      keyed: true,
      headers: { "Idempotency-Key": "mine" },
    });
    expect(sent.map((call) => call.headers["idempotency-key"])).toEqual(["mine", "mine"]);
  });

  it("is never added to a POST whose route refuses one", async () => {
    const sent = stubFetch(json(201));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    await http.json({ method: "POST", path: "/v2/agent-sessions", body: {} });
    expect(sent[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("is never added to a call that is not a POST", async () => {
    const sent = stubFetch(json(200), json(200), json(204));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    await http.json({ method: "GET", path: "/v2/vaults", keyed: true });
    await http.json({ method: "PUT", path: "/v2/services/i1/value", body: {}, keyed: true });
    await http.json({ method: "DELETE", path: "/v2/vaults/v1", keyed: true });
    for (const call of sent) expect(call.headers["idempotency-key"]).toBeUndefined();
  });

  it("is not added when retries are off: nothing would use it", async () => {
    const sent = stubFetch(json(201));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, { timeout: 10_000, maxRetries: 0 }, clock);
    await http.json({ method: "POST", path: "/v2/vaults", body: {}, keyed: true });
    expect(sent[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("a 409 on a later try means the first try still runs: tried again", async () => {
    const sent = stubFetch(lost(), fail(409), json(201, { id: "v1" }));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method: "POST", path: "/v2/vaults", body: {}, keyed: true })).toEqual({ id: "v1" });
    expect(sent).toHaveLength(3);
  });

  it("a 409 marked as a replay is the first try's own answer: returned as it is", async () => {
    const sent = stubFetch(lost(), fail(409, { "idempotent-replayed": "true" }));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "POST", path: "/v2/vaults", body: {}, keyed: true }))).toMatchObject({
      statusCode: 409,
    });
    expect(sent).toHaveLength(2);
  });

  it("a 409 on the first try is final", async () => {
    const sent = stubFetch(fail(409));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "POST", path: "/v2/vaults", body: {}, keyed: true }))).toMatchObject({
      statusCode: 409,
    });
    expect(sent).toHaveLength(1);
  });
});

describe("how long a call may take", () => {
  it("waits as long as the server's Retry-After says, with a little spread", async () => {
    const sent = stubFetch(fail(429, { "retry-after": "2" }), json(200, { ok: true }));
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    await http.json({ method: "GET", path: "/v2/vaults" });
    expect(sent).toHaveLength(2);
    expect(sleeps).toEqual([2125]);
  });

  it("honors a Retry-After HTTP date using the transport clock", async () => {
    const { clock, sleeps } = fakeClock();
    const date = new Date(clock.now() + 5000).toUTCString();
    const sent = stubFetch(fail(429, { "retry-after": date }), json(200, { ok: true }));
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method: "GET", path: "/v2/vaults" })).toEqual({ ok: true });
    expect(sent).toHaveLength(2);
    expect(sleeps).toEqual([5125]);
  });

  it("does not retry before an HTTP date outside the call deadline", async () => {
    const { clock, sleeps } = fakeClock();
    const date = new Date(clock.now() + 60_000).toUTCString();
    const sent = stubFetch(fail(503, { "retry-after": date }));
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "GET", path: "/v2/vaults" }))).toMatchObject({
      statusCode: 503,
      retryAfter: 60,
    });
    expect(sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("treats Retry-After zero as a server-specified delay", async () => {
    const { clock, sleeps } = fakeClock();
    const sent = stubFetch(fail(429, { "retry-after": "0" }), json(200, { ok: true }));
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.json({ method: "GET", path: "/v2/vaults" })).toEqual({ ok: true });
    expect(sent).toHaveLength(2);
    expect(sleeps).toEqual([125]);
  });

  it("stops when the server's Retry-After is past the call's time, and the error carries it", async () => {
    const sent = stubFetch(fail(429, { "retry-after": "60" }));
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    const error = await caught(http.json({ method: "GET", path: "/v2/vaults" }));
    expect(error).toMatchObject({ statusCode: 429, retryAfter: 60 });
    expect(sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("gives every try the timeout, and takes the waits out of one limit of timeout x tries", async () => {
    const timeouts = vi.spyOn(AbortSignal, "timeout");
    const t = fakeClock();
    // Three tries that each run out of time: 900 ms, 1000 ms, 350 ms.
    const sent = stubFetch(
      () => {
        t.advance(900);
        throw lost();
      },
      () => {
        t.advance(1000);
        throw lost();
      },
      () => {
        t.advance(350);
        throw lost();
      },
    );
    const http = new Http(URL_, BEARER, { timeout: 1000, maxRetries: 2 }, t.clock);
    expect(await caught(http.json({ method: "GET", path: "/v2/vaults" }))).toBeInstanceOf(OneCLIError);
    expect(sent).toHaveLength(3);
    expect(t.sleeps).toEqual([250, 500]);
    // 3000 ms in all: 900 + 250 + 1000 + 500 leave 350 for the last try.
    expect(timeouts.mock.calls.map((call) => call[0])).toEqual([1000, 1000, 350]);
  });

  it("makes no later try when the wait before it would end after the limit", async () => {
    const t = fakeClock();
    const slow = (): Response => {
      t.advance(300);
      throw lost();
    };
    // 900 ms in all. Two tries and one wait take 850, and the next wait is 500.
    const sent = stubFetch(slow, slow, slow);
    const http = new Http(URL_, BEARER, { timeout: 300, maxRetries: 2 }, t.clock);
    expect(await caught(http.json({ method: "GET", path: "/v2/vaults" }))).toBeInstanceOf(OneCLIError);
    expect(sent).toHaveLength(2);
    expect(t.sleeps).toEqual([250]);
  });

  it("maxRetries: 0 on the client means one try", async () => {
    const sent = stubFetch(fail(503));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, { timeout: 10_000, maxRetries: 0 }, clock);
    expect(await caught(http.json({ method: "GET", path: "/v2/vaults" }))).toMatchObject({ statusCode: 503 });
    expect(sent).toHaveLength(1);
  });

  it("a call's own maxRetries and timeout win over the client's", async () => {
    const timeouts = vi.spyOn(AbortSignal, "timeout");
    const sent = stubFetch(fail(503), fail(503), fail(503), fail(503));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, { timeout: 10_000, maxRetries: 0 }, clock);
    await caught(http.json({ method: "GET", path: "/v2/vaults", options: { maxRetries: 3, timeout: 2000 } }));
    expect(sent).toHaveLength(4);
    expect(timeouts.mock.calls[0]?.[0]).toBe(2000);
  });

  it.each([
    [{ maxRetries: -1 }, "maxRetries must be a whole number from 0 to 10."],
    [{ maxRetries: 1.5 }, "maxRetries must be a whole number from 0 to 10."],
    [{ maxRetries: 11 }, "maxRetries must be a whole number from 0 to 10."],
    [{ timeout: 0 }, "The timeout must be a whole number of milliseconds above 0."],
    [{ timeout: 1.5 }, "The timeout must be a whole number of milliseconds above 0."],
  ])("refuses the call options %j before any call", async (options, message) => {
    const sent = stubFetch();
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await caught(http.json({ method: "GET", path: "/v2/vaults", options }))).toMatchObject({ message });
    expect(sent).toHaveLength(0);
  });

  it("refuses bad client settings when the client is made", () => {
    expect(() => new Http(URL_, BEARER, { timeout: 10_000, maxRetries: -1 })).toThrow(/maxRetries/);
    expect(() => new Http(URL_, BEARER, { timeout: 0, maxRetries: 2 })).toThrow(/timeout/);
  });
});

describe("stopping a call", () => {
  it("sends nothing when the signal is already aborted", async () => {
    const sent = stubFetch();
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    const error = await caught(
      http.json({ method: "GET", path: "/v2/vaults", options: { signal: AbortSignal.abort() } }),
    );
    expect(error).toMatchObject({ message: "The request to api.test was cancelled." });
    expect(sent).toHaveLength(0);
  });

  it("makes no later try when the signal aborts during a try", async () => {
    const stop = new AbortController();
    const sent = stubFetch(() => {
      stop.abort();
      throw lost();
    });
    const { clock, sleeps } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    const error = await caught(http.json({ method: "GET", path: "/v2/vaults", options: { signal: stop.signal } }));
    expect(error).toMatchObject({ message: "The request to api.test was cancelled." });
    expect(sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("stops at once when the signal aborts during a wait", async () => {
    const stop = new AbortController();
    const sent = stubFetch(fail(503), json(200));
    const { clock } = fakeClock();
    const http = new Http(
      URL_,
      BEARER,
      SETTINGS,
      {
        ...clock,
        sleep: async () => {
          stop.abort();
          throw new Error("aborted");
        },
      },
    );
    const error = await caught(http.json({ method: "GET", path: "/v2/vaults", options: { signal: stop.signal } }));
    expect(error).toMatchObject({ message: "The request to api.test was cancelled." });
    expect(sent).toHaveLength(1);
  });

  it("stops a real wait too, without waiting it out", async () => {
    // The real clock: the longest first wait (just under 0.5 s), cut short after 5 ms.
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    const sent = stubFetch(fail(503), json(200));
    const http = new Http(URL_, BEARER, SETTINGS);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 5);
    const started = Date.now();
    const error = await caught(http.json({ method: "GET", path: "/v2/vaults", options: { signal: stop.signal } }));
    expect(error).toMatchObject({ message: "The request to api.test was cancelled." });
    expect(sent).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(400);
  });
});

describe("onResponse", () => {
  it("is told about every answer, a retried one too, and nothing secret", async () => {
    const seen: ResponseInfo[] = [];
    const t = fakeClock();
    stubFetch(
      () => {
        t.advance(40);
        return fail(503, { "x-request-id": "req_1" });
      },
      () => {
        t.advance(25);
        return json(200, { ok: true }, { "x-request-id": "req_2" });
      },
    );
    const http = new Http(URL_, BEARER, { ...SETTINGS, onResponse: (info) => seen.push(info) }, t.clock);
    await http.json({ method: "GET", path: "/v2/vaults", query: { q: "private words" } });
    expect(seen).toEqual([
      { method: "GET", path: "/v2/vaults", status: 503, requestId: "req_1", attempt: 1, durationMs: 40 },
      { method: "GET", path: "/v2/vaults", status: 200, requestId: "req_2", attempt: 2, durationMs: 25 },
    ]);
    expect(JSON.stringify(seen)).not.toContain(BEARER);
    expect(JSON.stringify(seen)).not.toContain("private words");
  });

  it("is told about a try that got no answer, with no status", async () => {
    const seen: ResponseInfo[] = [];
    stubFetch(lost(), json(200, {}));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, { ...SETTINGS, onResponse: (info) => seen.push(info) }, clock);
    await http.json({ method: "GET", path: "/v2/vaults" });
    expect(seen.map((info) => [info.attempt, info.status, info.requestId])).toEqual([
      [1, null, null],
      [2, 200, null],
    ]);
  });

  it("cannot fail a call by throwing", async () => {
    stubFetch(json(200, { ok: true }));
    const { clock } = fakeClock();
    const http = new Http(
      URL_,
      BEARER,
      {
        ...SETTINGS,
        onResponse: () => {
          throw new Error("the logger broke");
        },
      },
      clock,
    );
    expect(await http.json({ method: "GET", path: "/v2/vaults" })).toEqual({ ok: true });
  });
});

describe("a call that answers text", () => {
  it("returns the text and tries again like any GET", async () => {
    const sent = stubFetch(fail(503), new Response("# Skill", { status: 200, headers: { "content-type": "text/markdown" } }));
    const { clock } = fakeClock();
    const http = new Http(URL_, BEARER, SETTINGS, clock);
    expect(await http.text({ method: "GET", path: "/v2/skill", anonymous: true })).toBe("# Skill");
    expect(sent).toHaveLength(2);
  });
});
