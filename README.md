<h1 align="center">
  <code>@onecli-sh/sdk</code>
</h1>

<p align="center">
  Official Node.js SDK for <a href="https://onecli.sh">OneCLI</a>. Keep credentials in vaults, connect agents to them, and let agents call APIs through the OneCLI gateway without ever seeing a secret.
</p>

<p align="center">
  <a href="https://onecli.sh/docs/sdks/node">Documentation</a> &nbsp;|&nbsp;
  <a href="https://onecli.sh">Website</a> &nbsp;|&nbsp;
  <a href="https://github.com/onecli/node-sdk">GitHub</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@onecli-sh/sdk">
    <img src="https://img.shields.io/npm/v/@onecli-sh/sdk.svg" alt="npm version" />
  </a>
  <a href="https://github.com/onecli/node-sdk/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" />
  </a>
  <a href="https://www.npmjs.com/package/@onecli-sh/sdk">
    <img src="https://img.shields.io/node/v/@onecli-sh/sdk.svg" alt="Node.js version" />
  </a>
</p>

---

## Installation

```bash
npm install @onecli-sh/sdk
```

Node.js 22 or later. No runtime dependencies.

## Two parts, one package

The SDK has an **owner part** and an **agent part**. The key you hold picks the part.

| Part | Made with | Key | Can |
| --- | --- | --- | --- |
| Owner | `new OneCLI({ key })` | a managing key (`oc_key_...`) | manage vaults, items, agents and approvals |
| Agent | `OneCLI.agent()` | the agent's credential (`oc_agent_...`) | see its own vault's items, check a call, ask for an item |

A key of the wrong kind throws at once, before any network call, and the message names the right part. The server checks every call anyway: an agent credential never reaches an owner call.

## Owner part

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const onecli = new OneCLI({ key: process.env.ONECLI_API_KEY });

const vault = await onecli.vaults.create({ name: "ci" });

await onecli.items.create(vault.id, {
  kind: "api_key",
  name: "Stripe test key",
  value: process.env.STRIPE_TEST_KEY!,
  hostPattern: "api.stripe.com",
  injectionConfig: { headerName: "Authorization", valueFormat: "Bearer {value}" },
});

// An agent for a sandbox your script starts. The credential is in this answer once.
const agent = await onecli.agents.create({
  vaultId: vault.id,
  runtime: "docker",
  expiresAt: new Date(Date.now() + 60 * 60 * 1000), // stops by itself in an hour
});
// Pass agent.credential into the sandbox as ONECLI_AGENT_CREDENTIAL. Do not log it.
// agent.gateway.{address,scheme} is where the sandbox sends its calls.
```

| Call | Route |
| --- | --- |
| `vaults.list({ q?, limit?, cursor? })`, `vaults.iterate()` | `GET /v2/vaults` |
| `vaults.get(id)`, `vaults.create({ name })`, `vaults.rename(id, { name })`, `vaults.delete(id)` | `/v2/vaults/:id` |
| `vaults.connectToken.get(id)`, `.create(id)`, `.disable(id)` | `/v2/vaults/:id/connect-token` |
| `vaults.connectTokens.list(id, { limit?, cursor? })`, `.iterate(id)` (one-use tokens, never a token itself) | `GET /v2/vaults/:id/connect-tokens` |
| `vaults.connectTokens.create(id, { name?, provider?, expiresInMinutes? })` (connects one agent, shown once) | `POST /v2/vaults/:id/connect-tokens` |
| `vaults.connectTokens.revoke(id, tokenId)` | `DELETE /v2/vaults/:id/connect-tokens/:tokenId` |
| `items.list(vaultId, { deleted? })`, `items.iterate(vaultId)` | `GET /v2/vaults/:id/items` |
| `items.create(vaultId, input)` (an API key or an LLM key) | `POST /v2/vaults/:id/items` |
| `items.get(id)`, `items.update(id, change, { ifMatch? })`, `items.delete(id, { destroy? })`, `items.restore(id)` | `/v2/items/:id` |
| `items.setValue(id, value, { ifMatch })` | `PUT /v2/items/:id/value` |
| `items.versions(id)`, `items.restoreVersion(id, version)` | `/v2/items/:id/versions` |
| `items.getPermissions(id)`, `items.setPermissions(id, { item, tools? })` | `/v2/items/:id/permissions` |
| `agents.list({ vault?, q? })`, `agents.iterate()` | `GET /v2/agents` |
| `agents.create({ vaultId, name?, runtime?, expiresAt? })` | `POST /v2/agents` |
| `agents.get(id)`, `agents.rename(id, { name })`, `agents.disconnect(id)` | `/v2/agents/:id` |
| `agents.create(input, { heldCredential?, replace? })` | `POST /v2/agents` with `OneCLI-Agent-Credential` |
| `OneCLI.connect(connectToken, { name?, runtime?, expiresAt?, heldCredential?, replace? })` | `POST /v2/agents` with a vault's connect token |
| `approvals.list({ vault? })`, `approvals.decide(id, { vault, decision })` (a key needs the `approve` permission) | `/v2/approvals` |
| `keys.list()`, `keys.iterate()`, `keys.get(id)`, `keys.revoke(id)` (a key cannot make a key) | `/v2/keys` |
| `orgRules.list()`, `.get(id)`, `.create(input)`, `.update(id, change)`, `.delete(id)` | `/v2/org/rules` |
| `activity.list({ vault?, agent?, result?, from?, to? })`, `activity.iterate()` | `GET /v2/activity` |
| `activity.usage({ days?, vault?, agent? })` | `GET /v2/usage` |
| `health()` | `GET /v2/health` |

No answer ever carries an item's value.

## Agent part

Inside a sandbox that has `ONECLI_AGENT_CREDENTIAL` (the `onecli connect` command writes it):

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const me = OneCLI.agent();

const { vault, gateway } = await me.status();          // onecli status
for await (const item of me.iterateItems()) {           // onecli items
  console.log(item.name, item.hosts, item.allows, item.state);
}
const verdict = await me.check("POST", "https://api.stripe.com/v1/charges"); // onecli check
// verdict.decision: allowed | blocked | needs_approval | no_item | destination_refused | unknown

const ask = await me.request("github");                  // onecli request
console.log(ask.message, ask.url);                       // a link for the agent's person
```

