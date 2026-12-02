// agents.create for a sandbox, a vault by name, and the client's retry options,
// through the public client against a fetch stub.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectedAgent, OneCLI, OneCLIError } from "../src/index.js";
import type { CreateAgentInput, OneCLIOptions, ResponseInfo } from "../src/index.js";
import { jsonAnswer, recordFetch, type Answer, type RecordedCall } from "./helpers/record.js";

const URL_ = "https://api.test";
// Made from parts, so no key-shaped text is in this file.
const KEY = ["oc", "key", "sandboxtest0123456789"].join("_");
const CRED = ["oc", "agent", "sandboxtest0123456789"].join("_");
const HELD = ["oc", "agent", "heldbefore0123456789"].join("_");

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const ahead = (seconds: number): string => new Date(NOW + seconds * 1000).toISOString();

const created = {
  id: "agt_1",
  name: "box",
  vaultId: "vlt_1",
  runtime: "linux",
  provider: null,
  kind: null,
  createdAt: "2026-12-02T12:00:00.000Z",
  expiresAt: "2026-12-02T13:00:15.000Z",
  gateway: { address: "gw.test:443", scheme: "https" },
  credential: CRED,
};
const { credential: _never, ...kept } = created;
void _never;

const vault = (id: string, name: string): Record<string, unknown> => ({
  id,
  name,
  slug: null,
  private: false,
  agentCount: 0,
  itemCount: 0,
  lastUsedAt: null,
  createdAt: "2026-11-28T00:00:00Z",
});

const page = (data: unknown[], nextCursor: string | null = null): Response => jsonAnswer(200, { data, nextCursor });

const line = (call: RecordedCall): string => {
  const query = new URLSearchParams(call.query).toString();
  return `${call.method} ${call.path}${query ? `?${query}` : ""}`;
};

const owner = (options: OneCLIOptions = {}): OneCLI => new OneCLI({ key: KEY, url: URL_, ...options });

/** Answer the queued responses in order, then fail the test's call. */
const inOrder = (...answers: Array<Response | Answer>): Answer => {
  const queue = [...answers];
  return (call) => {
    const next = queue.shift();
    if (next === undefined) throw new Error(`no answer queued for ${line(call)}`);
    return typeof next === "function" ? next(call) : next;
  };
};

const caught = async (work: Promise<unknown>): Promise<unknown> => work.then(() => "no error", (e: unknown) => e);

