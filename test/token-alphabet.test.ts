import { describe, expect, it } from "vitest";
import { OneCLI } from "../src/index.js";
import { redact } from "../src/errors.js";
import { buildSessionEnv, DEFAULT_HOME, type SessionEnvInput } from "../src/session-env.js";
import { TOKEN_CHARS } from "../src/token-prefixes.js";

// A token as the server makes one: the prefix, a 12 character id of small
// letters and 2 to 7, an underscore, and a 43 character secret of letters
// and digits. Made from parts, so no token-shaped text is in this file.
const ID = "abcdefgh2345";
const SECRET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefg";
const TOKEN = ["oc", "agent", ID, SECRET].join("_");
const AUTH_KEY = ["oc", "auth", ID, SECRET].join("_");

const envOf = (token: string): SessionEnvInput => ({
  token,
  sessionId: "agt_0123",
  vaultId: "vlt_4567",
  gateway: { address: "gateway.onecli.sh:443", scheme: "https" },
  apiUrl: "https://api.onecli.sh",
  home: DEFAULT_HOME,
});

describe("one alphabet for a token", () => {
  it("is the server's: letters, digits and the underscore", () => {
    expect(ID).toHaveLength(12);
    expect(SECRET).toHaveLength(43);
    expect(new RegExp(`^[${TOKEN_CHARS}]+$`).test(TOKEN)).toBe(true);
    expect(TOKEN_CHARS).toBe("A-Za-z0-9_");
  });

  it("a token of the real shape passes the session's check and the environment's, and is hidden whole", () => {
    expect(() => OneCLI.agentSession({ token: TOKEN })).not.toThrow();
    expect(buildSessionEnv(envOf(TOKEN)).ONECLI_AGENT_TOKEN).toBe(TOKEN);
    expect(redact(`before ${TOKEN} after`)).toBe("before [redacted] after");
  });

  it("an auth key of the real shape passes the identity part's check, and is hidden whole", () => {
    expect(() => OneCLI.identity({ authKey: AUTH_KEY })).not.toThrow();
    expect(redact(`before ${AUTH_KEY} after`)).toBe("before [redacted] after");
    expect(redact(`https://api.test/v2/identity?key=${AUTH_KEY}`)).toBe("https://api.test/v2/identity?key=[redacted]");
  });

  it.each([".", "-"])("refuses an auth key with a %s in it: what the check lets through is hidden whole", (extra) => {
    const bad = `${AUTH_KEY}${extra}tail`;
    expect(() => OneCLI.identity({ authKey: bad })).toThrow("The auth key has characters a key never has.");
    expect(redact(bad)).toBe(`[redacted]${extra}tail`);
  });

  // What a check lets through, redact hides whole: a character redact stops
  // at is a character both checks refuse.
  it.each([".", "-"])("refuses a token with a %s in it, in both checks", (extra) => {
    const bad = `${TOKEN}${extra}tail`;
    expect(() => OneCLI.agentSession({ token: bad })).toThrow("characters a token never has");
    expect(() => buildSessionEnv(envOf(bad))).toThrow("no agent session token that is safe to use");
    expect(redact(bad)).toBe(`[redacted]${extra}tail`);
  });
});
