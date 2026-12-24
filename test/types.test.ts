// What the type checker refuses and allows. `pnpm typecheck` is the real test
// here: a `@ts-expect-error` line fails it when the line below stops being an
// error. The code in `shapes` is never run.
import { describe, expectTypeOf, it } from "vitest";
import type {
  Activity,
  Approval,
  ApprovalDecision,
  OwnService,
  AgentSession,
  AgentSessionDetails,
  AgentSessionService,
  AgentSessionStatus,
  AgentSessionSummary,
  AgentSessions,
  ApiErrorCode,
  AuthKey,
  CreatedAuthKey,
  ExtendAgentSessionInput,
  IdentityKind,
  IdentitySelf,
  IdentityStartAgentSessionInput,
  Key,
  Machine,
  OneCLI,
  OneCLIAgentSession,
  OneCLIApiError,
  OneCLIIdentity,
  Page,
  ServiceReads,
  Services,
  VaultReads,
  Vaults,
  ServiceRequest,
  SessionCheck,
  SessionCheckUnknown,
  Signup,
  SignupInput,
  SignupKey,
  StartedSignup,
  SandboxSession,
  Service,
  ServiceKind,
  KeySource,
  ServiceValueInput,
  Source,
  SourceCheck,
  SourceDetails,
  SourceEntry,
  StartAgentSessionInput,
  StartedAgentSession,
  Vault,
} from "../src/index.js";
import type { components } from "../src/v2/openapi.js";

const soon = new Date(0);

