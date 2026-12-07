// Live test against a real OneCLI API. Skipped unless ONECLI_LIVE_URL and
// ONECLI_LIVE_KEY are set. ONECLI_LIVE_KEY_OTHER, when set, is a managing key
// of another organization, to prove it cannot see what this test makes.
//
// It makes one vault, one API key item and two agents, and deletes them all
// in afterAll, proving each is gone (404). Run: pnpm test:live
import { afterAll, describe, expect, it } from "vitest";
import {
  ConnectedAgent,
  OneCLI,
  OneCLIApiError,
  OneCLIError,
  SandboxAgent,
  type CreatedAgent,
  type Item,
  type Vault,
} from "../../src/index.js";

const url = process.env.ONECLI_LIVE_URL;
const key = process.env.ONECLI_LIVE_KEY;
const otherKey = process.env.ONECLI_LIVE_KEY_OTHER;
const run = url && key ? describe : describe.skip;

const statusOf = async (p: Promise<unknown>): Promise<number> => {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof OneCLIApiError) return e.statusCode;
    throw e;
  }
};

run("live: owner and agent parts", () => {
  const oc = new OneCLI({ key, url });
  const tag = `sdk-live-${Date.now().toString(36)}`;
  let vault: Vault | undefined;
  let item: Item | undefined;
  let agent: CreatedAgent | undefined;
  let sandboxAgent: ConnectedAgent | undefined;
  const cleanup: string[] = [];

  afterAll(async () => {
    if (sandboxAgent) {
      await sandboxAgent.disconnect().catch(() => undefined);
      expect(await statusOf(oc.agents.get(sandboxAgent.id))).toBe(404);
      cleanup.push(`sandbox agent ${sandboxAgent.id}: 404`);
    }
    if (agent) {
      await oc.agents.disconnect(agent.id).catch(() => undefined);
      expect(await statusOf(oc.agents.get(agent.id))).toBe(404);
      cleanup.push(`agent ${agent.id}: 404`);
    }
    if (item) {
      await oc.items.delete(item.id).catch(() => undefined);
      await oc.items.delete(item.id, { destroy: true }).catch(() => undefined);
      expect(await statusOf(oc.items.get(item.id))).toBe(404);
      cleanup.push(`item ${item.id}: 404`);
    }
    if (vault) {
      await oc.vaults.delete(vault.id).catch(() => undefined);
      expect(await statusOf(oc.vaults.get(vault.id))).toBe(404);
      const left = [];
      for await (const v of oc.vaults.iterate({ q: tag })) left.push(v.id);
      expect(left).toEqual([]);
      cleanup.push(`vault ${vault.id}: 404, none named ${tag} left`);
    }
    console.log(`live cleanup:\n  ${cleanup.join("\n  ")}`);
  });

  it("health answers", async () => {
    expect((await oc.health()).status).toBe("ok");
  });

  it("makes a vault, a key item and an agent with an expiry", async () => {
    vault = await oc.vaults.create({ name: tag });
    expect((await oc.vaults.get(vault.id)).agentCount).toBe(0);
    expect(vault.name).toBe(tag);

    item = await oc.items.create(vault.id, {
      kind: "api_key",
      name: `${tag}-key`,
      value: `live-test-value-${tag}`,
      hostPattern: "httpbin.org",
      injectionConfig: { headerName: "X-Live-Test" },
    });
    expect(item.kind).toBe("api_key");
    expect(JSON.stringify(await oc.items.get(item.id))).not.toContain("live-test-value");
    expect((await oc.items.list(vault.id)).data.map((i) => i.id)).toContain(item.id);

    const perms = await oc.items.setPermissions(item.id, { item: "allow" });
    expect(perms.item).toBe("allow");

    agent = await oc.agents.create({
      vaultId: vault.id,
      name: `${tag}-agent`,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    expect(agent.credential.startsWith("oc_agent_")).toBe(true);
    expect(agent.vaultId).toBe(vault.id);
    expect(typeof agent.gateway.address).toBe("string");
    expect((await oc.agents.list({ vault: vault.id })).data.map((a) => a.id)).toContain(agent.id);
  });

  it("the agent part sees its vault and its item, never a value", async () => {
    if (!agent || !vault || !item) throw new Error("setup failed");
    const me = OneCLI.agent({ credential: agent.credential, url });
    const status = await me.status();
    expect(status.id).toBe(agent.id);
    expect(status.vault.id).toBe(vault.id);
    expect(status.gateway).toEqual(agent.gateway);

    const items = (await me.items()).data;
    expect(items.map((i) => i.id)).toEqual([item.id]);
    expect(JSON.stringify(items)).not.toContain("live-test-value");

    const check = await me.check("GET", "https://httpbin.org/get");
    expect(["allowed", "unknown"]).toContain(check.decision);
    const none = await me.check("GET", "https://api.github.com/user");
    expect(["no_item", "unknown"]).toContain(none.decision);

    const req = await me.request("github");
    expect(req.path.startsWith(`/w/${vault.id}/connections?`)).toBe(true);
    const query = new URLSearchParams(req.path.slice(req.path.indexOf("?") + 1));
    expect(query.get("connect")).toBe("github");
    expect(query.get("agent_id")).toBe(agent.id);
    expect((await me.request("api.example.com")).path).toBe(`/w/${vault.id}`);
  });

  it("the agent credential cannot reach an owner call", async () => {
    if (!agent) throw new Error("setup failed");
    // The client refuses it before any call. Prove the server refuses it too.
    const raw = await fetch(`${url}/v2/vaults`, {
      headers: { Authorization: `Bearer ${agent.credential}` },
    });
    expect([401, 403]).toContain(raw.status);
  });

  it("finds a vault by its exact name, and says so when no vault has the name", async () => {
    if (!vault) throw new Error("setup failed");
    expect((await oc.vaults.getByName(tag)).id).toBe(vault.id);
    const none = await oc.vaults.getByName(`${tag}-no-such-vault`).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(none).toBeInstanceOf(OneCLIError);
  });

  it("an agent for a sandbox: a vault by name, a lifetime, and everything the sandbox needs", async () => {
    if (!vault) throw new Error("setup failed");
    const made = await oc.agents.create({ vaultName: tag, ttlSeconds: 300, provider: "sdk-live", kind: "test" });
    expect(made).toBeInstanceOf(ConnectedAgent);
    sandboxAgent = made;
    expect(made.vaultId).toBe(vault.id);
    const livesFor = (new Date(made.expiresAt ?? 0).getTime() - Date.now()) / 1000;
    expect(livesFor).toBeGreaterThan(290);
    expect(livesFor).toBeLessThan(330);

    // What can be printed holds no credential.
    expect(JSON.stringify(made)).not.toContain(made.credential);
    expect(made.setupCommand).not.toContain(made.credential);
    expect(made.env.ONECLI_AGENT_CREDENTIAL).toBe(made.credential);
    expect(made.env.ONECLI_API_HOST).toBe(url);

    // The SDK builds the environment itself. The served connect script writes
    // its own copy: every name it exports must be one the SDK gives too.
    const script = await (await fetch(`${url}/v1/install/connect`)).text();
    const scriptNames = [...new Set([...script.matchAll(/say "export ([A-Za-z_]+)=/g)].map((m) => m[1] ?? ""))];
    expect(scriptNames.length).toBeGreaterThanOrEqual(15);
    expect(Object.keys(made.env)).toEqual(expect.arrayContaining(scriptNames));
    // The setup command gives the script these two, so the files land where the environment points.
    expect(script).toContain("ONECLI_HOME");
    expect(script).toContain("ONECLI_PROFILE");
  });

  it("a credential you hold gives the same sandbox settings as the agent that was made", async () => {
    if (!sandboxAgent) throw new Error("setup failed");
    const held = await OneCLI.agent({ credential: sandboxAgent.credential, url }).sandbox();
    expect(held).toBeInstanceOf(SandboxAgent);
    expect(held).not.toBeInstanceOf(ConnectedAgent);
    expect(held.id).toBe(sandboxAgent.id);
    expect(held.vaultId).toBe(sandboxAgent.vaultId);
    expect(held.env).toEqual(sandboxAgent.env);
    expect(held.allowHosts).toEqual(sandboxAgent.allowHosts);
    expect(held.setupCommand).toBe(sandboxAgent.setupCommand);
    expect(held.baseUrl("httpbin.org")).toBe(sandboxAgent.baseUrl("httpbin.org"));
    expect(JSON.stringify(held)).not.toContain(sandboxAgent.credential);
  });

  it("the gateway takes the address form with the agent's credential, and refuses it without", async () => {
    if (!sandboxAgent || !item) throw new Error("setup failed");
    const base = sandboxAgent.baseUrl("httpbin.org");
    const bare = await fetch(`${base}/headers`);
    expect(bare.status).toBe(401);
    expect(bare.headers.get("x-onecli-decision")).toBe("unauthenticated");

    // A new agent can take a moment to reach the gateway.
    let res = await fetch(`${base}/headers`, { headers: { Authorization: `Bearer ${sandboxAgent.credential}` } });
    for (let i = 0; i < 5 && res.status === 401; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      res = await fetch(`${base}/headers`, { headers: { Authorization: `Bearer ${sandboxAgent.credential}` } });
    }
    // The gateway let the call through: it adds this header only when it refuses one.
    expect(res.headers.get("x-onecli-decision")).toBeNull();
    // httpbin.org echoes the headers it got. It is not ours, so only a good answer is read.
    if (res.status === 200) {
      const body = await res.text();
      expect(body).toContain(`live-test-value-${tag}`);
      expect(body).not.toContain(sandboxAgent.credential);
    }
  });

  it("disconnect is safe to call twice, and the agent is gone", async () => {
    if (!sandboxAgent) throw new Error("setup failed");
    await sandboxAgent.disconnect();
    await sandboxAgent.disconnect();
    expect(await statusOf(oc.agents.get(sandboxAgent.id))).toBe(404);
  });

  (otherKey ? it : it.skip)("another organization's key cannot see what this test made", async () => {
    if (!vault || !item || !agent) throw new Error("setup failed");
    const other = new OneCLI({ key: otherKey, url });
    expect(await statusOf(other.vaults.get(vault.id))).toBe(404);
    expect(await statusOf(other.items.get(item.id))).toBe(404);
    expect(await statusOf(other.agents.get(agent.id))).toBe(404);
  });
});