beforeEach(() => {
  for (const v of ["ONECLI_API_KEY", "ONECLI_URL", "ONECLI_AGENT_CREDENTIAL", "ONECLI_API_HOST", "ONECLI_PROJECT_ID"]) {
    vi.stubEnv(v, "");
  }
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("agents.create for a sandbox", () => {
  it("answers an agent with everything the sandbox needs", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    const agent = await owner().agents.create({ vaultId: "vlt_1" });
    expect(agent).toBeInstanceOf(ConnectedAgent);
    expect(agent.id).toBe("agt_1");
    expect(agent.credential).toBe(CRED);
    expect(agent.env.HTTPS_PROXY).toBe(`https://x:${CRED}@gw.test:443`);
    // The API's address is the one this client was made with.
    expect(agent.env.ONECLI_API_HOST).toBe(URL_);
    expect(agent.env.ONECLI_HOME).toBe("/tmp/onecli");
    expect(agent.allowHosts).toEqual(["gw.test", "api.test"]);
    expect(agent.baseUrl("api.example.com")).toBe("https://gw.test/r/api.example.com");
    expect(calls.map(line)).toEqual(["POST /v2/agents"]);
  });

  it("gives the agent one hour when no lifetime is given", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    await owner().agents.create({ vaultId: "vlt_1" });
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1", expiresAt: ahead(3600 + 15) });
  });

  it("turns ttlSeconds into the moment the server wants", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    await owner().agents.create({ vaultId: "vlt_1", ttlSeconds: 900 });
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1", expiresAt: ahead(900 + 15) });
  });

  it("passes expiresAt on as it is", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    await owner().agents.create({ vaultId: "vlt_1", expiresAt: new Date("2026-12-24T00:00:00Z") });
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1", expiresAt: "2026-12-24T00:00:00.000Z" });
  });

  it("sends no expiry only when noExpiry: true is written", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created), jsonAnswer(201, created)));
    await owner().agents.create({ vaultId: "vlt_1", noExpiry: true });
    await owner().agents.create({ vaultId: "vlt_1", noExpiry: false });
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_1" });
    expect(calls[1]?.body).toEqual({ vaultId: "vlt_1", expiresAt: ahead(3600 + 15) });
  });

  it("sends the words that describe the agent, and keeps home to itself", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    const agent = await owner().agents.create({
      vaultId: "vlt_1",
      name: "nightly",
      runtime: "docker",
      host: "box-7",
      provider: "e2b",
      kind: "claude",
      ttlSeconds: 600,
      home: "/home/agent/.onecli/",
    });
    expect(calls[0]?.body).toEqual({
      vaultId: "vlt_1",
      name: "nightly",
      runtime: "docker",
      host: "box-7",
      provider: "e2b",
      kind: "claude",
      expiresAt: ahead(615),
    });
    expect(agent.env.ONECLI_HOME).toBe("/home/agent/.onecli");
    expect(agent.env.SSL_CERT_FILE).toBe("/home/agent/.onecli/ca-bundle.pem");
  });

  it("sends no Idempotency-Key: the server refuses one on this call", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    await owner().agents.create({ vaultId: "vlt_1" });
    expect(calls[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("is never sent twice when the answer is lost: a second send could make a second agent", async () => {
    const calls = recordFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await caught(owner().agents.create({ vaultId: "vlt_1" }));
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: "Could not reach api.test." });
    expect(calls.map(line)).toEqual(["POST /v2/agents"]);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["no vault", {}, /needs a vaultId or a vaultName/],
    ["an empty vaultId", { vaultId: "" }, /needs a vaultId or a vaultName/],
    ["both a vaultId and a vaultName", { vaultId: "vlt_1", vaultName: "Prod" }, /not both/],
    ["two lifetimes", { vaultId: "vlt_1", ttlSeconds: 600, expiresAt: new Date(NOW + 600_000) }, /only one of/],
    ["ttlSeconds with noExpiry", { vaultId: "vlt_1", ttlSeconds: 600, noExpiry: true }, /only one of/],
    ["ttlSeconds: 0, which never means forever", { vaultId: "vlt_1", ttlSeconds: 0 }, /ttlSeconds must be/],
    ["a ttlSeconds under 5 minutes", { vaultId: "vlt_1", ttlSeconds: 299 }, /ttlSeconds must be/],
    ["a ttlSeconds that is not whole", { vaultId: "vlt_1", ttlSeconds: 600.5 }, /ttlSeconds must be/],
    ["noExpiry as a word", { vaultId: "vlt_1", noExpiry: "yes" }, /noExpiry must be true/],
    ["a home that is not absolute", { vaultId: "vlt_1", home: "onecli" }, /home must be an absolute path/],
    ["a home with a shell character", { vaultName: "Prod", home: "/tmp/$(id)" }, /home must be an absolute path/],
    ["a bad lifetime with a vault name", { vaultName: "Prod", ttlSeconds: 1 }, /ttlSeconds must be/],
  ])("refuses %s before any call", async (_, input, message) => {
    const calls = recordFetch();
    // Plain JavaScript can pass what the types refuse.
    const loose: CreateAgentInput = JSON.parse(JSON.stringify(input));
    await expect(owner().agents.create(loose)).rejects.toThrow(message);
    expect(calls).toEqual([]);
  });

  it("with a held credential on the same vault, answers the kept agent as plain data with no credential", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(200, kept)));
    const agent = await owner().agents.create({ vaultId: "vlt_1" }, { heldCredential: HELD });
    expect(agent).not.toBeInstanceOf(ConnectedAgent);
    expect(agent).toEqual(kept);
    expect(calls[0]?.headers["onecli-agent-credential"]).toBe(HELD);
  });

  it("with a held credential and replace, answers the new agent", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created)));
    const agent = await owner().agents.create({ vaultId: "vlt_2" }, { heldCredential: HELD, replace: true });
    expect(agent).toBeInstanceOf(ConnectedAgent);
    expect(calls[0]?.body).toEqual({ vaultId: "vlt_2", replace: true, expiresAt: ahead(3615) });
  });
});

