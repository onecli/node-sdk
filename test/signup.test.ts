// OneCLI.signup, the identity part's signups, and the session's requestService,
// through the public client against a fetch stub.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OneCLI, OneCLIApiError, OneCLIError, SignupKey, StartedSignup, type SignupInput } from "../src/index.js";
import { jsonAnswer, recordFetch, type RecordedCall } from "./helpers/record.js";
import { authKeyOf, errorBody, startedSignup, tokenOf } from "./helpers/session.js";

const URL_ = "https://api.test";
const KEY = authKeyOf("signup0123456789");
const NEW_KEY = ["oc", "device", "replaced0123456789"].join("_");
const TOKEN = tokenOf("signupsession0123456789");

const line = (c: RecordedCall): string => `${c.method} ${c.path}`;
const caught = (promise: Promise<unknown>): Promise<unknown> => promise.then(() => "no error", (e: unknown) => e);
const identity = () => OneCLI.identity({ authKey: KEY, url: URL_ });
const session = () => OneCLI.agentSession({ token: TOKEN, url: URL_ });

/** What the check route answers, with the fields `requestService` reads. */
const checkAnswer = (change: Record<string, unknown> = {}): unknown => ({
  decision: "no_service",
  service: null,
  rule: null,
  reason: "The vault has nothing for gmail.",
  code: null,
  url: "https://app.test/v/v1?add=gmail",
  app: { id: "gmail", name: "Gmail" },
  approveUrl: null,
  ...change,
});