export const shapes = async (onecli: OneCLI, signal: AbortSignal): Promise<void> => {
  // The services are required: ids, or the word all. Never a default.
  const some: StartAgentSessionInput = { vaultId: "v1", services: ["s1", "s2"] };
  const all: StartAgentSessionInput = { vaultId: "v1", services: "all" };
  const none: StartAgentSessionInput = { vaultId: "v1", services: [] };
  // @ts-expect-error services is required: leaving it out never means all
  const noServices: StartAgentSessionInput = { vaultId: "v1" };
  // @ts-expect-error services is ids or the word all, no other word
  const oddWord: StartAgentSessionInput = { vaultId: "v1", services: "every" };
  // @ts-expect-error undefined is not a list of services
  const undefinedServices: StartAgentSessionInput = { vaultId: "v1", services: undefined };
  // @ts-expect-error the call itself refuses an input with no services
  void onecli.agentSessions.create({ vaultName: "Production" });

  // One vault, by id or by name.
  const byName: StartAgentSessionInput = { vaultName: "Production", services: "all" };
  // @ts-expect-error a vault is required
  const noVault: StartAgentSessionInput = { name: "bot", services: "all" };
  // @ts-expect-error not both a vaultId and a vaultName
  const twoVaults: StartAgentSessionInput = { vaultId: "v1", vaultName: "Production", services: "all" };

  // At most one lifetime.
  const ttl: StartAgentSessionInput = { vaultId: "v1", services: "all", ttlSeconds: 600 };
  const until: StartAgentSessionInput = { vaultId: "v1", services: "all", expiresAt: soon };
  const untilText: StartAgentSessionInput = { vaultId: "v1", services: "all", expiresAt: "2026-12-24T00:00:00Z" };
  const forever: StartAgentSessionInput = { vaultId: "v1", services: "all", noExpiry: true };
  // @ts-expect-error noExpiry is true or left out
  const notForever: StartAgentSessionInput = { vaultId: "v1", services: "all", noExpiry: false };
  // @ts-expect-error not both ttlSeconds and expiresAt
  const twoLifetimes: StartAgentSessionInput = { vaultId: "v1", services: "all", ttlSeconds: 600, expiresAt: soon };
  // @ts-expect-error not both ttlSeconds and noExpiry
  const ttlAndForever: StartAgentSessionInput = { vaultId: "v1", services: "all", ttlSeconds: 600, noExpiry: true };
  // @ts-expect-error not both expiresAt and noExpiry
  const untilAndForever: StartAgentSessionInput = { vaultId: "v1", services: "all", expiresAt: soon, noExpiry: true };
  // @ts-expect-error ttlSeconds is a number
  const ttlText: StartAgentSessionInput = { vaultId: "v1", services: "all", ttlSeconds: "600" };

  // The words that describe the agent.
  const labelled: StartAgentSessionInput = {
    vaultName: "Production",
    services: ["s1"],
    name: "nightly",
    runtime: "docker",
    provider: "e2b",
    kind: "claude",
    home: "/home/agent/.onecli",
    ttlSeconds: 900,
  };
  // @ts-expect-error sessions take no secret managers: a key points at an item
  const withSources: StartAgentSessionInput = { vaultId: "v1", services: "all", sourceIds: [] };
  void withSources;
  // @ts-expect-error a field the call does not have
  const typo: StartAgentSessionInput = { vaultId: "v1", services: "all", ttlSecond: 600 };
  // @ts-expect-error the server takes no host label any more
  const withHost: StartAgentSessionInput = { vaultId: "v1", services: "all", host: "box-7" };

  void [some, all, none, noServices, oddWord, undefinedServices, byName, noVault, twoVaults, ttl, until, untilText];
  void [forever, notForever, twoLifetimes, ttlAndForever, untilAndForever, ttlText, labelled, typo, withHost];

  // create answers the session with its token. Every read answers plain data with none.
  expectTypeOf(onecli.agentSessions.create(some)).resolves.toEqualTypeOf<AgentSession>();
  expectTypeOf(onecli.agentSessions.create(byName, { signal, timeout: 5000, maxRetries: 0 })).resolves.toEqualTypeOf<AgentSession>();
  expectTypeOf(onecli.agentSessions.get("s1")).resolves.toEqualTypeOf<AgentSessionDetails>();
  expectTypeOf(onecli.agentSessions.list({ vault: "v1", q: "nightly", service: "s1", status: "live" })).resolves.toEqualTypeOf<Page<AgentSessionSummary>>();
  expectTypeOf(onecli.agentSessions.rename("s1", { name: "n" })).resolves.toEqualTypeOf<AgentSessionDetails>();
  expectTypeOf(onecli.agentSessions.addService("s1", "svc1", { signal })).resolves.toEqualTypeOf<void>();
  expectTypeOf(onecli.agentSessions.removeService("s1", "svc1")).resolves.toEqualTypeOf<void>();
  expectTypeOf(onecli.agentSessions.end("s1")).resolves.toEqualTypeOf<void>();
  // @ts-expect-error the list filter knows live and ended only
  void onecli.agentSessions.list({ status: "expired" });
  // @ts-expect-error paused is not a filter: live gives the paused ones too
  void onecli.agentSessions.list({ status: "paused" });

  // A new end is exactly one of the three.
  const longer: ExtendAgentSessionInput = { ttlSeconds: 7200 };
  const untilThen: ExtendAgentSessionInput = { expiresAt: soon };
  const noEnd: ExtendAgentSessionInput = { noExpiry: true };
  // @ts-expect-error extend needs a new end
  const nothing: ExtendAgentSessionInput = {};
  // @ts-expect-error not two ends
  const twoEnds: ExtendAgentSessionInput = { ttlSeconds: 7200, noExpiry: true };
  void [longer, untilThen, noEnd, nothing, twoEnds];
  expectTypeOf(onecli.agentSessions.extend("s1", longer)).resolves.toEqualTypeOf<AgentSessionDetails>();

  // The per-call options are the last argument of every kind of method.
  expectTypeOf(onecli.vaults.list({ q: "pr" }, { signal })).resolves.toEqualTypeOf<Page<Vault>>();
  expectTypeOf(onecli.vaults.getByName("Production", { timeout: 2000 })).resolves.toEqualTypeOf<Vault>();
  expectTypeOf(onecli.vaults.create({ name: "Prod" }, { idempotencyKey: "k", maxRetries: 3 })).resolves.toEqualTypeOf<Vault>();
  expectTypeOf(onecli.vaults.sources("v1", { limit: 5 }, { signal })).resolves.toEqualTypeOf<Page<Source>>();
  expectTypeOf(onecli.vaults.connectSource("v1", { provider: "bitwarden", pairingCode: "c" })).resolves.toEqualTypeOf<Source>();
  // @ts-expect-error a 1Password connection takes a service account token, not a pairing code
  void onecli.vaults.connectSource("v1", { provider: "onepassword", pairingCode: "c" });
  expectTypeOf(onecli.sources.get("s1")).resolves.toEqualTypeOf<SourceDetails>();
  expectTypeOf(onecli.sources.entries("s1", { parent: "p", search: "x" })).resolves.toEqualTypeOf<Page<SourceEntry>>();
  expectTypeOf(onecli.sources.check("s1", "op://v/i/f")).resolves.toEqualTypeOf<SourceCheck>();
  expectTypeOf(onecli.sources.disconnect("s1")).resolves.toEqualTypeOf<void>();
  expectTypeOf<Service["source"]>().toEqualTypeOf<KeySource>();
  const fromSource: ServiceValueInput = { source: { provider: "bitwarden", ref: "bw://id/password" } };
  // @ts-expect-error a value or a source, not both
  const both: ServiceValueInput = { value: "v", source: { provider: "bitwarden", ref: "bw://id/password" } };
  void [fromSource, both];
  const keyHost = { kind: "api_key", name: "k", hostPattern: "api.example.com", injectionConfig: { headerName: "authorization" } } as const;
  // @ts-expect-error a key needs a value or a source
  void onecli.services.create("v1", { ...keyHost });
  // @ts-expect-error not both
  void onecli.services.create("v1", { ...keyHost, value: "v", source: { provider: "onepassword", ref: "op://v/i/f" } });
  expectTypeOf(onecli.services.create("v1", { ...keyHost, source: { provider: "onepassword", ref: "op://v/i/f" } })).resolves.toEqualTypeOf<Service>();
  expectTypeOf(onecli.services.create("v1", { kind: "llm_key", provider: "openai", value: "v" })).resolves.toEqualTypeOf<Service>();
  // @ts-expect-error only the providers the server knows
  void onecli.services.list("v1", { source: "lastpass" });
  expectTypeOf(onecli.services.update("i1", { name: "n" }, { ifMatch: 3, signal })).resolves.toEqualTypeOf<Service>();
  expectTypeOf(onecli.services.delete("i1", { destroy: true, signal })).resolves.toEqualTypeOf<void>();
  // @ts-expect-error setValue needs the version that was read
  void onecli.services.setValue("i1", "made-up-value", { signal });
  // @ts-expect-error an option the calls do not have
  void onecli.vaults.get("v1", { retries: 2 });
};

