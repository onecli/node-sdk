import { inspect } from "node:util";
import { describe, expect, it, vi, afterEach } from "vitest";
import { OneCLI, OneCLIApiError, OneCLIError, TOKEN_PREFIXES } from "../src/index.js";
import { redact } from "../src/errors.js";
import { jsonAnswer, recordFetch } from "./helpers/record.js";
import { authKey, authKeyOf, errorBody, sessionSelf, startedSession, tokenOf } from "./helpers/session.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("redact", () => {
  it("keeps the SDK's own prefix hints readable", () => {
    expect(() => new OneCLI({ key: "oc_agent_abcdefghijkl" })).toThrow("managing key (oc_key_...)");
  });

  it.each([
    "oc_key_abcdefghijkl_0123456789",
    "oc_agent_abcdefghijkl_0123456789",
    "oc_auth_abcdefghijkl_0123456789",
    "oc_poll_0123456789abcdef",
    "oc_scim_0123456789abcdef",
    // Keys made before the prefixes: `oc_` or `oc_org_` and 64 hex characters.
    `oc_${"0123456789abcdef".repeat(4)}`,
    `oc_org_${"0123456789abcdef".repeat(4)}`,
  ])("removes every token family the server issues: %s", (token) => {
    expect(redact(`a ${token} b`)).toBe("a [redacted] b");
    expect(redact(`Bearer=${token}`)).toBe("Bearer=[redacted]");
  });

  it("removes a 1Password service account token and a Bitwarden pairing code", () => {
    expect(redact("a ops_eyJhbGciOiJ9.x-y_z+w/v= b")).toBe("a [redacted] b");
    expect(redact(`a ${"ab".repeat(32)}_${"CD".repeat(32)} b`)).toBe("a [redacted] b");
    expect(redact("the ops_ word and a sha256 " + "ab".repeat(32))).toBe("the ops_ word and a sha256 " + "ab".repeat(32));
  });

  it("removes URL user info and leaves plain words", () => {
    expect(redact("http://x:oc_agent_abcdefgh123@gw:1")).toBe("http://[redacted]@gw:1");
    expect(redact("the process_id oc_ is fine")).toBe("the process_id oc_ is fine");
    expect(redact("doc_string and taco_tuesday")).toBe("doc_string and taco_tuesday");
  });

  it("covers error details too", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "validation_failed",
            message: "bad",
            details: [{ field: "x", issue: "y", message: "got oc_scim_0123456789abcdef" }, { junk: 1 }],
            requestId: null,
          },
        }),
        { status: 422 },
      ),
    );
    const e = (await new OneCLI({ key: "oc_key_x", url: "https://api.test" }).vaults.list().catch((x: unknown) => x)) as OneCLIApiError;
    expect(e.details).toEqual([{ field: "x", issue: "y", message: "got [redacted]" }]);
  });

  it.each([
    ["a scheme glued to a word with an underscore", "see_postgres://user:hunter2@host/x", "see_postgres://[redacted]@host/x"],
    ["a scheme glued to a digit", "1https://user:hunter2@host/x", "1https://[redacted]@host/x"],
    ["a run of 40 letters before the ://", `${"a".repeat(40)}://user:hunter2@host/x`, `${"a".repeat(40)}://[redacted]@host/x`],
    ["an upper case scheme", "HTTPS://user:hunter2@host/x", "HTTPS://[redacted]@host/x"],
  ])("removes URL user info after %s", (_name, text, hidden) => {
    expect(redact(text)).toBe(hidden);
  });

  it("leaves a URL with no user info, and an @ after the host, as they are", () => {
    expect(redact("GET https://api.example.com/v1/users/a@b.test failed")).toBe(
      "GET https://api.example.com/v1/users/a@b.test failed",
    );
    expect(redact("see https://docs.example.com or write to help@example.com")).toBe(
      "see https://docs.example.com or write to help@example.com",
    );
  });

  it("reads a very long text once", () => {
    // 400 000 short words: a pattern that starts again at every word would take minutes.
    const long = "a.".repeat(400_000);
    const started = Date.now();
    expect(redact(`${long} https://u:pw@h`)).toBe(`${long} https://[redacted]@h`);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("reads a very long run of schemes once", () => {
    const long = "a://".repeat(100_000);
    const started = Date.now();
    expect(redact(`${long}u:pw@h`)).toBe(`${long}[redacted]@h`);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("hides every prefix in TOKEN_PREFIXES with one character after it, and leaves the bare prefix", () => {
    for (const prefix of Object.values(TOKEN_PREFIXES)) {
      expect(redact(`a ${prefix}x b`)).toBe("a [redacted] b");
      expect(redact(`a key (${prefix}...) b`)).toBe(`a key (${prefix}...) b`);
    }
  });

  it("keeps every hint the SDK itself writes, word for word", () => {
    const messages = [
      () => new OneCLI({ key: tokenOf("abcdefgh") }),
      () => new OneCLI({ key: "oc_poll_abcdefgh" }),
      () => OneCLI.agentSession({ token: "not-a-token" }),
      () => new OneCLI({ key: authKeyOf("abcdefgh") }),
      () => OneCLI.identity({ authKey: "not-a-key" }),
      () => OneCLI.identity({ authKey: tokenOf("abcdefgh") }),
    ].map((make) => {
      try {
        make();
        return "";
      } catch (e) {
        return e instanceof Error ? e.message : "";
      }
    });
    expect(messages[0]).toContain("needs a managing key (oc_key_...)");
    expect(messages[1]).toContain("needs a managing key (oc_key_...)");
    expect(messages[2]).toContain("an agent session's token (oc_agent_...)");
    expect(messages[3]).toContain("needs a managing key (oc_key_...)");
    expect(messages[4]).toContain("a machine's auth key (oc_auth_...)");
    expect(messages[5]).toContain("a machine's auth key (oc_auth_...)");
    for (const m of messages) expect(m).not.toContain("[redacted]");
  });

  it.each([`oc_${"0123456789abcdef".repeat(4)}`, `oc_org_${"0123456789abcdef".repeat(4)}`])(
    "the owner part takes a key made before the prefixes",
    (key) => {
      expect(() => new OneCLI({ key })).not.toThrow();
    },
  );

  it.each(["oc_poll_abc", "oc_scim_abc", "oc_auth_abc"])("the owner part refuses %s", (key) => {
    expect(() => new OneCLI({ key })).toThrow(/managing key/);
  });
});

// Every object of the package that holds a key, a session's token or a poll token,
// made through the public client, and every way a program might print one.
describe("an object that holds a token never shows it", () => {
  const URL_ = "https://api.test";
  const KEY = ["oc", "key", "redacttest0123456789"].join("_");
  const TOKEN = tokenOf("redacttest0123456789");
  const POLL = ["oc", "poll", "redacttest0123456789"].join("_");
  const AUTH_KEY = authKeyOf("redacttest0123456789");
  const SECRETS = [TOKEN, POLL, KEY, AUTH_KEY, "redacttest0123456789"];

  const requestStarted = {
    id: "asr_1",
    userCode: "BCDF-GHJK",
    verificationUrl: "https://app.test/connect",
    pollToken: POLL,
    expiresAt: "2099-01-01T00:00:00.000Z",
    interval: 5,
  };

  const holders: Record<string, () => Promise<object>> = {
    "the owner part": async () => new OneCLI({ key: KEY, url: URL_ }),
    "the session's own part": async () => OneCLI.agentSession({ token: TOKEN, url: URL_ }),
    "the identity part": async () => OneCLI.identity({ authKey: AUTH_KEY, url: URL_ }),
    "CreatedAuthKey from authKeys.create": async () => {
      recordFetch(() => jsonAnswer(201, { ...authKey(), key: AUTH_KEY }));
      return new OneCLI({ key: KEY, url: URL_ }).authKeys.create("idn_1", { name: "runner" });
    },
    "AgentSession from the identity part": async () => {
      recordFetch(() => jsonAnswer(201, startedSession(TOKEN)));
      return OneCLI.identity({ authKey: AUTH_KEY, url: URL_ }).agentSessions.create({ services: "all" });
    },
    "AgentSession from agentSessions.create": async () => {
      recordFetch(() => jsonAnswer(201, startedSession(TOKEN)));
      return new OneCLI({ key: KEY, url: URL_ }).agentSessions.create({ vaultId: "vlt_1", services: "all" });
    },
    "SandboxSession from sandbox()": async () => {
      recordFetch(() => jsonAnswer(200, sessionSelf()));
      return OneCLI.agentSession({ token: TOKEN, url: URL_ }).sandbox();
    },
    AgentSessionRequest: async () => {
      recordFetch(() => jsonAnswer(201, requestStarted));
      return OneCLI.requestSession({}, { url: URL_ });
    },
    "AgentSession from a request's wait()": async () => {
      recordFetch((call) => (call.path.endsWith("/token") ? jsonAnswer(200, startedSession(TOKEN)) : jsonAnswer(201, requestStarted)));
      const request = await OneCLI.requestSession({}, { url: URL_ });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const waiting = request.wait();
      await vi.advanceTimersByTimeAsync(5000);
      return waiting;
    },
  };

  const views: Record<string, (holder: object) => string> = {
    "JSON.stringify": (holder) => JSON.stringify(holder),
    "JSON.stringify inside another object": (holder) => JSON.stringify({ holder, list: [holder] }),
    "util.inspect": (holder) => inspect(holder),
    "util.inspect with every option on": (holder) => inspect(holder, { showHidden: true, depth: null, getters: true }),
    "util.inspect without the object's own printer": (holder) => inspect(holder, { customInspect: false, showHidden: true, depth: null }),
    "String()": (holder) => String(holder),
    "a spread": (holder) => JSON.stringify({ ...holder }),
    "Object.entries": (holder) => JSON.stringify(Object.entries(holder)),
    "an Error made from it": (holder) => {
      const error = new OneCLIError(`failed for ${String(holder)} ${JSON.stringify(holder)}`);
      return `${String(error)} ${error.stack ?? ""} ${inspect(error)}`;
    },
  };

  const cases = Object.keys(holders).flatMap((holder) => Object.keys(views).map((view) => [holder, view] as const));

  it.each(cases)("%s, in %s", async (holder, view) => {
    const shown = views[view]!(await holders[holder]!());
    for (const secret of SECRETS) expect(shown).not.toContain(secret);
  });

  it.each([
    ["agentSessions.create", () => new OneCLI({ key: KEY, url: URL_, maxRetries: 0 }).agentSessions.create({ vaultId: "v", services: "all" })],
    ["the session's own status", () => OneCLI.agentSession({ token: TOKEN, url: URL_, maxRetries: 0 }).status()],
    ["check", () => OneCLI.agentSession({ token: TOKEN, url: URL_, maxRetries: 0 }).check("GET", "https://api.example.com/x")],
    ["end", () => OneCLI.agentSession({ token: TOKEN, url: URL_, maxRetries: 0 }).end()],
    ["requestSession", () => OneCLI.requestSession({}, { url: URL_, maxRetries: 0 })],
    ["authKeys.create", () => new OneCLI({ key: KEY, url: URL_, maxRetries: 0 }).authKeys.create("idn_1", { name: "runner" })],
    ["the identity part's me", () => OneCLI.identity({ authKey: AUTH_KEY, url: URL_, maxRetries: 0 }).me()],
    ["the identity part's start", () => OneCLI.identity({ authKey: AUTH_KEY, url: URL_, maxRetries: 0 }).agentSessions.create({ services: "all" })],
  ])("an error of %s that quotes a token back keeps it out of every view", async (_, call) => {
    const quoted = `bad ${TOKEN} and ${POLL} with ${KEY} and ${AUTH_KEY} via https://x:${TOKEN}@gw.test:443`;
    recordFetch(() => jsonAnswer(400, { error: { ...(errorBody("bad_request", quoted) as { error: object }).error, details: [{ field: "f", issue: "i", message: quoted }] } }));
    const error: unknown = await call().then(
      () => new Error("no error"),
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(OneCLIApiError);
    const e = error as OneCLIApiError;
    const shown = [e.message, e.reason, String(e), e.stack ?? "", JSON.stringify(e), inspect(e, { depth: null }), JSON.stringify(e.details), e.url].join(" ");
    for (const secret of SECRETS) expect(shown).not.toContain(secret);
  });
});