beforeEach(() => {
  for (const v of ["ONECLI_URL", "ONECLI_API_HOST", "ONECLI_AUTH_KEY", "ONECLI_AGENT_TOKEN"]) vi.stubEnv(v, "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("OneCLI.signup", () => {
  it("sends the body with no key, and answers the sign-up with its key", async () => {
    const calls = recordFetch(() => jsonAnswer(201, startedSignup()));
    const input: SignupInput = { computer: "agent", name: "research-bot", kind: "claude", services: ["github"] };
    const started = await OneCLI.signup(input, { url: URL_ });
    expect(calls.map(line)).toEqual(["POST /v2/signups"]);
    expect(calls[0]?.body).toEqual(input);
    expect(calls[0]?.headers.authorization).toBeUndefined();
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(started).toBeInstanceOf(StartedSignup);
    expect(started.key).toBe(KEY);
    expect(started).toMatchObject({ id: "sgn_1", code: "KTRM-DQWX", computer: "agent", status: "unclaimed" });
    expect(started.identity).toEqual({ id: "idn_1", kind: "machine", name: "research-bot" });
    expect(started.claimUrl).toBe("https://app.test/claim/sgn_1#ct_1");
  });

  it("falls back to ONECLI_API_HOST for the address", async () => {
    vi.stubEnv("ONECLI_API_HOST", "https://host.test");
    recordFetch(() => jsonAnswer(201, startedSignup()));
    const fetched = vi.mocked(globalThis.fetch);
    await OneCLI.signup({ computer: "person" });
    expect(String(fetched.mock.calls[0]?.[0])).toBe("https://host.test/v2/signups");
  });

  it("keeps the key and the claim link out of every print", async () => {
    recordFetch(() => jsonAnswer(201, startedSignup()));
    const started = await OneCLI.signup({ computer: "agent" }, { url: URL_ });
    for (const shown of [JSON.stringify(started), inspect(started), String(started), JSON.stringify({ ...started })]) {
      expect(shown).not.toContain(KEY);
      expect(shown).not.toContain("ct_1");
      expect(shown).not.toContain("KTRM-DQWX");
    }
    expect(JSON.parse(JSON.stringify(started))).toMatchObject({
      id: "sgn_1",
      key: "[redacted]",
      claimUrl: "[redacted]",
      code: "[redacted]",
    });
    expect(started.code).toBe("KTRM-DQWX");
  });

  it("refuses a computer that is neither person nor agent, before any call", async () => {
    const calls = recordFetch();
    // @ts-expect-error a caller with no type checker
    await expect(OneCLI.signup({ name: "x" }, { url: URL_ })).rejects.toThrow('computer must be "person" or "agent"');
    expect(calls).toEqual([]);
  });

  it.each([undefined, null, "agent"])("refuses %s as input with an SDK error, before any call", async (input) => {
    const calls = recordFetch();
    // @ts-expect-error a caller with no type checker
    const error = await caught(OneCLI.signup(input, { url: URL_ }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain("input must be an object");
    expect(calls).toEqual([]);
  });

  it("refuses services given as one string, before any call", async () => {
    const calls = recordFetch();
    // @ts-expect-error a caller with no type checker
    await expect(OneCLI.signup({ computer: "agent", services: "github" }, { url: URL_ })).rejects.toThrow(
      "services must be a list of names",
    );
    expect(calls).toEqual([]);
  });

  it.each(["claimUrl", "code", "mail"] as const)("refuses an answer with a key but no %s, and says the call ran", async (field) => {
    const { [field]: _dropped, ...partial } = startedSignup();
    recordFetch(() => jsonAnswer(201, partial));
    const error = await caught(OneCLI.signup({ computer: "agent" }, { url: URL_ }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain("may have run");
  });

  it("is sent once on a 503: a second send could start a second account", async () => {
    const calls = recordFetch(() => jsonAnswer(503, errorBody("unavailable")));
    expect(await caught(OneCLI.signup({ computer: "agent" }, { url: URL_ }))).toBeInstanceOf(OneCLIApiError);
    expect(calls).toHaveLength(1);
  });

  it("is sent again on a 429, which the limiter answered before it ran", async () => {
    let tries = 0;
    const calls = recordFetch(() =>
      (tries += 1) === 1 ? jsonAnswer(429, errorBody("rate_limited"), { "retry-after": "0" }) : jsonAnswer(201, startedSignup()),
    );
    await OneCLI.signup({ computer: "agent" }, { url: URL_ });
    expect(calls.map(line)).toEqual(["POST /v2/signups", "POST /v2/signups"]);
  });

  it("refuses an answer with no key of a sign-up's kind, and says the call ran", async () => {
    recordFetch(() => jsonAnswer(201, startedSignup({ key: tokenOf("wrongkind0123456789") })));
    const error = await caught(OneCLI.signup({ computer: "agent" }, { url: URL_ }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).toContain("without the sign-up's key");
    expect(String(error)).toContain("may have run");
  });
});

describe("signups on the identity part", () => {
  it("me reads the sign-up with the sign-up's key", async () => {
    const { key: _key, claimUrl: _url, code: _code, unknownServices: _u, mail: _m, ...signup } = startedSignup({ replaceKey: true });
    const calls = recordFetch(() => jsonAnswer(200, signup));
    expect((await identity().signups.me()).replaceKey).toBe(true);
    expect(calls.map(line)).toEqual(["GET /v2/signups/me"]);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("replaceKey answers the new key once, kept out of every print", async () => {
    const calls = recordFetch(() => jsonAnswer(201, { key: NEW_KEY }));
    const replaced = await identity().signups.replaceKey();
    expect(calls.map(line)).toEqual(["POST /v2/signups/me/key"]);
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(replaced).toBeInstanceOf(SignupKey);
    expect(replaced.key).toBe(NEW_KEY);
    for (const shown of [JSON.stringify(replaced), inspect(replaced), String(replaced)]) expect(shown).not.toContain(NEW_KEY);
  });

  it("replaceKey is sent once when no answer came, and says the old key may be gone", async () => {
    const calls = recordFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await caught(identity().signups.replaceKey());
    expect(calls).toHaveLength(1);
    expect(String(error)).toContain("the old key may no longer work");
  });

  it("replaceKey passes the server's 409 on when there is no key to change to", async () => {
    recordFetch(() => jsonAnswer(409, errorBody("conflict")));
    const error = await caught(identity().signups.replaceKey());
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect((error as OneCLIApiError).statusCode).toBe(409);
  });
});

describe("the session's requestService", () => {
  it("asks the check route about the service, and answers the line for the person", async () => {
    const calls = recordFetch(() => jsonAnswer(200, checkAnswer()));
    const answer = await session().requestService("gmail");
    expect(calls.map(line)).toEqual(["POST /v2/agent-sessions/me/check"]);
    expect(calls[0]?.body).toEqual({ service: "gmail" });
    expect(answer).toEqual({
      ready: false,
      url: "https://app.test/v/v1?add=gmail",
      app: { id: "gmail", name: "Gmail" },
      line: "Tap to add Gmail: https://app.test/v/v1?add=gmail",
    });
  });

  it("names a host when the server knows no app", async () => {
    recordFetch(() => jsonAnswer(200, checkAnswer({ app: null, url: "https://app.test/v/v1?add=api.stripe.com" })));
    const answer = await session().requestService("api.stripe.com");
    expect(answer.line).toBe("Tap to add api.stripe.com: https://app.test/v/v1?add=api.stripe.com");
  });

  it.each(["allowed", "needs_approval"])("is ready when the check says %s, with no line", async (decision) => {
    recordFetch(() => jsonAnswer(200, checkAnswer({ decision, url: null })));
    expect(await session().requestService("gmail")).toEqual({ ready: true, url: null, app: { id: "gmail", name: "Gmail" }, line: null });
  });

  it("is not ready, with no line, when nothing is for a person to do", async () => {
    recordFetch(() => jsonAnswer(200, checkAnswer({ decision: "destination_refused", url: null, app: null })));
    expect(await session().requestService("gmail")).toEqual({ ready: false, url: null, app: null, line: null });
  });

  it("is not ready when the server cannot tell (503)", async () => {
    recordFetch(() => jsonAnswer(503, { decision: "unknown", reason: "The gateway could not decide." }));
    expect(await session().requestService("gmail")).toEqual({ ready: false, url: null, app: null, line: null });
  });
});

describe("the session's check({ service })", () => {
  it("sends the service alone, and passes url and app through", async () => {
    const calls = recordFetch(() => jsonAnswer(200, checkAnswer()));
    const answer = await session().check({ service: "api.stripe.com" });
    expect(calls[0]?.body).toEqual({ service: "api.stripe.com" });
    expect(answer).toMatchObject({ url: "https://app.test/v/v1?add=gmail", app: { id: "gmail", name: "Gmail" } });
  });

  it.each(["", "x".repeat(254)])("refuses a service of the wrong length before any call", async (service) => {
    const calls = recordFetch();
    await expect(session().check({ service })).rejects.toThrow("check: service must be an app id or a host");
    expect(calls).toEqual([]);
  });
});
