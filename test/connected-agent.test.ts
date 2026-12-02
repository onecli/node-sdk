import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { ConnectedAgent, OneCLIApiError, OneCLIError } from "../src/index.js";
import type { CreatedAgent } from "../src/index.js";

// Made from parts, so no key-shaped text is in this file.
const CRED = ["oc", "agent", "connected0123456789"].join("_");

const created: CreatedAgent = {
  id: "agt_1",
  name: "box",
  vaultId: "vlt_1",
  runtime: "linux",
  provider: "e2b",
  kind: "claude",
  createdAt: "2026-12-02T12:00:00.000Z",
  expiresAt: "2026-12-02T13:00:15.000Z",
  gateway: { address: "gateway.onecli.sh:443", scheme: "https" },
  credential: CRED,
};

const apiError = (statusCode: number): OneCLIApiError =>
  new OneCLIApiError(`status ${statusCode}`, {
    url: "https://api.onecli.sh/v2/agents/agt_1",
    statusCode,
    code: "x",
    details: [],
    requestId: null,
    retryAfter: null,
  });

const make = (
  disconnect: (id: string) => Promise<void> = async () => undefined,
  answer: CreatedAgent = created,
): ConnectedAgent => new ConnectedAgent(answer, { apiUrl: "https://api.onecli.sh", home: "/tmp/onecli", disconnect });

describe("the agent that agents.create answers", () => {
  it("has the server's fields", () => {
    const agent = make();
    expect(agent).toMatchObject({
      id: "agt_1",
      name: "box",
      vaultId: "vlt_1",
      runtime: "linux",
      provider: "e2b",
      kind: "claude",
      createdAt: "2026-12-02T12:00:00.000Z",
      expiresAt: "2026-12-02T13:00:15.000Z",
      gateway: { address: "gateway.onecli.sh:443", scheme: "https" },
    });
    expect(agent.credential).toBe(CRED);
  });

  it("gives the sandbox its environment, the setup line and the hosts to allow", () => {
    const agent = make();
    expect(agent.env.ONECLI_AGENT_CREDENTIAL).toBe(CRED);
    expect(agent.env.HTTPS_PROXY).toBe(`https://x:${CRED}@gateway.onecli.sh:443`);
    expect(agent.env.ONECLI_API_HOST).toBe("https://api.onecli.sh");
    expect(agent.env.ONECLI_AGENT_ID).toBe("agt_1");
    expect(agent.env.NODE_EXTRA_CA_CERTS).toBe("/tmp/onecli/gateway-ca.pem");
    expect(agent.setupCommand).toContain("/v1/install/connect");
    expect(agent.setupCommand).not.toContain(CRED);
    expect(agent.allowHosts).toEqual(["gateway.onecli.sh", "api.onecli.sh"]);
    expect(agent.baseUrl("api.example.com")).toBe("https://gateway.onecli.sh/r/api.example.com");
  });

  it("hands out a copy of env each time, so a change to one does not reach the next", () => {
    const agent = make();
    const first = agent.env;
    first.HTTPS_PROXY = "changed";
    delete first.ONECLI_AGENT_CREDENTIAL;
    expect(agent.env.HTTPS_PROXY).toBe(`https://x:${CRED}@gateway.onecli.sh:443`);
    expect(agent.env.ONECLI_AGENT_CREDENTIAL).toBe(CRED);
  });

  it("does not let the gateway be changed", () => {
    const agent = make();
    expect(Object.isFrozen(agent.gateway)).toBe(true);
  });

  it("can still be made and disconnected when the server's answer has no gateway", async () => {
    const disconnect = vi.fn(async () => undefined);
    const odd: CreatedAgent = JSON.parse(JSON.stringify({ ...created, gateway: undefined }));
    const agent = make(disconnect, odd);
    expect(() => agent.env).toThrow(OneCLIError);
    expect(() => agent.allowHosts).toThrow(OneCLIError);
    await agent.disconnect();
    expect(disconnect).toHaveBeenCalledWith("agt_1");
  });
});

describe("the credential never shows by accident", () => {
  it.each<[string, (agent: ConnectedAgent) => string]>([
    ["JSON.stringify", (agent) => JSON.stringify(agent)],
    ["JSON.stringify inside another object", (agent) => JSON.stringify({ agent, list: [agent] })],
    ["util.inspect, which console.log uses", (agent) => inspect(agent)],
    ["util.inspect with every option on", (agent) => inspect(agent, { showHidden: true, depth: null, getters: true })],
    ["util.inspect without the agent's own printer", (agent) => inspect(agent, { customInspect: false, showHidden: true })],
    ["util.inspect inside another object", (agent) => inspect({ wrapped: { agent } }, { depth: null })],
    ["String()", (agent) => String(agent)],
    ["a template string", (agent) => `${agent}`],
    ["a spread", (agent) => JSON.stringify({ ...agent })],
    ["Object.entries", (agent) => JSON.stringify(Object.entries(agent))],
    ["an Error made from it", (agent) => String(new Error(`failed for ${agent}`))],
  ])("in %s", (_, show) => {
    const shown = show(make());
    expect(shown).not.toContain(CRED);
    expect(shown).not.toContain("connected0123456789");
  });

  it("JSON shows the fields, [redacted] for the credential, and no env", () => {
    const shown: unknown = JSON.parse(JSON.stringify(make()));
    expect(shown).toEqual({ ...created, credential: "[redacted]" });
  });

  it("console.log's view names the credential as [redacted]", () => {
    const shown = inspect(make());
    expect(shown).toContain("[redacted]");
    expect(shown).toContain("agt_1");
    expect(shown).not.toContain("HTTPS_PROXY");
  });

  it("is not an own field, so a copy of the object cannot carry it", () => {
    expect(Object.keys(make())).not.toContain("credential");
    expect(Object.keys(make())).not.toContain("env");
  });
});

describe("disconnect", () => {
  it("disconnects this agent", async () => {
    const disconnect = vi.fn(async () => undefined);
    await make(disconnect).disconnect();
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("agt_1");
  });

  it("called twice sends one call", async () => {
    const disconnect = vi.fn(async () => undefined);
    const agent = make(disconnect);
    await Promise.all([agent.disconnect(), agent.disconnect()]);
    await agent.disconnect();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("counts an agent that is already gone (404) as done", async () => {
    const disconnect = vi.fn(async () => {
      throw apiError(404);
    });
    const agent = make(disconnect);
    await expect(agent.disconnect()).resolves.toBeUndefined();
    await agent.disconnect();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("passes any other failure on, and the next call tries again", async () => {
    const disconnect = vi
      .fn<(id: string) => Promise<void>>()
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValueOnce(undefined);
    const agent = make(disconnect);
    await expect(agent.disconnect()).rejects.toMatchObject({ statusCode: 503 });
    await expect(agent.disconnect()).resolves.toBeUndefined();
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it("is what Symbol.asyncDispose does", async () => {
    const disconnect = vi.fn(async () => undefined);
    const agent = make(disconnect);
    await agent[Symbol.asyncDispose]();
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("agt_1");
  });

  it("happens when an `await using` scope ends, on an error too", async () => {
    const disconnect = vi.fn(async () => undefined);
    const work = async (): Promise<void> => {
      await using agent = make(disconnect);
      expect(agent.id).toBe("agt_1");
      expect(disconnect).not.toHaveBeenCalled();
      throw new Error("the work failed");
    };
    await expect(work()).rejects.toThrow("the work failed");
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("agt_1");
  });
});