export const sessionShapes = async (
  signup: typeof OneCLI.signup,
  me: OneCLIAgentSession,
  identity: OneCLIIdentity,
  signal: AbortSignal,
): Promise<void> => {
  // A sign-up says what the agent is, and whose computer it runs on.
  const words: SignupInput = { computer: "agent", name: "bot", kind: "claude", services: ["github"], email: "a@b.c" };
  // @ts-expect-error computer is required
  const none: SignupInput = {};
  // @ts-expect-error a sign-up picks no vault: it gets one
  const withVault: SignupInput = { computer: "person", vaultId: "v1" };
  void [words, none, withVault];

  expectTypeOf(signup(words, { url: "https://api.test", timeout: 5000, maxRetries: 0 })).resolves.toEqualTypeOf<StartedSignup>();
  // @ts-expect-error a sign-up takes no key: it is how an agent gets one
  void signup(words, { key: "x" });
  expectTypeOf<StartedSignup["key"]>().toEqualTypeOf<string>();
  expectTypeOf<StartedSignup["claimUrl"]>().toEqualTypeOf<string>();
  expectTypeOf(identity.signups.me({ signal })).resolves.toEqualTypeOf<Signup>();
  expectTypeOf<Signup["replaceKey"]>().toEqualTypeOf<boolean>();
  expectTypeOf<Signup["claimedAs"]>().toEqualTypeOf<"device" | "machine" | null>();
  expectTypeOf(identity.signups.replaceKey()).resolves.toEqualTypeOf<SignupKey>();
  expectTypeOf<SignupKey["key"]>().toEqualTypeOf<string>();

  expectTypeOf(me.requestService("gmail", { signal })).resolves.toEqualTypeOf<ServiceRequest>();
  expectTypeOf(me.check({ service: "gmail" })).resolves.toEqualTypeOf<SessionCheck | SessionCheckUnknown>();
  expectTypeOf(me.check("GET", "https://api.example.com", { serviceId: "s1" })).resolves.toEqualTypeOf<SessionCheck | SessionCheckUnknown>();
  // @ts-expect-error a service check takes no serviceId
  void me.check({ service: "gmail" }, { serviceId: "s1" });
  expectTypeOf<SessionCheck["url"]>().toEqualTypeOf<string | null>();
  expectTypeOf(me.sandbox({ home: "/tmp/x", signal, timeout: 5000, maxRetries: 1 })).resolves.toEqualTypeOf<SandboxSession>();
  expectTypeOf(me.sandbox()).resolves.toEqualTypeOf<SandboxSession>();
  expectTypeOf(me.services({ limit: 5 })).resolves.toEqualTypeOf<Page<OwnService>>();
  expectTypeOf(me.end()).resolves.toEqualTypeOf<void>();

  // @ts-expect-error a session can never give itself a service
  void me.addService;
};

