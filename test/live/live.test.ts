// Live test against a real OneCLI API. Skipped unless ONECLI_LIVE_URL and
// ONECLI_LIVE_KEY are set. ONECLI_LIVE_KEY is a key with manage and WITHOUT
// approve: the test proves such a key cannot see or answer an access
// request, and it stops before its first case when the key has approve. Two
// more keys are optional: ONECLI_LIVE_KEY_APPROVE, a key with approve of the
// same organization, to answer an access request (that case is skipped
// without it), and ONECLI_LIVE_KEY_OTHER, a managing key of another
// organization, to prove it cannot see what this test makes.
//
// It makes one vault, two API key services, two agent sessions and one
// identity with one auth key, and ends or deletes them all. Run: pnpm test:live
//
// The identity part has a block of its own, skipped unless ONECLI_LIVE_URL
// and ONECLI_LIVE_AUTH_KEY are set: an auth key of a vault's identity. It
// starts one session with no service and ends it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AgentSession,
  CreatedAuthKey,
  OneCLI,
  OneCLIApiError,
  OneCLIError,
  SandboxSession,
  type AccessRequest,
  type ListAgentSessionsOptions,
  type OneCLIIdentity,
  type Service,
  type Vault,
} from "../../src/index.js";

const url = process.env.ONECLI_LIVE_URL;
const key = process.env.ONECLI_LIVE_KEY;
const approveKey = process.env.ONECLI_LIVE_KEY_APPROVE;
const otherKey = process.env.ONECLI_LIVE_KEY_OTHER;
const liveAuthKey = process.env.ONECLI_LIVE_AUTH_KEY;
const run = url && key ? describe : describe.skip;
const runIdentity = url && liveAuthKey ? describe : describe.skip;

/**
 * A managing call sent by hand with any bearer: the SDK's identity part has
 * no such call. A server that wrongly makes the vault is asked to delete it
 * with the same bearer, so the test leaves nothing behind.
 */
const makeVaultWith = async (bearer: string): Promise<Response> => {
  const headers = { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" };
  const answer = await fetch(`${url}/v2/vaults`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "sdk-live-never-made" }),
  });
  if (answer.status === 201) {
    const made: unknown = await answer.clone().json();
    if (typeof made === "object" && made !== null && "id" in made && typeof made.id === "string") {
      await fetch(`${url}/v2/vaults/${encodeURIComponent(made.id)}`, { method: "DELETE", headers });
    }
  }
  return answer;
};

const statusOf = async (p: Promise<unknown>): Promise<number> => {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof OneCLIApiError) return e.statusCode;
    throw e;
  }
};