describe("the agent's disconnect", () => {
  it("deletes this agent once, however often it is called", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created), jsonAnswer(204, null)));
    const agent = await owner().agents.create({ vaultId: "vlt_1" });
    await agent.disconnect();
    await agent.disconnect();
    expect(calls.map(line)).toEqual(["POST /v2/agents", "DELETE /v2/agents/agt_1"]);
  });

  it("counts a 404 as done", async () => {
    const gone = jsonAnswer(404, { error: { code: "not_found", message: "No such agent.", details: [], requestId: null } });
    recordFetch(inOrder(jsonAnswer(201, created), gone));
    const agent = await owner().agents.create({ vaultId: "vlt_1" });
    await expect(agent.disconnect()).resolves.toBeUndefined();
  });

  it("runs when an `await using` scope ends", async () => {
    const calls = recordFetch(inOrder(jsonAnswer(201, created), jsonAnswer(204, null)));
    const oc = owner();
    const work = async (): Promise<string> => {
      await using agent = await oc.agents.create({ vaultId: "vlt_1" });
      return agent.id;
    };
    expect(await work()).toBe("agt_1");
    expect(calls.map(line)).toEqual(["POST /v2/agents", "DELETE /v2/agents/agt_1"]);
  });
});

describe("a vault by name", () => {
  it("getByName finds the one vault with exactly that name", async () => {
    const calls = recordFetch(
      inOrder(page([vault("vlt_9", "Production EU"), vault("vlt_1", "Production"), vault("vlt_8", "production")])),
    );
    expect((await owner().vaults.getByName("Production")).id).toBe("vlt_1");
    expect(calls.map(line)).toEqual(["GET /v2/vaults?q=Production&limit=100"]);
  });

  it("reads every page before it answers", async () => {
    const calls = recordFetch(
      inOrder(page([vault("vlt_9", "Production EU")], "c2"), page([vault("vlt_1", "Production")])),
    );
    expect((await owner().vaults.getByName(" Production ")).id).toBe("vlt_1");
    expect(calls.map(line)).toEqual([
      "GET /v2/vaults?q=Production&limit=100",
      "GET /v2/vaults?q=Production&limit=100&cursor=c2",
    ]);
  });

  it("says so when no vault has the name", async () => {
    recordFetch(inOrder(page([vault("vlt_9", "Production EU")])));
    await expect(owner().vaults.getByName("Production")).rejects.toThrow(
      'No vault is named "Production". The name must match exactly, capital letters too.',
    );
  });

  it("lists the ids when more than one vault has the name, on any page", async () => {
    recordFetch(inOrder(page([vault("vlt_1", "Production")], "c2"), page([vault("vlt_2", "Production")])));
    await expect(owner().vaults.getByName("Production")).rejects.toThrow(
      '2 vaults are named "Production": vlt_1, vlt_2. Use a vault\'s id instead.',
    );
  });

  it.each(["", "   "])("refuses the name %j before any call", async (name) => {
    const calls = recordFetch();
    await expect(owner().vaults.getByName(name)).rejects.toThrow("A vault name is required.");
    expect(calls).toEqual([]);
  });

  it("agents.create with vaultName looks the vault up, then connects the agent to its id", async () => {
    const calls = recordFetch(inOrder(page([vault("vlt_1", "Production")]), jsonAnswer(201, created)));
    const agent = await owner().agents.create({ vaultName: "Production", ttlSeconds: 600 });
    expect(agent).toBeInstanceOf(ConnectedAgent);
    expect(calls.map(line)).toEqual(["GET /v2/vaults?q=Production&limit=100", "POST /v2/agents"]);
    expect(calls[1]?.body).toEqual({ vaultId: "vlt_1", expiresAt: ahead(615) });
  });

  it.each<[string, Response]>([
    ["no vault has the name", page([])],
    ["two vaults have the name", page([vault("vlt_1", "Production"), vault("vlt_2", "Production")])],
  ])("agents.create makes no agent when %s", async (_, vaults) => {
    const calls = recordFetch(inOrder(vaults));
    await expect(owner().agents.create({ vaultName: "Production" })).rejects.toThrow(OneCLIError);
    expect(calls.map(line)).toEqual(["GET /v2/vaults?q=Production&limit=100"]);
  });
});

