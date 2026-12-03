// What the type checker refuses and allows. `pnpm typecheck` is the real test
// here: a `@ts-expect-error` line fails it when the line below stops being an
// error. The code in `shapes` is never run.
import { describe, expectTypeOf, it } from "vitest";
import type {
  ConnectedAgent,
  CreateAgentInput,
  CreatedAgent,
  Item,
  KeptAgent,
  OneCLI,
  Page,
  Vault,
  VaultDetail,
} from "../src/index.js";

const soon = new Date(0);

export const shapes = async (onecli: OneCLI, signal: AbortSignal): Promise<void> => {
  // One vault, by id or by name.
  const byId: CreateAgentInput = { vaultId: "v1" };
  const byName: CreateAgentInput = { vaultName: "Production" };
  // @ts-expect-error a vault is required
  const noVault: CreateAgentInput = { name: "bot" };
  // @ts-expect-error not both a vaultId and a vaultName
  const twoVaults: CreateAgentInput = { vaultId: "v1", vaultName: "Production" };

  // At most one lifetime.
  const hour: CreateAgentInput = { vaultId: "v1" };
  const ttl: CreateAgentInput = { vaultId: "v1", ttlSeconds: 600 };
  const until: CreateAgentInput = { vaultId: "v1", expiresAt: soon };
  const untilText: CreateAgentInput = { vaultId: "v1", expiresAt: "2026-12-24T00:00:00Z" };
  const forever: CreateAgentInput = { vaultId: "v1", noExpiry: true };
  // @ts-expect-error not both ttlSeconds and expiresAt
  const twoLifetimes: CreateAgentInput = { vaultId: "v1", ttlSeconds: 600, expiresAt: soon };
  // @ts-expect-error not both ttlSeconds and noExpiry
  const ttlAndForever: CreateAgentInput = { vaultId: "v1", ttlSeconds: 600, noExpiry: true };
  // @ts-expect-error not both expiresAt and noExpiry
  const untilAndForever: CreateAgentInput = { vaultId: "v1", expiresAt: soon, noExpiry: true };
  // @ts-expect-error ttlSeconds is a number
  const ttlText: CreateAgentInput = { vaultId: "v1", ttlSeconds: "600" };

  // The words that describe an agent.
  const labelled: CreateAgentInput = {
    vaultName: "Production",
    name: "nightly",
    runtime: "docker",
    host: "box-7",
    provider: "e2b",
    kind: "claude",
    home: "/home/agent/.onecli",
    ttlSeconds: 900,
  };
  // @ts-expect-error runtime is one of the four the server knows
  const oddRuntime: CreateAgentInput = { vaultId: "v1", runtime: "plan9" };
  // @ts-expect-error a field the call does not have
  const typo: CreateAgentInput = { vaultId: "v1", ttlSecond: 600 };

  void [byId, byName, noVault, twoVaults, hour, ttl, until, untilText, forever];
  void [twoLifetimes, ttlAndForever, untilAndForever, ttlText, labelled, oddRuntime, typo];

  // With no held credential the answer always has a credential.
  expectTypeOf(onecli.agents.create(byId)).resolves.toEqualTypeOf<ConnectedAgent>();
  expectTypeOf(onecli.agents.create(byName, { signal, timeout: 5000, maxRetries: 0 })).resolves.toEqualTypeOf<ConnectedAgent>();
  // With one, the server may answer the agent the place already holds.
  expectTypeOf(onecli.agents.create(byId, { heldCredential: "x" })).resolves.toEqualTypeOf<ConnectedAgent | KeptAgent>();
  expectTypeOf(onecli.agents.create(byId, { heldCredential: "x", replace: true, signal })).resolves.toEqualTypeOf<
    ConnectedAgent | KeptAgent
  >();

  // The per-call options are the last argument of every kind of method.
  expectTypeOf(onecli.vaults.list({ q: "pr" }, { signal })).resolves.toEqualTypeOf<Page<Vault>>();
  expectTypeOf(onecli.vaults.getByName("Production", { timeout: 2000 })).resolves.toEqualTypeOf<Vault>();
  expectTypeOf(onecli.vaults.create({ name: "Prod" }, { idempotencyKey: "k", maxRetries: 3 })).resolves.toEqualTypeOf<Vault>();
  expectTypeOf(onecli.items.update("i1", { name: "n" }, { ifMatch: 3, signal })).resolves.toEqualTypeOf<Item>();
  expectTypeOf(onecli.items.delete("i1", { destroy: true, signal })).resolves.toEqualTypeOf<void>();
  // @ts-expect-error setValue needs the version that was read
  void onecli.items.setValue("i1", "made-up-value", { signal });
  // @ts-expect-error an option the calls do not have
  void onecli.vaults.get("v1", { retries: 2 });
};

describe("the types", () => {
  it("keep code written for 4.0 compiling", () => {
    // The new agent has every field of the old answer.
    expectTypeOf<ConnectedAgent>().toExtend<CreatedAgent>();
    // The old name of a vault read is the same type now.
    expectTypeOf<VaultDetail>().toEqualTypeOf<Vault>();
  });

  it("give the agent its sandbox members", () => {
    expectTypeOf<ConnectedAgent["env"]>().toEqualTypeOf<Record<string, string>>();
    expectTypeOf<ConnectedAgent["setupCommand"]>().toEqualTypeOf<string>();
    expectTypeOf<ConnectedAgent["allowHosts"]>().toEqualTypeOf<string[]>();
    expectTypeOf<ConnectedAgent["baseUrl"]>().toEqualTypeOf<(host: string) => string>();
    expectTypeOf<ConnectedAgent["disconnect"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<ConnectedAgent>().toExtend<AsyncDisposable>();
  });
});