run("live: the owner part and a session's own part", () => {
  const oc = new OneCLI({ key, url });
  const tag = `sdk-live-${Date.now().toString(36)}`;
  let vault: Vault | undefined;
  let given: Service | undefined;
  let held: Service | undefined;
  let session: AgentSession | undefined;
  let sandboxSession: AgentSession | undefined;
  let asked: AccessRequest | undefined;
  let more: AccessRequest | undefined;
  const cleanup: string[] = [];

  const newKey = (vaultId: string, name: string, hostPattern: string): Promise<Service> =>
    oc.services.create(vaultId, {
      kind: "api_key",
      name,
      value: `live-test-value-${tag}`,
      hostPattern,
      injectionConfig: { headerName: "X-Live-Test" },
    });

  // The keys must be the ones the cases assume, or a right answer reads as a bug.
  // `mayList` is what the key should be able to do with the access request list.
  const checkKey = async (name: string, client: OneCLI, mayList: boolean, wrong: string): Promise<void> => {
    let status: number;
    try {
      status = await statusOf(client.accessRequests.list({ limit: 1 }));
    } catch (error) {
      throw new Error(`Could not check ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (status === (mayList ? 200 : 403)) return;
    if (status === (mayList ? 403 : 200)) throw new Error(wrong);
    throw new Error(`Could not check ${name}: the server answered ${status} to the access request list.`);
  };

  beforeAll(async () => {
    await checkKey(
      "ONECLI_LIVE_KEY",
      oc,
      false,
      "ONECLI_LIVE_KEY has approve. Give a key with manage only, and put a key with approve in ONECLI_LIVE_KEY_APPROVE.",
    );
    if (approveKey) {
      await checkKey(
        "ONECLI_LIVE_KEY_APPROVE",
        new OneCLI({ key: approveKey, url }),
        true,
        "ONECLI_LIVE_KEY_APPROVE cannot list access requests. Give a key with approve.",
      );
    }
  });

  afterAll(async () => {
    for (const started of [sandboxSession, session]) {
      if (!started) continue;
      await started.end().catch(() => undefined);
      expect((await oc.agentSessions.get(started.id)).status).toBe("ended");
      cleanup.push(`session ${started.id}: ended`);
    }
    for (const service of [given, held]) {
      if (!service) continue;
      await oc.services.delete(service.id).catch(() => undefined);
      await oc.services.delete(service.id, { destroy: true }).catch(() => undefined);
      expect(await statusOf(oc.services.get(service.id))).toBe(404);
      cleanup.push(`service ${service.id}: 404`);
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

  it("the skill is markdown about agent sessions and holds no token", async () => {
    const page = await oc.skill();
    expect(page).toContain("agent session");
    // The prefix with three dots may be named, a token never.
    expect(page.match(/oc_agent_[A-Za-z0-9_-]+/g)).toBeNull();
    // A client with no key reads the same page.
    expect(await new OneCLI({ url }).skill()).toBe(page);
  });

  it("makes a vault and two key services, and starts a session for one of them", async () => {
    vault = await oc.vaults.create({ name: tag });
    expect((await oc.vaults.get(vault.id)).sessionCount).toBe(0);
    expect(vault.name).toBe(tag);

    given = await newKey(vault.id, `${tag}-given`, "httpbin.org");
    held = await newKey(vault.id, `${tag}-held`, "example.org");
    expect(given.kind).toBe("api_key");
    expect(JSON.stringify(await oc.services.get(given.id))).not.toContain("live-test-value");
    expect((await oc.services.list(vault.id)).data.map((s) => s.id).sort()).toEqual([given.id, held.id].sort());

    const perms = await oc.services.setPermissions(given.id, { service: "allow" });
    expect(perms.service).toBe("allow");
    await oc.services.setPermissions(held.id, { service: "allow" });

    session = await oc.agentSessions.create({
      vaultId: vault.id,
      services: [given.id],
      name: `${tag}-session`,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    expect(session).toBeInstanceOf(AgentSession);
    expect(session.token.startsWith("oc_agent_")).toBe(true);
    expect(session.status).toBe("live");
    expect(session.vaultId).toBe(vault.id);
    expect(session.services.map((s) => s.id)).toEqual([given.id]);
    expect(session.startedBy.via).toBe("key");
    expect(typeof session.gateway.address).toBe("string");
    expect((await oc.agentSessions.list({ vault: vault.id, status: "live" })).data.map((s) => s.id)).toContain(session.id);
    expect((await oc.vaults.get(vault.id)).sessionCount).toBe(1);
  });

  it("a start with no services is refused with 422, and starts nothing", async () => {
    if (!vault) throw new Error("setup failed");
    const loose: Parameters<typeof oc.agentSessions.create>[0] = JSON.parse(JSON.stringify({ vaultId: vault.id }));
    expect(await statusOf(oc.agentSessions.create(loose))).toBe(422);
    expect((await oc.vaults.get(vault.id)).sessionCount).toBe(1);
  });

  it("the session's own part sees its vault and the one service it was given, never a value", async () => {
    if (!session || !vault || !given || !held) throw new Error("setup failed");
    const me = OneCLI.agentSession({ token: session.token, url });
    const status = await me.status();
    expect(status.id).toBe(session.id);
    expect(status.vault.id).toBe(vault.id);
    expect(status.gateway).toEqual(session.gateway);

    const services = (await me.services()).data;
    expect(services.map((s) => s.id)).toEqual([given.id]);
    expect(JSON.stringify(services)).not.toContain("live-test-value");

    const check = await me.check("GET", "https://httpbin.org/get");
    expect(["allowed", "unknown"]).toContain(check.decision);
    // The vault has a service for this host, and the session was not given it.
    const outside = await me.check("GET", "https://example.org/");
    if (outside.decision !== "unknown") {
      expect(outside.decision).toBe("no_service");
      expect(outside.code).toBe("not_in_session");
      expect(outside.service?.id).toBe(held.id);
    }
    const none = await me.check("GET", "https://api.github.com/user");
    expect(["no_service", "unknown"]).toContain(none.decision);
  });

  it("the session asks for the other service, and asking again answers the same request", async () => {
    if (!session || !vault || !held) throw new Error("setup failed");
    const me = OneCLI.agentSession({ token: session.token, url });
    asked = await me.request({ service: held.id, reason: "live test" });
    expect(asked).toMatchObject({ kind: "service", status: "pending", sessionId: session.id, vaultId: vault.id });
    expect(asked.service?.id).toBe(held.id);
    expect(asked.url).toContain(`/v/${vault.id}?request=${asked.id}`);
    expect((await me.request({ service: held.id })).id).toBe(asked.id);
    expect((await me.getRequest(asked.id)).status).toBe("pending");
    expect((await me.waitForRequest(asked.id, { timeoutSeconds: 0 })).status).toBe("pending");
    // The session cannot give itself the service.
    const raw = await fetch(`${url}/v2/agent-sessions/${session.id}/services/${held.id}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${session.token}` },
    });
    expect([401, 403]).toContain(raw.status);
  });

  it("a key with manage cannot see or answer the request", async () => {
    if (!asked) throw new Error("setup failed");
    expect(await statusOf(oc.accessRequests.list())).toBe(403);
    expect(await statusOf(oc.accessRequests.allow(asked.id))).toBe(403);
  });

  (approveKey ? it : it.skip)("a key with approve allows it, and the session can use the service", async () => {
    if (!session || !asked || !held || !vault) throw new Error("setup failed");
    const approver = new OneCLI({ key: approveKey, url });
    expect((await approver.accessRequests.list({ vault: vault.id })).data.map((r) => r.id)).toContain(asked.id);
    expect((await approver.accessRequests.allow(asked.id)).status).toBe("allowed");
    expect(await statusOf(approver.accessRequests.deny(asked.id))).toBe(409);
    const me = OneCLI.agentSession({ token: session.token, url });
    expect((await me.waitForRequest(asked.id, { timeoutSeconds: 30 })).status).toBe("allowed");
    expect((await me.services()).data.map((s) => s.id).sort()).toEqual([session.services[0]?.id, held.id].sort());
  });

  (approveKey ? it : it.skip)("a session asks for more time and a key with approve denies it", async () => {
    if (!session) throw new Error("setup failed");
    const approver = new OneCLI({ key: approveKey, url });
    const me = OneCLI.agentSession({ token: session.token, url });
    const before = (await oc.agentSessions.get(session.id)).expiresAt;
    expect(before).not.toBeNull();
    more = await me.request({ moreSeconds: 600, reason: "live test" });
    expect(more).toMatchObject({ kind: "time", status: "pending", moreSeconds: 600, sessionId: session.id, service: null });
    expect((await approver.accessRequests.deny(more.id)).status).toBe("denied");
    expect(await statusOf(approver.accessRequests.allow(more.id))).toBe(409);
    expect((await me.waitForRequest(more.id, { timeoutSeconds: 30 })).status).toBe("denied");
    // Its end did not move.
    expect((await oc.agentSessions.get(session.id)).expiresAt).toBe(before);
  });

  it("the owner adds and removes a service, renames the session and moves its end", async () => {
    if (!session || !held || !given) throw new Error("setup failed");
    await oc.agentSessions.addService(session.id, held.id);
    await oc.agentSessions.addService(session.id, held.id);
    expect((await oc.agentSessions.get(session.id)).services.map((s) => s.id).sort()).toEqual([given.id, held.id].sort());
    await oc.agentSessions.removeService(session.id, held.id);
    expect((await oc.agentSessions.get(session.id)).services.map((s) => s.id)).toEqual([given.id]);
    expect((await oc.agentSessions.rename(session.id, { name: `${tag}-renamed` })).name).toBe(`${tag}-renamed`);
    const extended = await oc.agentSessions.extend(session.id, { ttlSeconds: 7200 });
    const livesFor = (new Date(extended.expiresAt ?? 0).getTime() - Date.now()) / 1000;
    expect(livesFor).toBeGreaterThan(7100);
    expect(livesFor).toBeLessThan(7300);
    expect((await oc.agentSessions.extend(session.id, { noExpiry: true })).expiresAt).toBeNull();
    expect((await oc.agentSessions.get(session.id)).expiresAt).toBeNull();
  });

  it("the session's token cannot reach an owner call", async () => {
    if (!session) throw new Error("setup failed");
    // The client refuses it before any call. Prove the server refuses it too.
    for (const path of ["/v2/vaults", "/v2/agent-sessions", "/v2/access-requests"]) {
      const raw = await fetch(`${url}${path}`, { headers: { Authorization: `Bearer ${session.token}` } });
      expect([401, 403]).toContain(raw.status);
    }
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

  it("a session for a sandbox: a vault by name, all services, a lifetime, and everything the sandbox needs", async () => {
    if (!vault) throw new Error("setup failed");
    const made = await oc.agentSessions.create({
      vaultName: tag,
      services: "all",
      ttlSeconds: 300,
      provider: "sdk-live",
      kind: "test",
    });
    sandboxSession = made;
    expect(made.vaultId).toBe(vault.id);
    expect(made.serviceCount).toBe(2);
    const livesFor = (new Date(made.expiresAt ?? 0).getTime() - Date.now()) / 1000;
    expect(livesFor).toBeGreaterThan(270);
    expect(livesFor).toBeLessThan(330);

    // What can be printed holds no token.
    expect(JSON.stringify(made)).not.toContain(made.token);
    expect(made.setupCommand).not.toContain(made.token);
    expect(made.env.ONECLI_AGENT_TOKEN).toBe(made.token);
    expect(made.env.ONECLI_API_HOST).toBe(url);

    // The SDK builds the environment itself. The served connect script writes
    // its own copy: every name it exports must be one the SDK gives too.
    const script = await (await fetch(`${url}/v1/install/connect`)).text();
    const scriptNames = [...new Set([...script.matchAll(/say "export ([A-Za-z_]+)=/g)].map((m) => m[1] ?? ""))];
    expect(scriptNames.length).toBeGreaterThanOrEqual(15);
    expect(Object.keys(made.env)).toEqual(expect.arrayContaining(scriptNames));
    // The script reads these from the environment, so the files land where the environment points.
    expect(script).toContain("ONECLI_AGENT_TOKEN");
    expect(script).toContain("ONECLI_HOME");
    expect(script).toContain("ONECLI_PROFILE");
    expect(script).not.toContain("ONECLI_AGENT_CREDENTIAL");
  });

  it("a token you hold gives the same sandbox settings as the session that was started", async () => {
    if (!sandboxSession) throw new Error("setup failed");
    const mine = await OneCLI.agentSession({ token: sandboxSession.token, url }).sandbox();
    expect(mine).toBeInstanceOf(SandboxSession);
    expect(mine).not.toBeInstanceOf(AgentSession);
    expect(mine.id).toBe(sandboxSession.id);
    expect(mine.vaultId).toBe(sandboxSession.vaultId);
    expect(mine.env).toEqual(sandboxSession.env);
    expect(mine.allowHosts).toEqual(sandboxSession.allowHosts);
    expect(mine.setupCommand).toBe(sandboxSession.setupCommand);
    expect(mine.baseUrl("httpbin.org")).toBe(sandboxSession.baseUrl("httpbin.org"));
    expect(JSON.stringify(mine)).not.toContain(sandboxSession.token);
  });

  it("the gateway takes the address form with the session's token, and refuses it without", async () => {
    if (!sandboxSession) throw new Error("setup failed");
    const base = sandboxSession.baseUrl("httpbin.org");
    const bare = await fetch(`${base}/headers`);
    expect(bare.status).toBe(401);
    expect(bare.headers.get("x-onecli-decision")).toBe("unauthenticated");

    // A new session can take a moment to reach the gateway.
    const send = (): Promise<Response> =>
      fetch(`${base}/headers`, { headers: { Authorization: `Bearer ${sandboxSession?.token ?? ""}` } });
    let res = await send();
    for (let i = 0; i < 5 && res.status === 401; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      res = await send();
    }
    // The gateway let the call through: it adds this header only when it refuses one.
    expect(res.headers.get("x-onecli-decision")).toBeNull();
    // httpbin.org echoes the headers it got. It is not ours, so only a good answer is read.
    if (res.status === 200) {
      const body = await res.text();
      expect(body).toContain(`live-test-value-${tag}`);
      expect(body).not.toContain(sandboxSession.token);
    }
  });

  it("a session ends itself with its own token, end is safe to call twice, and the token stops", async () => {
    if (!sandboxSession) throw new Error("setup failed");
    const me = OneCLI.agentSession({ token: sandboxSession.token, url });
    await me.end();
    await me.end();
    await sandboxSession.end();
    await sandboxSession.end();
    expect((await oc.agentSessions.get(sandboxSession.id)).status).toBe("ended");
    expect(await statusOf(OneCLI.agentSession({ token: sandboxSession.token, url }).status())).toBe(401);
    // An ended session takes no change.
    expect(await statusOf(oc.agentSessions.extend(sandboxSession.id, { ttlSeconds: 600 }))).toBe(409);
    expect((await oc.agentSessions.list({ vault: sandboxSession.vaultId, status: "ended" })).data.map((s) => s.id)).toContain(
      sandboxSession.id,
    );
  });

  it("the lists filter", async () => {
    if (!vault || !given || !held || !session || !sandboxSession) throw new Error("setup failed");
    const vaultId = vault.id;
    const live = session.id;
    const ended = sandboxSession.id;
    const both = [live, ended].sort();
    const ids = async (filters: Omit<ListAgentSessionsOptions, "vault">): Promise<string[]> =>
      (await oc.agentSessions.list({ vault: vaultId, ...filters })).data.map((s) => s.id).sort();
    expect(await ids({})).toEqual(both);
    // The name contains it, in any case.
    expect(await ids({ q: `${tag}-RENAMED`.toUpperCase() })).toEqual([live]);
    expect(await ids({ q: `${tag}-no-such-session` })).toEqual([]);
    expect(await ids({ status: "live" })).toEqual([live]);
    expect(await ids({ status: "ended" })).toEqual([ended]);
    expect(await ids({ service: given.id })).toEqual(both);
    expect(await ids({ service: held.id })).toEqual([ended]);
    expect(await ids({ service: held.id, status: "live" })).toEqual([]);
    expect(await ids({ service: `no-such-service-${tag}` })).toEqual([]);
    const walked: string[] = [];
    for await (const s of oc.agentSessions.iterate({ vault: vaultId, limit: 1 })) walked.push(s.id);
    expect(walked.sort()).toEqual(both);

    if (!approveKey || !asked || !more) return;
    const approver = new OneCLI({ key: approveKey, url });
    const requests = async (status?: AccessRequest["status"]): Promise<string[]> =>
      (await approver.accessRequests.list({ session: live, status })).data.map((r) => r.id).sort();
    const all = [asked.id, more.id].sort();
    expect(await requests()).toEqual(all);
    expect(await requests("allowed")).toEqual([asked.id]);
    expect(await requests("denied")).toEqual([more.id]);
    expect(await requests("pending")).toEqual([]);
    const walkedRequests: string[] = [];
    for await (const r of approver.accessRequests.iterate({ session: live, limit: 1 })) walkedRequests.push(r.id);
    expect(walkedRequests.sort()).toEqual(all);
  });

  it("makes an identity and an auth key, starts a session with it, and a revoked key answers 401", async () => {
    if (!vault || !given) throw new Error("setup failed");
    const made = await oc.identities.create(vault.id, { name: `${tag}-identity`, description: "Made by the SDK's live test." });
    try {
      expect(made).toMatchObject({ kind: "vault", vaultId: vault.id, owner: null, paused: false, authKeyCount: 0 });
      expect((await oc.identities.list(vault.id)).data.map((i) => i.id)).toEqual([made.id]);
      expect((await oc.identities.list(vault.id, { kind: "computer" })).data.map((i) => i.id)).not.toContain(made.id);

      const authKey = await oc.authKeys.create(made.id, { name: `${tag}-key`, expiresInDays: 1 });
      expect(authKey).toBeInstanceOf(CreatedAuthKey);
      expect(JSON.stringify(authKey)).not.toContain(authKey.key);
      // The list never shows the key itself.
      const listed = (await oc.authKeys.list(made.id)).data;
      expect(listed.map((k) => k.id)).toEqual([authKey.id]);
      expect(JSON.stringify(listed)).not.toContain(authKey.key);
      // A second key of the same name is refused while the first one lives.
      const taken: unknown = await oc.authKeys.create(made.id, { name: `${tag}-key` }).catch((e: unknown) => e);
      expect(taken).toMatchObject({ statusCode: 409, details: [{ issue: "name_taken" }] });

      // The owner part refuses the auth key before any call.
      expect(() => new OneCLI({ key: authKey.key, url })).toThrow(/OneCLI\.identity\(\)/);

      const identity = OneCLI.identity({ authKey: authKey.key, url });
      const me = await identity.me();
      expect(me.identity).toMatchObject({ id: made.id, kind: "vault", vaultId: vault.id, canChange: false });
      expect(me.authKey).toMatchObject({ id: authKey.id, expiresAt: authKey.expiresAt });
      // It reaches its one vault, and sees names, never a value.
      expect((await identity.vaults.list()).data.map((v) => v.id)).toEqual([vault.id]);
      expect(JSON.stringify((await identity.services.list(vault.id)).data)).not.toContain(`live-test-value-${tag}`);
      // A managing call answers 403 and says why.
      const refused = await makeVaultWith(authKey.key);
      expect(refused.status).toBe(403);
      expect(JSON.stringify(await refused.json())).toContain("identity_not_allowed");

      // No vault named: the identity has one.
      const started = await identity.agentSessions.create({ services: [given.id], name: `${tag}-by-identity`, ttlSeconds: 600 });
      try {
        expect(started.vaultId).toBe(vault.id);
        expect(started.startedBy).toMatchObject({ via: "identity", person: null, identity: { id: made.id, kind: "vault" } });
        // It lists only what it started, and the owner finds those by the identity.
        expect((await identity.agentSessions.list()).data.map((s) => s.id)).toEqual([started.id]);
        expect((await oc.agentSessions.list({ identity: made.id })).data.map((s) => s.id)).toEqual([started.id]);
        if (session) expect(await statusOf(identity.agentSessions.get(session.id))).toBe(404);

        // Revoked: the key answers 401 at once, and the session it started keeps running.
        await oc.authKeys.revoke(made.id, authKey.id);
        expect(await statusOf(identity.me())).toBe(401);
        expect((await oc.agentSessions.get(started.id)).status).toBe("live");
        expect((await oc.authKeys.list(made.id)).data).toEqual([]);
      } finally {
        await oc.agentSessions.end(started.id).catch(() => undefined);
      }
    } finally {
      // Deleting the identity revokes its keys and ends its sessions. No
      // check here: one that fails in a finally would hide the first error.
      await oc.identities.delete(made.id).then(
        () => cleanup.push(`identity ${made.id}: deleted`),
        (error: unknown) => cleanup.push(`identity ${made.id}: not deleted (${String(error)})`),
      );
    }
    expect(await statusOf(oc.identities.get(made.id))).toBe(404);
  });

  (otherKey ? it : it.skip)("another organization's key cannot see what this test made", async () => {
    if (!vault || !given || !session) throw new Error("setup failed");
    const other = new OneCLI({ key: otherKey, url });
    expect(await statusOf(other.vaults.get(vault.id))).toBe(404);
    expect(await statusOf(other.services.get(given.id))).toBe(404);
    expect(await statusOf(other.agentSessions.get(session.id))).toBe(404);
    expect(await statusOf(other.agentSessions.end(session.id))).toBe(404);
    expect(await statusOf(other.agentSessions.create({ vaultId: vault.id, services: "all" }))).toBe(404);
  });
});

runIdentity("live: the identity part, with an auth key of a vault's identity", () => {
  // Made in beforeAll: with no auth key the part throws, and a skipped block still reads its body.
  let identity: OneCLIIdentity;
  beforeAll(() => {
    identity = OneCLI.identity({ authKey: liveAuthKey, url });
  });

  it("me answers the identity, its organization and the calling auth key", async () => {
    const me = await identity.me();
    expect(me.identity).toMatchObject({ kind: "vault", paused: false, canChange: false });
    expect(typeof me.identity.vaultId).toBe("string");
    expect(typeof me.organization.id).toBe("string");
    expect(Date.parse(me.authKey.expiresAt)).toBeGreaterThan(Date.now());
    expect(JSON.stringify(me)).not.toContain(liveAuthKey);
  });

  it("starts a session on its own vault with no vault named, and ends it", async () => {
    const { identity: self } = await identity.me();
    expect((await identity.vaults.list()).data.map((v) => v.id)).toEqual([self.vaultId]);
    // No service: the session proves the start, and can reach nothing.
    const session = await identity.agentSessions.create({ services: [], name: `sdk-live-${Date.now().toString(36)}` });
    try {
      expect(session).toBeInstanceOf(AgentSession);
      expect(session.vaultId).toBe(self.vaultId);
      expect(session.startedBy).toMatchObject({ via: "identity", identity: { id: self.id } });
      expect((await identity.agentSessions.get(session.id)).status).toBe("live");
    } finally {
      await session.end();
    }
    expect((await identity.agentSessions.get(session.id)).status).toBe("ended");
  });

  it("a managing call answers 403, and the owner part refuses the auth key before any call", async () => {
    const refused = await makeVaultWith(liveAuthKey ?? "");
    expect(refused.status).toBe(403);
    expect(JSON.stringify(await refused.json())).toContain("identity_not_allowed");
    expect(() => new OneCLI({ key: liveAuthKey, url })).toThrow(/OneCLI\.identity\(\)/);
  });
});