describe("the client's retry options", () => {
  const busy = (): Response =>
    jsonAnswer(503, { error: { code: "unavailable", message: "Not now.", details: [], requestId: null } });

  beforeEach(() => {
    // No wait between tries.
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  it("tries a read again by default: two more tries", async () => {
    const calls = recordFetch(inOrder(busy(), busy(), page([])));
    await owner().vaults.list();
    expect(calls).toHaveLength(3);
  });

  it("maxRetries: 0 on the client turns that off", async () => {
    const calls = recordFetch(inOrder(busy()));
    await expect(owner({ maxRetries: 0 }).vaults.list()).rejects.toMatchObject({ statusCode: 503 });
    expect(calls).toHaveLength(1);
  });

  it("maxRetries on one call wins over the client's", async () => {
    const calls = recordFetch(inOrder(busy(), page([])));
    await owner({ maxRetries: 0 }).vaults.list({}, { maxRetries: 1 });
    expect(calls).toHaveLength(2);
  });

  it.each([-1, 1.5, 11, Number.NaN])("refuses maxRetries %s when the client is made", (maxRetries) => {
    expect(() => owner({ maxRetries })).toThrow("maxRetries must be a whole number from 0 to 10.");
    expect(() => OneCLI.agent({ credential: CRED, url: URL_, maxRetries })).toThrow(/maxRetries/);
  });

  it("a create that takes a key gets one from the SDK, the same on every try", async () => {
    const calls = recordFetch(inOrder(busy(), jsonAnswer(201, vault("vlt_1", "Prod"))));
    await owner().vaults.create({ name: "Prod" });
    const keys = calls.map((call) => call.headers["idempotency-key"]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("a caller's own idempotencyKey is the one sent", async () => {
    const calls = recordFetch(inOrder(busy(), jsonAnswer(201, vault("vlt_1", "Prod"))));
    await owner().vaults.create({ name: "Prod" }, { idempotencyKey: "mine" });
    expect(calls.map((call) => call.headers["idempotency-key"])).toEqual(["mine", "mine"]);
  });

  it.each<[string, unknown]>([
    ["an empty one", ""],
    ["one with a space", "two words"],
    ["one with a line break", "a\nb"],
    ["one with a letter outside ASCII", "clé"],
    ["one of 256 characters", "k".repeat(256)],
    ["one that is not text", null],
    ["a number", 7],
  ])("refuses an idempotencyKey that is %s, before any call", async (_, idempotencyKey) => {
    const calls = recordFetch();
    // As plain JavaScript could pass it, past the type checker.
    const options: { idempotencyKey?: string } = JSON.parse(JSON.stringify({ idempotencyKey }));
    const error = await owner()
      .vaults.create({ name: "Prod" }, options)
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(OneCLIError);
    expect(error).toMatchObject({ message: "idempotencyKey must be 1 to 255 letters, digits or signs, with no space." });
    expect(calls).toEqual([]);
  });

  it("takes an idempotencyKey of 255 visible characters", async () => {
    const key = "k".repeat(255);
    const calls = recordFetch(inOrder(jsonAnswer(201, vault("vlt_1", "Prod"))));
    await owner().vaults.create({ name: "Prod" }, { idempotencyKey: key });
    expect(calls[0]?.headers["idempotency-key"]).toBe(key);
  });

  it("a signal on one call stops it before anything is sent", async () => {
    const calls = recordFetch();
    await expect(owner().vaults.list({}, { signal: AbortSignal.abort() })).rejects.toThrow(
      "The request to api.test was cancelled.",
    );
    await expect(owner().agents.create({ vaultId: "vlt_1" }, { signal: AbortSignal.abort() })).rejects.toThrow(
      "The request to api.test was cancelled.",
    );
    expect(calls).toEqual([]);
  });

  it("onResponse hears of every answer with its request id, and never a secret", async () => {
    const seen: ResponseInfo[] = [];
    recordFetch(
      inOrder(
        jsonAnswer(503, { error: { code: "unavailable", message: "Not now.", details: [], requestId: "req_1" } }, { "x-request-id": "req_1" }),
        jsonAnswer(201, created, { "x-request-id": "req_2" }),
      ),
    );
    const oc = owner({ onResponse: (info) => seen.push(info) });
    await expect(oc.vaults.get("vlt_1", { maxRetries: 0 })).rejects.toMatchObject({ requestId: "req_1" });
    await oc.agents.create({ vaultId: "vlt_1" });
    expect(seen.map((info) => [info.method, info.path, info.status, info.requestId, info.attempt])).toEqual([
      ["GET", "/v2/vaults/vlt_1", 503, "req_1", 1],
      ["POST", "/v2/agents", 201, "req_2", 1],
    ]);
    for (const info of seen) {
      expect(Object.keys(info).sort()).toEqual(["attempt", "durationMs", "method", "path", "requestId", "status"]);
    }
    expect(JSON.stringify(seen)).not.toContain(KEY);
    expect(JSON.stringify(seen)).not.toContain(CRED);
  });

  it("refuses an onResponse that is not a function", () => {
    const loose: OneCLIOptions = JSON.parse('{"onResponse":"log"}');
    expect(() => owner(loose)).toThrow("onResponse must be a function.");
  });
});
