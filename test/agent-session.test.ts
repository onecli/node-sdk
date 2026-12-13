import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { AgentSession, OneCLIError, SandboxSession } from "../src/index.js";
import type { StartedAgentSession } from "../src/index.js";
import { startedSession, tokenOf } from "./helpers/session.js";

const TOKEN = tokenOf("started0123456789");
const started = startedSession(TOKEN);

const make = (end: () => Promise<void> = async () => undefined, answer: StartedAgentSession = started): AgentSession =>
  new AgentSession(answer, { apiUrl: "https://api.onecli.sh", home: "/tmp/onecli", end });

describe("the agent session that agentSessions.create answers", () => {
  it("has every field of the server's answer", () => {
    const session = make();
    const { token, ...fields } = started;
    expect(session).toMatchObject(fields);
    expect(session.token).toBe(token);
    expect(session).toBeInstanceOf(SandboxSession);
  });

  it("gives the sandbox its environment, the setup line and the hosts to allow", () => {
    const session = make();
    expect(session.env.ONECLI_AGENT_TOKEN).toBe(TOKEN);
    expect(session.env.HTTPS_PROXY).toBe(`https://x:${TOKEN}@gateway.onecli.sh:443`);
    expect(session.env.ONECLI_API_HOST).toBe("https://api.onecli.sh");
    expect(session.env.ONECLI_AGENT_SESSION_ID).toBe("ses_1");
    expect(session.env.NODE_EXTRA_CA_CERTS).toBe("/tmp/onecli/gateway-ca.pem");
    expect(session.setupCommand).toContain("/v1/install/connect");
    expect(session.setupCommand).not.toContain(TOKEN);
    expect(session.allowHosts).toEqual(["gateway.onecli.sh", "api.onecli.sh"]);
    expect(session.baseUrl("api.example.com")).toBe("https://gateway.onecli.sh/r/api.example.com");
  });

  it("has no name from before: no credential, no agent id, no disconnect", () => {
    const session = make();
    expect("credential" in session).toBe(false);
    expect("disconnect" in session).toBe(false);
    expect(Object.keys(session.env).filter((name) => /CREDENTIAL|AGENT_ID/.test(name))).toEqual([]);
  });

  it("hands out a copy of env each time, so a change to one does not reach the next", () => {
    const session = make();
    const first = session.env;
    first.HTTPS_PROXY = "changed";
    delete first.ONECLI_AGENT_TOKEN;
    expect(session.env.HTTPS_PROXY).toBe(`https://x:${TOKEN}@gateway.onecli.sh:443`);
    expect(session.env.ONECLI_AGENT_TOKEN).toBe(TOKEN);
  });

  it("does not let the gateway or the list of services be changed", () => {
    const session = make();
    expect(Object.isFrozen(session.gateway)).toBe(true);
    expect(Object.isFrozen(session.services)).toBe(true);
  });

  it("holds its own copies of the vault, who started it and each service: none can be changed", () => {
    const answer = startedSession(TOKEN);
    const session = make(undefined, answer);
    expect(Object.isFrozen(session.vault)).toBe(true);
    expect(Object.isFrozen(session.startedBy)).toBe(true);
    expect(session.services).toHaveLength(1);
    for (const service of session.services) expect(Object.isFrozen(service)).toBe(true);
    // Copies, not the server's objects: a change to the answer does not reach the session.
    expect(session.vault).not.toBe(answer.vault);
    expect(session.startedBy).not.toBe(answer.startedBy);
    expect(session.services[0]).not.toBe(answer.services[0]);
    answer.vault.name = "changed";
    expect(session.vault).toEqual({ id: "vlt_1", name: "Production", logoUrl: null, color: "navy" });
  });

  it("can still be made and ended when the server's answer has no gateway, so the token is not lost", async () => {
    const end = vi.fn(async () => undefined);
    const odd: StartedAgentSession = JSON.parse(JSON.stringify({ ...started, gateway: undefined, services: undefined }));
    const session = make(end, odd);
    expect(session.token).toBe(TOKEN);
    expect(session.services).toEqual([]);
    expect(() => session.env).toThrow(OneCLIError);
    expect(() => session.allowHosts).toThrow(OneCLIError);
    await session.end();
    expect(end).toHaveBeenCalledOnce();
  });
});