// The identity part: the reads and the sessions, and no way to manage.
export const identityShapes = async (identity: OneCLIIdentity, onecli: OneCLI, signal: AbortSignal): Promise<void> => {
  expectTypeOf(identity.me({ signal })).resolves.toEqualTypeOf<IdentitySelf>();
  expectTypeOf(identity.vaults.list()).resolves.toEqualTypeOf<Page<Vault>>();
  expectTypeOf(identity.vaults.getByName("Production")).resolves.toEqualTypeOf<Vault>();
  expectTypeOf(identity.vaults.sources("v1")).resolves.toEqualTypeOf<Page<Source>>();
  expectTypeOf(identity.services.list("v1")).resolves.toEqualTypeOf<Page<Service>>();

  // A machine has one vault, so a start may name none. Never both.
  const own: IdentityStartAgentSessionInput = { services: "all" };
  const byId: IdentityStartAgentSessionInput = { vaultId: "v1", services: ["s1"] };
  const byName: IdentityStartAgentSessionInput = { vaultName: "Production", services: "all", ttlSeconds: 600 };
  // @ts-expect-error not both a vaultId and a vaultName
  const twoVaults: IdentityStartAgentSessionInput = { vaultId: "v1", vaultName: "Production", services: "all" };
  // @ts-expect-error services is required here too
  const noServices: IdentityStartAgentSessionInput = {};
  void [own, byId, byName, twoVaults, noServices];
  expectTypeOf(identity.agentSessions.create({ services: "all" }, { signal })).resolves.toEqualTypeOf<AgentSession>();
  // @ts-expect-error the owner part needs a vault: a key has no vault of its own
  void onecli.agentSessions.create({ services: "all" });

  // @ts-expect-error an identity makes no vault
  void identity.vaults.create;
  // @ts-expect-error an identity renames no vault
  void identity.vaults.rename;
  // @ts-expect-error an identity deletes no vault
  void identity.vaults.delete;
  // @ts-expect-error an identity adds no service
  void identity.services.create;
  // @ts-expect-error an identity reads no service's details
  void identity.services.get;
  // @ts-expect-error an identity changes no service
  void identity.services.update;
  // @ts-expect-error an identity sets no value
  void identity.services.setValue;
  // @ts-expect-error an identity deletes no service
  void identity.services.delete;
  // @ts-expect-error an identity changes no permissions
  void identity.services.setPermissions;
  // @ts-expect-error an identity manages no machine
  void identity.machines;
  // @ts-expect-error an identity makes no auth key
  void identity.authKeys;
  // @ts-expect-error an identity reads no key
  void identity.keys;
  // @ts-expect-error an identity never answers what waits on a person
  void identity.approvals;
  // @ts-expect-error the auth key never goes into a sandbox: only a session has an env
  void identity.sandbox;

  // The owner part manages machines and their auth keys.
  expectTypeOf(onecli.machines.list("v1", { limit: 5 })).resolves.toEqualTypeOf<Page<Machine>>();
  // @ts-expect-error a vault's list holds machines only: there is no kind
  void onecli.machines.list("v1", { kind: "device" });
  expectTypeOf(onecli.machines.create("v1", { name: "ci" }, { idempotencyKey: "k" })).resolves.toEqualTypeOf<Machine>();
  // @ts-expect-error the body takes no kind
  void onecli.machines.create("v1", { name: "ci", kind: "device" });
  expectTypeOf(onecli.machines.update("d1", { paused: true })).resolves.toEqualTypeOf<Machine>();
  // @ts-expect-error identities is gone: it is machines
  void onecli.identities;
  expectTypeOf(onecli.authKeys.list("d1")).resolves.toEqualTypeOf<Page<AuthKey>>();
  expectTypeOf(onecli.authKeys.create("d1", { name: "runner" })).resolves.toEqualTypeOf<CreatedAuthKey>();
  // @ts-expect-error authKeys.create is sent once: it takes no idempotencyKey
  void onecli.authKeys.create("d1", { name: "runner" }, { idempotencyKey: "k" });
  expectTypeOf(onecli.authKeys.revoke("d1", "k1", { endSessions: true, signal })).resolves.toEqualTypeOf<void>();
  expectTypeOf(onecli.keys.revoke("k1", { revokeAuthKeys: true })).resolves.toEqualTypeOf<void>();
};