The agent part has these four calls and nothing else. It sees the items of its own vault, never a value.

## Environment variables

| Variable | Used by |
| --- | --- |
| `ONECLI_API_KEY` | owner part, when `key` is not given |
| `ONECLI_AGENT_CREDENTIAL` | agent part, when `credential` is not given |
| `ONECLI_URL` | both (default `https://api.onecli.sh`) |
| `ONECLI_API_HOST` | agent part, when `url` and `ONECLI_URL` are not given |
| `ONECLI_PROJECT_ID` | the kept `/v1` calls with an organization key |

## Errors

A failed call throws `OneCLIApiError` (a `OneCLIRequestError`) with `statusCode`, `code` (for example `not_found`), `reason`, `details`, `requestId` and `retryAfter`. A network failure or a wrong key throws `OneCLIError`. Messages never contain a key, a credential or a proxy address with a credential in it.

Every call sends `OneCLI-Client: node-sdk/<version>`.

## Upgrading from 3.x

4.0 follows OneCLI 3.0, where credentials live in vaults and an agent draws from one vault.

- `new OneCLI({ apiKey })` still works. `key` is the new name.
- `createAgent` is now `agents.create({ vaultId })`, and it returns the agent's credential.
- The calls OneCLI 3.0 keeps for machines that already run them are under `onecli.v1`, all deprecated: `getContainerConfig`, `applyContainerConfig`, `getGatewaySkill`, `listAgents`, `ensureAgent`. They take the same project API keys as 3.x. A managing key works too, with `projectId` set to the vault id (sent as `X-Project-Id`). Agents from before 3.0 and their tokens keep working through them. `ensureAgent` no longer creates an agent: it succeeds for one that exists.
- Removed, as their routes are: agent grants, effective credentials and permissions, organization connections, apps, the old rules and policy, `provisionProject` and `configureManualApproval`. Per-item permissions (`items.setPermissions`), `orgRules` and `approvals` replace them.
- `parseGatewayError` reads every error code the 3.0 gateway sends, including `credential_unavailable`, `app_not_connected`, `connection_needs_reconnect` and `manual_approval_denied`. It now needs a string `message` too, so a provider body that only shares a code name is not taken for a gateway error.

## Development

```bash
pnpm install         # Install dependencies
pnpm run build       # Build CJS + ESM
pnpm run typecheck   # Type-check without emitting
pnpm run test        # Unit tests
pnpm run gen:types   # Regenerate src/v2/openapi.ts from openapi/v2.json
pnpm run check:publint  # Check package.json and the files it points to
pnpm run check:types    # Check that the types resolve for every kind of consumer
pnpm run check:package  # Pack, install the tarball in an empty project, load it and type-check it
pnpm run sync:spec   # Copy openapi/v2.json from ../onecli-cloud (origin/main) and regenerate
CHECK=1 pnpm run sync:spec  # Exit 1 when the copy is out of date
ONECLI_LIVE_URL=... ONECLI_LIVE_KEY=... pnpm run test:live  # Live test, deletes what it makes
```

`openapi/v2.json` is the server's API description. The public types are aliases of the generated schemas, so a change there shows up as a type error.

## License

MIT. See [LICENSE](LICENSE).