describe("the token never shows by accident", () => {
  it.each<[string, (session: AgentSession) => string]>([
    ["JSON.stringify", (session) => JSON.stringify(session)],
    ["JSON.stringify inside another object", (session) => JSON.stringify({ session, list: [session] })],
    ["util.inspect, which console.log uses", (session) => inspect(session)],
    ["util.inspect with every option on", (session) => inspect(session, { showHidden: true, depth: null, getters: true })],
    ["util.inspect without the session's own printer", (session) => inspect(session, { customInspect: false, showHidden: true })],
    ["util.inspect inside another object", (session) => inspect({ wrapped: { session } }, { depth: null })],
    ["String()", (session) => String(session)],
    ["a template string", (session) => `${session}`],
    ["a spread", (session) => JSON.stringify({ ...session })],
    ["Object.entries", (session) => JSON.stringify(Object.entries(session))],
    ["an Error made from it", (session) => String(new Error(`failed for ${session}`))],
  ])("in %s", (_, show) => {
    const shown = show(make());
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain("started0123456789");
  });

  it("JSON shows the fields, [redacted] for the token, and no env", () => {
    const shown: unknown = JSON.parse(JSON.stringify(make()));
    expect(shown).toEqual({ ...started, token: "[redacted]" });
  });

  it("console.log's view names the token as [redacted]", () => {
    const shown = inspect(make());
    expect(shown).toContain("[redacted]");
    expect(shown).toContain("ses_1");
    expect(shown).not.toContain("HTTPS_PROXY");
  });

  it("is not an own field, so a copy of the object cannot carry it", () => {
    expect(Object.keys(make())).not.toContain("token");
    expect(Object.keys(make())).not.toContain("env");
  });

  it("prints its name and id", () => {
    expect(String(make())).toBe("AgentSession(ses_1)");
  });
});

describe("end", () => {
  it("ends this session", async () => {
    const end = vi.fn(async () => undefined);
    await make(end).end();
    expect(end).toHaveBeenCalledOnce();
  });

  it("called twice sends one call, and both callers get the same answer", async () => {
    const end = vi.fn(async () => undefined);
    const session = make(end);
    const first = session.end();
    const second = session.end();
    expect(second).toBe(first);
    await Promise.all([first, second]);
    await session.end();
    expect(end).toHaveBeenCalledOnce();
  });

  it("passes a failure on, and the next call tries again", async () => {
    const end = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("the network failed")).mockResolvedValue();
    const session = make(end);
    await expect(session.end()).rejects.toThrow("the network failed");
    await session.end();
    expect(end).toHaveBeenCalledTimes(2);
  });
});

describe("await using", () => {
  it("ends the session when the scope is left", async () => {
    const end = vi.fn(async () => undefined);
    const work = async (): Promise<string> => {
      await using session = make(end);
      expect(end).not.toHaveBeenCalled();
      return session.id;
    };
    await expect(work()).resolves.toBe("ses_1");
    expect(end).toHaveBeenCalledOnce();
  });

  it("ends it when the scope throws, and the scope's error is the one thrown", async () => {
    const end = vi.fn(async () => undefined);
    const failure = new Error("the work failed");
    const work = async (): Promise<void> => {
      await using session = make(end);
      void session;
      throw failure;
    };
    await expect(work()).rejects.toBe(failure);
    expect(end).toHaveBeenCalledOnce();
  });

  it("does not hide the scope's error behind an end that fails too", async () => {
    const end = vi.fn(async () => {
      throw new Error("the end failed");
    });
    const failure = new Error("the work failed");
    const work = async (): Promise<void> => {
      await using session = make(end);
      void session;
      throw failure;
    };
    // Not a SuppressedError that wraps both: the very error the work threw.
    await expect(work()).rejects.toBe(failure);
    expect(end).toHaveBeenCalledOnce();
  });

  it("drops an end that fails on the way out, and end() can still be called to hear of it", async () => {
    const end = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("the end failed")).mockResolvedValue();
    let kept: AgentSession | undefined;
    const work = async (): Promise<void> => {
      await using session = make(end);
      kept = session;
    };
    await expect(work()).resolves.toBeUndefined();
    await expect(kept?.end()).resolves.toBeUndefined();
    expect(end).toHaveBeenCalledTimes(2);
  });

  it("does nothing more when end() was already called in the scope", async () => {
    const end = vi.fn(async () => undefined);
    const work = async (): Promise<void> => {
      await using session = make(end);
      await session.end();
    };
    await work();
    expect(end).toHaveBeenCalledOnce();
  });
});