describe("the types", () => {
  it("give the identity part the reads of the owner part and none of its writes", () => {
    expectTypeOf<OneCLIIdentity["vaults"]>().toEqualTypeOf<VaultReads>();
    expectTypeOf<OneCLIIdentity["services"]>().toEqualTypeOf<ServiceReads>();
    expectTypeOf<OneCLIIdentity["agentSessions"]>().toEqualTypeOf<AgentSessions<IdentityStartAgentSessionInput>>();
    // The owner part's groups are the same reads, and the writes on top.
    expectTypeOf<Vaults>().toExtend<VaultReads>();
    expectTypeOf<Services>().toExtend<ServiceReads>();
    expectTypeOf<keyof VaultReads>().toEqualTypeOf<"list" | "iterate" | "get" | "getByName" | "sources" | "iterateSources">();
    expectTypeOf<keyof ServiceReads>().toEqualTypeOf<"list" | "iterate">();
    expectTypeOf<VaultReads>().not.toHaveProperty("create");
    expectTypeOf<ServiceReads>().not.toHaveProperty("create");
    expectTypeOf<OneCLI["agentSessions"]>().toEqualTypeOf<AgentSessions>();
  });

  it("keep an auth key out of plain data, and name what started a session", () => {
    expectTypeOf<AuthKey>().not.toHaveProperty("key");
    expectTypeOf<CreatedAuthKey["key"]>().toEqualTypeOf<string>();
    expectTypeOf<CreatedAuthKey["expiresAt"]>().toEqualTypeOf<string | null>();
    // @ts-expect-error an auth key takes no end date
    void ({ name: "runner", expiresInDays: 30 } satisfies AuthKeyInput);
    expectTypeOf<IdentitySelf["key"]>().not.toHaveProperty("key");
    expectTypeOf<IdentityKind>().toEqualTypeOf<"machine" | "device">();
    expectTypeOf<Machine["canChange"]>().toEqualTypeOf<boolean>();
    expectTypeOf<Machine["vaultId"]>().toEqualTypeOf<string>();
    expectTypeOf<Machine>().not.toHaveProperty("kind");
    expectTypeOf<Machine>().not.toHaveProperty("owner");
    expectTypeOf<Key>().not.toHaveProperty("agentKind");
    expectTypeOf<AgentSessionDetails["startedBy"]["via"]>().toEqualTypeOf<"dashboard" | "key" | "request" | "identity" | "mcp">();
    expectTypeOf<NonNullable<AgentSessionDetails["startedBy"]["identity"]>["kind"]>().toEqualTypeOf<IdentityKind>();
    // A key manages, approves, or both. Nothing else.
    expectTypeOf<Key["permissions"][number]>().toEqualTypeOf<"manage" | "approve">();
    expectTypeOf<Key["authKeyCount"]>().toEqualTypeOf<number>();
  });

  it("say of a waiting request whether OneCLI kept it, where it stands and whether a send failed", () => {
    expectTypeOf<Approval["kept"]>().toEqualTypeOf<boolean>();
    expectTypeOf<Approval["state"]>().toEqualTypeOf<"waiting" | "sending">();
    expectTypeOf<Approval["sendFailure"]>().toEqualTypeOf<"unreachable" | null>();
  });

  it("let a person approve a whole command, and say so in the call's outcome", () => {
    // A waiting request names the command it came from, or null.
    expectTypeOf<Approval["command"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ApprovalDecision>().toEqualTypeOf<"approve" | "deny" | "always_allow" | "approve_command">();
    // The outcome a session reads by id: command_approved is one of its states.
    expectTypeOf<components["schemas"]["AgentSessionCallOutcome"]["state"]>().toEqualTypeOf<
      "waiting" | "sending" | "answered" | "denied" | "expired" | "cancelled" | "command_approved" | "unknown"
    >();
  });

  it("say of a waiting request whether only its command can be approved", () => {
    // true: OneCLI could not keep the call, so approve is refused.
    expectTypeOf<Approval["commandOnly"]>().toEqualTypeOf<boolean>();
    // The session's own list says the same of each of its calls.
    expectTypeOf<components["schemas"]["AgentSessionHeldCall"]["commandOnly"]>().toEqualTypeOf<boolean>();
    // true: the request only reads, so approving its command covers reads only.
    expectTypeOf<Approval["commandReadsOnly"]>().toEqualTypeOf<boolean>();
    // true: the session's call came from a command, so the command can be approved.
    expectTypeOf<components["schemas"]["AgentSessionHeldCall"]["hasCommand"]>().toEqualTypeOf<boolean>();
  });

  it("give a started session every field of the server's answer but the token as data", () => {
    expectTypeOf<AgentSession>().toExtend<Omit<StartedAgentSession, "token" | "services">>();
    expectTypeOf<AgentSession["services"]>().toEqualTypeOf<readonly AgentSessionService[]>();
    expectTypeOf<AgentSession["token"]>().toEqualTypeOf<string>();
    // Plain data that is read later never has a token.
    expectTypeOf<AgentSessionDetails>().not.toHaveProperty("token");
    expectTypeOf<AgentSessionSummary>().not.toHaveProperty("token");
    expectTypeOf<AgentSessionSummary["services"]>().toEqualTypeOf<AgentSessionService[]>();
    // Four states, on the list and on one session alike.
    expectTypeOf<AgentSessionStatus>().toEqualTypeOf<"live" | "paused" | "expired" | "ended">();
    expectTypeOf<AgentSessionSummary["status"]>().toEqualTypeOf<AgentSessionStatus>();
  });

  it("say how a held request ended in the activity list, cancelled too", () => {
    expectTypeOf<Activity["approval"]>().toEqualTypeOf<"approved" | "denied" | "expired" | "cancelled" | null>();
    expectTypeOf<Pick<Activity, "answeredBy">>().toEqualTypeOf<{ answeredBy: { person: string | null; left: boolean } | null }>();
  });

  it("give the session its sandbox members and its end", () => {
    expectTypeOf<AgentSession["env"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<AgentSession["setupCommand"]>().toEqualTypeOf<string>();
    expectTypeOf<AgentSession["allowHosts"]>().toEqualTypeOf<string[]>();
    expectTypeOf<AgentSession["baseUrl"]>().toEqualTypeOf<(host: string) => string>();
    expectTypeOf<AgentSession["end"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<AgentSession>().toExtend<AsyncDisposable>();
    expectTypeOf<AgentSession>().not.toHaveProperty("credential");
    expectTypeOf<AgentSession>().not.toHaveProperty("disconnect");
  });

  it("give a session whose token you hold the same members, and no end by scope", () => {
    expectTypeOf<AgentSession>().toExtend<SandboxSession>();
    expectTypeOf<SandboxSession["env"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<SandboxSession["setupCommand"]>().toEqualTypeOf<string>();
    expectTypeOf<SandboxSession["allowHosts"]>().toEqualTypeOf<string[]>();
    expectTypeOf<SandboxSession["baseUrl"]>().toEqualTypeOf<(host: string) => string>();
    expectTypeOf<SandboxSession["token"]>().toEqualTypeOf<string>();
    expectTypeOf<SandboxSession["expiresAt"]>().toEqualTypeOf<string | null>();
    expectTypeOf<SandboxSession["end"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<SandboxSession>().not.toExtend<AsyncDisposable>();
  });

  it("keep a vault's kinds of service apart from what a session may hold", () => {
    // A vault's service is an app or a key, and so is each service of a session.
    expectTypeOf<ServiceKind>().toEqualTypeOf<"app" | "api_key" | "llm_key">();
    expectTypeOf<OwnService["kind"]>().toEqualTypeOf<"app" | "api_key" | "llm_key">();
    expectTypeOf<AgentSessionService["kind"]>().toEqualTypeOf<"app" | "api_key" | "llm_key">();
    // true: a service of the organization shared with the vault, not the vault's own.
    expectTypeOf<AgentSessionService["shared"]>().toEqualTypeOf<boolean>();
    expectTypeOf<Service>().toHaveProperty("app");
    expectTypeOf<Service>().not.toHaveProperty("service");
  });

  it("type an API error's code as the codes the API names, and as any other string", () => {
    expectTypeOf<OneCLIApiError["code"]>().toEqualTypeOf<ApiErrorCode | (string & {})>();
    expectTypeOf<"not_found">().toMatchTypeOf<ApiErrorCode>();
    // A code a newer server answers is still a code.
    expectTypeOf<"a_code_from_later">().toMatchTypeOf<OneCLIApiError["code"]>();
    // Wider than the list, or an editor would offer nothing and a comparison would be all there is.
    expectTypeOf<OneCLIApiError["code"]>().not.toEqualTypeOf<string>();
  });
});
