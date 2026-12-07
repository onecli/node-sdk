// OneCLIAgent#sandbox: a sandbox's settings for an agent credential the
// caller already holds, through the public client against a fetch stub.
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OneCLI, OneCLIApiError, OneCLIError, SandboxAgent } from "../src/index.js";
import { jsonAnswer, recordFetch } from "./helpers/record.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const CRED = ["oc", "agent", "heldcredential0123456789"].join("_");

const self = {
  id: "agt_1",
  name: "research-bot",
  runtime: "linux",
  provider: "boat",
  expiresAt: "2026-12-07T13:00:00.000Z",
  vault: { id: "vlt_1", name: "Personal" },
  gateway: { address: "gw.test:443", scheme: "https" },
};

const me = (options: { url?: string; maxRetries?: number } = {}) =>
  OneCLI.agent({ credential: CRED, url: URL_, ...options });

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_CREDENTIAL", "ONECLI_API_HOST"]) vi.stubEnv(v, "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("sandbox, for a credential you hold", () => {
  it("makes one call and answers the agent with everything the sandbox needs", async () => {
    const calls = recordFetch(() => jsonAnswer(200, self));
    const agent = await me().sandbox();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v2/agents/me"]);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${CRED}`);
    expect(agent).toBeInstanceOf(SandboxAgent);
    expect(agent).toMatchObject({
      id: "agt_1",
      name: "research-bot",
      vaultId: "vlt_1",
      runtime: "linux",
      provider: "boat",
      expiresAt: "2026-12-07T13:00:00.000Z",
      gateway: { address: "gw.test:443", scheme: "https" },
    });
    expect(agent.credential).toBe(CRED);
    expect(agent.env).toMatchObject({
      ONECLI_AGENT_CREDENTIAL: CRED,
      ONECLI_AGENT_ID: "agt_1",
      ONECLI_VAULT_ID: "vlt_1",
      ONECLI_API_HOST: URL_,
      HTTPS_PROXY: `https://x:${CRED}@gw.test:443`,
      NODE_EXTRA_CA_CERTS: "/tmp/onecli/gateway-ca.pem",
      SSL_CERT_FILE: "/tmp/onecli/ca-bundle.pem",
    });
    expect(agent.setupCommand).toContain("/v1/install/connect");
    expect(agent.setupCommand).not.toContain(CRED);
    expect(agent.allowHosts).toEqual(["gw.test", "api.test"]);
    expect(agent.baseUrl("api.example.com")).toBe("https://gw.test/r/api.example.com");
  });

  it("puts the certificate files in the home it is given", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const agent = await me().sandbox({ home: "/home/user/.onecli/" });
    expect(agent.env.ONECLI_HOME).toBe("/home/user/.onecli");
    expect(agent.env.NODE_EXTRA_CA_CERTS).toBe("/home/user/.onecli/gateway-ca.pem");
  });

  it("uses ONECLI_API_HOST for the API, the way a sandbox that ran onecli connect has it", async () => {
    vi.stubEnv("ONECLI_API_HOST", "https://host.test");
    vi.stubEnv("ONECLI_AGENT_CREDENTIAL", CRED);
    const calls = recordFetch(() => jsonAnswer(200, self));
    const agent = await OneCLI.agent().sandbox();
    expect(calls).toHaveLength(1);
    expect(agent.env.ONECLI_API_HOST).toBe("https://host.test");
    expect(agent.allowHosts).toEqual(["gw.test", "host.test"]);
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
    ["an agent id that is not safe in a shell", { id: "agt_1; rm -rf /" }],
    ["no vault", { vault: undefined }],
    ["a vault id that is not safe in a shell", { vault: { id: "$(id)", name: "x" } }],
  ])("fails at the call when the server's answer has %s", async (_, change) => {
    recordFetch(() => jsonAnswer(200, { ...self, ...change }));
    const error: unknown = await me().sandbox().then(
      () => "no error",
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(OneCLIError);
    expect(String(error)).not.toContain(CRED);
  });

  it("passes the server's refusal on, with the credential kept out of it", async () => {
    recordFetch(() =>
      jsonAnswer(401, { error: { code: "unauthenticated", message: `bad ${CRED}`, details: [], requestId: null } }),
    );
    const error: unknown = await me({ maxRetries: 0 }).sandbox().then(
      () => "no error",
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(OneCLIApiError);
    expect(error).toMatchObject({ statusCode: 401, code: "unauthenticated" });
    expect(String(error)).not.toContain(CRED);
  });

  it("takes the call's options: a signal stops it", async () => {
    recordFetch(() => jsonAnswer(200, self));
    await expect(me().sandbox({ signal: AbortSignal.abort() })).rejects.toThrow("cancelled");
  });

  it("never shows the credential by accident", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const agent = await me().sandbox();
    for (const shown of [
      JSON.stringify(agent),
      inspect(agent, { showHidden: true, depth: null, getters: true }),
      inspect(agent, { customInspect: false, showHidden: true }),
      String(agent),
      JSON.stringify({ ...agent }),
      JSON.stringify(Object.entries(agent)),
    ]) {
      expect(shown).not.toContain(CRED);
    }
    expect(JSON.parse(JSON.stringify(agent))).toEqual({
      id: "agt_1",
      name: "research-bot",
      vaultId: "vlt_1",
      runtime: "linux",
      provider: "boat",
      expiresAt: "2026-12-07T13:00:00.000Z",
      gateway: { address: "gw.test:443", scheme: "https" },
      credential: "[redacted]",
    });
    expect(String(agent)).toBe("SandboxAgent(agt_1)");
  });

  it("cannot disconnect the agent: only a person can", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const agent = await me().sandbox();
    expect("disconnect" in agent).toBe(false);
    expect(Symbol.asyncDispose in agent).toBe(false);
  });

  it("hands out a copy of env each time", async () => {
    recordFetch(() => jsonAnswer(200, self));
    const agent = await me().sandbox();
    const first = agent.env;
    first.HTTPS_PROXY = "changed";
    expect(agent.env.HTTPS_PROXY).toBe(`https://x:${CRED}@gw.test:443`);
    expect(Object.isFrozen(agent.gateway)).toBe(true);
  });
});
