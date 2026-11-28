// Live test against a real OneCLI API. Skipped unless ONECLI_LIVE_URL and
// ONECLI_LIVE_KEY are set. ONECLI_LIVE_KEY_OTHER, when set, is a managing key
// of another organization, to prove it cannot see what this test makes.
//
// It makes one vault, one API key item and one agent, and deletes all three
// in afterAll, proving each is gone (404). Run: pnpm test:live
import { afterAll, describe, expect, it } from "vitest";
import { OneCLI, OneCLIApiError, type CreatedAgent, type Item, type Vault } from "../../src/index.js";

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
  const cleanup: string[] = [];

  afterAll(async () => {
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
    expect((await oc.vaults.get(vault.id)).legacyAgentCount).toBe(0);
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
    expect(req.path).toBe(`/w/${vault.id}`);
  });

  it("the agent credential cannot reach an owner call", async () => {
    if (!agent) throw new Error("setup failed");
    // The client refuses it before any call. Prove the server refuses it too.
    const raw = await fetch(`${url}/v2/vaults`, {
      headers: { Authorization: `Bearer ${agent.credential}` },
    });
    expect([401, 403]).toContain(raw.status);
  });

  (otherKey ? it : it.skip)("another organization's key cannot see what this test made", async () => {
    if (!vault || !item || !agent) throw new Error("setup failed");
    const other = new OneCLI({ key: otherKey, url });
    expect(await statusOf(other.vaults.get(vault.id))).toBe(404);
    expect(await statusOf(other.items.get(item.id))).toBe(404);
    expect(await statusOf(other.agents.get(agent.id))).toBe(404);
  });
});
