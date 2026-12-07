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

For Python, use [`onecli-sdk`](https://github.com/onecli/python-sdk), the twin of this SDK: the same calls, checks, retries and errors, with Python names.

## Two parts, one package

The SDK has an **owner part** and an **agent part**. The key you hold picks the part.

| Part | Made with | Key | Can |
| --- | --- | --- | --- |
| Owner | `new OneCLI({ key })` | a managing key (`oc_key_...`) | manage vaults, items, agents and approvals |
| Agent | `OneCLI.agent()` | the agent's credential (`oc_agent_...`) | see its own vault's items, check a call, ask for an item, set up a sandbox |

A key of the wrong kind throws at once, before any network call, and the message names the right part. The server checks every call anyway: an agent credential never reaches an owner call.

No key at all? [`OneCLI.signUp()`](#an-agent-that-signs-up-with-no-key) asks a person to connect your agent, and they pick its vault.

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
```

No answer ever carries an item's value. Every owner call is in the [table below](#owner-calls).

## An agent for a sandbox

`agents.create` answers everything a sandbox needs to call APIs through the gateway. `Sandbox` below stands for your sandbox provider's own SDK. Each one has its own names for the two options.

```typescript
await using agent = await onecli.agents.create({ vaultName: "ci", ttlSeconds: 3600 });

const sandbox = await Sandbox.create({
  env: agent.env, // proxy settings, certificate paths and the agent's credential
  allowedHosts: agent.allowHosts, // the gateway and the API, nothing else
});
await sandbox.exec(agent.setupCommand); // once, before the first call
await sandbox.exec("curl https://api.stripe.com/v1/balance"); // the gateway adds the key

// Leaving this scope disconnects the agent.
```

`await using` needs TypeScript 5.2 or later. Without it, call `await agent.disconnect()` in a `finally`.

| Member | What it is |
| --- | --- |
| `agent.env` | The environment variables for the sandbox, as a plain object. It holds the credential: do not log it. |
| `agent.setupCommand` | One shell line to run once in the sandbox. It writes the certificate files that `env` points at. It holds no secret, and running it again is safe. Where a command is a list of arguments: `["sh", "-c", agent.setupCommand]`. |
| `agent.allowHosts` | The hosts the sandbox must reach: the gateway and the API. Enough for an allow list. |
| `agent.baseUrl(host)` | A base URL on the gateway for one API, for a client that cannot use the proxy settings. See [below](#a-client-that-cannot-use-a-proxy). |
| `agent.disconnect()` | Disconnects the agent, and its credential stops working. Safe to call twice. |
| `agent.credential` | The credential itself (`oc_agent_...`). It cannot be read again later. |

Good to know:

- Give `agent.env` when the sandbox is made, so every command in it has the settings.
- Until `setupCommand` has run, HTTPS calls in the sandbox fail with a certificate error.
- The sandbox needs `sh`, `curl` and the system's root certificates (the `ca-certificates` package).
- `console.log(agent)` and `JSON.stringify(agent)` show `[redacted]` for the credential and leave `env` out.
- The certificate files go to `/tmp/onecli` in the sandbox. For another folder, pass `home: "/an/absolute/path"` to `agents.create`.
- The sandbox must be able to reach the API address your client uses. `agent.env` passes it on as `ONECLI_API_HOST`.

### What works through the gateway

Checked with the hosted gateway, in a sandbox that allows only `agent.allowHosts`:

| Client | Works |
| --- | --- |
| `curl`, `git`, `npm`, `pip`, Python `requests`, Node `fetch`, Deno, Bun, Go `net/http` | Yes |
| Node's `http` and `https` modules, and what is built on them (axios, got) | Yes in a sandbox with an open network. No behind an allow list that goes by host name: Node (22, 24 and 26 when this was written) gives an HTTPS proxy no server name ([nodejs/node#66718](https://github.com/nodejs/node/issues/66718)), so the allow list drops the connection. Use `agent.baseUrl(host)` there. |
| `wget`, Python `urllib` | No. They cannot use an HTTPS proxy. Use `agent.baseUrl(host)`. |

Call `https://` addresses. The gateway refuses a plain `http://` call to a host that has an item (403 `cleartext_refused`), so a key never travels in clear text. Node `fetch` cannot send a plain `http://` call through the gateway at all: it fails with a protocol error (Node 24 when this was written).

### How long the agent lives

```typescript
await onecli.agents.create({ vaultId }); // stops by itself after 1 hour
await onecli.agents.create({ vaultId, ttlSeconds: 4 * 3600 }); // 5 minutes to 90 days
await onecli.agents.create({ vaultId, expiresAt: endOfTheRun }); // a Date or an ISO 8601 string
await onecli.agents.create({ vaultId, noExpiry: true }); // until it is disconnected
```

Give at most one of the three. Set the lifetime above your longest run: when it ends, the sandbox's calls start to fail. With `ttlSeconds` the agent lives at least that long, and a few seconds more.

An agent that has ended (its lifetime ran out, or it was disconnected) fails the same way everywhere, from the next call on:

- Through the proxy, the gateway refuses the tunnel with 407. `curl` exits with code 56 (`CONNECT tunnel failed, response 407`), and Node `fetch` throws `TypeError: Request was cancelled` (Node 24 when this was written).
- `agent.baseUrl(host)` and the API answer 401 `unauthenticated`.
- `onecli.agents.get(id)` shows `status: "expired"` for one that ran out, until it is disconnected.

Make a new agent to go on.

### A vault by name

`vaultName` takes the vault's exact name, capital letters too. `onecli.vaults.getByName(name)` is the same lookup on its own. Both throw when no vault has the name, and when more than one has it: names are not unique, ids are. Give `vaultId` or `vaultName`, never both.

### Words that describe an agent

These show in the dashboard and in the activity list. None of them decides what the agent may do: its vault does.

| Field | What it is |
| --- | --- |
| `name` | The agent's name. Left out: the agent is named after `host`, or the server picks a name. |
| `runtime` | What the agent runs on: `docker`, `linux`, `macos` or `windows`. |
| `host` | The machine's host name. |
| `provider` | Where it runs: a short label in small letters, such as `e2b`. |
| `kind` | Which agent it is: a short label in small letters, such as `claude` or `codex`. |

### A client that cannot use a proxy

`agent.baseUrl("api.example.com")` gives `https://<gateway>/r/api.example.com`. Set it as the client's base URL and send the agent's credential as `Authorization: Bearer`. The gateway takes the credential off and adds the real key, as it does through the proxy. No certificate and no setup command are needed, and `agent.env` lets a call to the gateway skip the proxy.

- The client must be able to send `Authorization: Bearer`. One that can only send its key in another header, such as `x-api-key`, cannot use this.
- A host with no item in the agent's vault answers 403. The body's error is `credential_not_found`, with a `secret_url` for adding the item, and `parseGatewayError(body)` reads it. The `X-OneCLI-Decision` header says `no_credential`.

## An agent that signs up, with no key

Your code holds no managing key here. It asks to be connected, and a person approves it in the dashboard and picks the vault. It is what `onecli connect` does with no token.

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const signup = await OneCLI.signUp({ name: "research-bot", runtime: "linux", kind: "claude" });
console.log(`Open ${signup.verificationUrl} and type ${signup.userCode}`);

const agent = await signup.wait(); // polls until your person decides
await saveCredential(agent.credential); // shown once: keep it now, somewhere safe

const sandbox = await Sandbox.create({ env: agent.env, allowedHosts: agent.allowHosts });
await sandbox.exec(agent.setupCommand);
```

- Your person opens `verificationUrl`, signs in, types `userCode`, picks a vault and approves. What the agent may use is their choice.
- A sign-up lasts 15 minutes (`expiresAt`). `wait()` polls every `interval` seconds, as the server asks, slows down when the server says so, and stops by itself after the sign-up ends.
- `wait()` throws `OneCLIApiError` with `code` `access_denied` when your person says no, and `expired_token` when the sign-up is over: start a new one. When the server no longer has the sign-up (a computer that slept past its end), it throws a `OneCLIError` that says so, with the server's answer as `cause`. After any other error, call `wait()` again. `wait({ signal })` stops it.
- The answer is a `SandboxAgent`: `env`, `setupCommand`, `allowHosts`, `baseUrl(host)` and `credential`, as [above](#an-agent-for-a-sandbox). It has no `disconnect()`: your person disconnects it in the dashboard, or a managing key does with `agents.disconnect(agent.id)`.
- `signUp` is sent once, and again only when the server was too busy to start it (429): a second try could start a second sign-up. The server limits how many sign-ups one address can start, and its 429 says when to try again.
- Neither `console.log` nor `JSON.stringify` shows the poll token of a sign-up or the credential of the agent.
- Two `wait()` calls at once make one poll and share its answer or its error, and the first call's `signal` stops both. The Python SDK's second call tries again itself after a failure.
- Next time, start from the saved credential, as below.

## A credential you already hold

For an agent credential you have already, from a sign-up, `agents.create` or `onecli connect`:

```typescript
const agent = await OneCLI.agent({ credential: savedCredential }).sandbox();

const sandbox = await Sandbox.create({ env: agent.env, allowedHosts: agent.allowHosts });
await sandbox.exec(agent.setupCommand);
```

- One call, `GET /v2/agents/me`. Everything the server sent is checked before `sandbox()` answers, so a bad answer fails here and not when the sandbox starts.
- The answer is a `SandboxAgent`, the same as `wait()` gives. For the certificate files in another folder, pass `sandbox({ home: "/an/absolute/path" })`.
- An agent that has ended (disconnected, or its lifetime ran out) fails with 401 `unauthenticated`. Make a new one or sign up again.

## Owner calls

| Call | Route |
| --- | --- |
| `vaults.list({ q?, limit?, cursor? })`, `vaults.iterate()` | `GET /v2/vaults` |
| `vaults.get(id)`, `vaults.create({ name })`, `vaults.rename(id, { name })`, `vaults.delete(id)` | `/v2/vaults/:id` |
| `vaults.getByName(name)` (the one vault with exactly this name) | `GET /v2/vaults?q=` |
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
| `agents.create({ vaultId or vaultName, name?, runtime?, host?, provider?, kind?, ttlSeconds? or expiresAt? or noExpiry?, home? })` | `POST /v2/agents` |
| `agents.get(id)`, `agents.rename(id, { name })`, `agents.disconnect(id)` | `/v2/agents/:id` |
| `agents.create(input, { heldCredential?, replace? })` | `POST /v2/agents` with `OneCLI-Agent-Credential` |
| `OneCLI.connect(connectToken, { name?, runtime?, expiresAt?, heldCredential?, replace? })` | `POST /v2/agents` with a vault's connect token |
| `approvals.list({ vault? })`, `approvals.decide(id, { vault, decision })` (a key needs the `approve` permission) | `/v2/approvals` |
| `keys.list()`, `keys.iterate()`, `keys.get(id)`, `keys.revoke(id)` (a key cannot make a key) | `/v2/keys` |
| `orgRules.list()`, `.get(id)`, `.create(input)`, `.update(id, change)`, `.delete(id)` | `/v2/org/rules` |
| `activity.list({ vault?, agent?, result?, from?, to? })`, `activity.iterate()` | `GET /v2/activity` |
| `activity.usage({ days?, vault?, agent? })` | `GET /v2/usage` |
| `health()` | `GET /v2/health` |

## Retries, timeouts and request ids

A call that failed is tried again only when that cannot do its work twice.

| Call | Tried again on |
| --- | --- |
| Reads, `PUT` and `DELETE` | no answer (network, timeout), 429, 502, 503, 504 |
| Creates that take an `Idempotency-Key`: `vaults.create`, `items.create`, `items.restore`, `items.restoreVersion`, `orgRules.create` | The same. The SDK sends the key itself, one key for every try of a call. |
| Every other call: `agents.create`, a new connect token, a rename or another `PATCH`, the agent part's `check` | 429 only. After a lost answer the call may have run, and a second run could make a second agent. |

```typescript
const onecli = new OneCLI({
  maxRetries: 3,
  onResponse: ({ method, path, status, requestId, attempt }) =>
    console.log(method, path, status, requestId, attempt),
});

await onecli.vaults.list({}, { signal: AbortSignal.timeout(5000), maxRetries: 0 });
```

- `maxRetries` (default 2, at most 10) is how many more tries a call gets. `0` turns retries off.
- `timeout` (default 10000) is the milliseconds one try may take. A whole call never takes longer than `timeout` times `maxRetries + 1`, the waits between tries included.
- The wait before the next try is random: up to half a second, then up to 1, 2, 4 and at most 8 seconds. When the server sends `Retry-After`, the SDK waits that long if it fits in the call's time. If it does not fit, the call fails at once and the error carries `retryAfter`.
- Every method of both parts takes `{ signal, timeout, maxRetries }` as its last argument (the kept `/v1` call and `OneCLI.connect` do not). Aborting the signal stops the call at once, during a wait too.
- `idempotencyKey` on a create makes two calls count as one: `vaults.create({ name }, { idempotencyKey })` with the same key gives the first answer again for 24 hours. A key is 1 to 255 letters, digits or signs, with no space.
- `onResponse` is called after every answer with `{ method, path, status, requestId, attempt, durationMs }`, never a header or a body. Use it to log request ids. Errors carry `requestId` too.
- A write that is tried again after a lost answer can fail when its first try did the work: a `DELETE` with 404, a write with `ifMatch` with a version conflict.
- The kept `/v1` call, `v1.getGatewaySkill`, is sent once.

## Agent part

Inside a sandbox that has `ONECLI_AGENT_CREDENTIAL` and `ONECLI_API_HOST` (`agent.env` holds both, and the `onecli connect` command writes them):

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
console.log(ask.message, ask.url);                       // a link for the agent's person: GitHub's connect step in the vault

const settings = await me.sandbox();                      // env, setupCommand and allowHosts, for a sandbox you start
```

The agent part has these five calls and nothing else. It sees the items of its own vault, never a value. `sandbox()` is described in [A credential you already hold](#a-credential-you-already-hold).

## Environment variables

| Variable | Used by |
| --- | --- |
| `ONECLI_API_KEY` | owner part, when `key` is not given |
| `ONECLI_AGENT_CREDENTIAL` | agent part, when `credential` is not given |
| `ONECLI_URL` | both (default `https://api.onecli.sh`) |
| `ONECLI_API_HOST` | agent part, `OneCLI.connect` and `OneCLI.signUp`, when `url` and `ONECLI_URL` are not given |
| `ONECLI_PROJECT_ID` | the kept `/v1` call, as the vault id a managing key needs |

## Errors

A failed call throws `OneCLIApiError` (a `OneCLIRequestError`) with `statusCode`, `code` (for example `not_found`), `reason`, `details`, `requestId` and `retryAfter`. A network failure or a wrong key throws `OneCLIError`. Messages never contain a key, a credential or a proxy address with a credential in it.

Every call sends `OneCLI-Client: node-sdk/<version>`.

## What changed in 4.2

- `OneCLI.signUp()` starts an agent sign-up with no key, and `wait()` answers the agent once a person approves it. See [An agent that signs up](#an-agent-that-signs-up-with-no-key).
- `OneCLI.agent({ credential }).sandbox()` gives a sandbox's settings for a credential you already hold. See [A credential you already hold](#a-credential-you-already-hold).
- Both answer a `SandboxAgent`. `ConnectedAgent`, which `agents.create` answers, now extends it and is otherwise unchanged.

## What changed in 4.1

- Node.js 22 or later.
- An agent made with no lifetime now stops by itself after one hour. `noExpiry: true` gives the old behaviour.
- `agents.create` answers a `ConnectedAgent`. It has every field of the old answer, so code that reads `agent.credential` and `agent.gateway` keeps working. `JSON.stringify(agent)` now shows `[redacted]` for the credential.
- Calls are tried again by default. `maxRetries: 0` gives one try, as before.
- `vaults.get` answers a `Vault`. `VaultDetail` is a deprecated name for the same type.
- `v1.getContainerConfig`, `v1.applyContainerConfig`, `v1.listAgents` and `v1.ensureAgent` are removed, with their types. OneCLI 3.0 removed their routes, so each call could only fail with 410. `v1.getGatewaySkill` stays.

## Upgrading from 3.x

4.0 follows OneCLI 3.0, where credentials live in vaults and an agent draws from one vault.

- `new OneCLI({ apiKey })` still works. `key` is the new name.
- `createAgent` is now `agents.create({ vaultId })`, and it returns the agent's credential.
- `getContainerConfig`, `applyContainerConfig`, `listAgents` and `ensureAgent` are removed. OneCLI 3.0 removed their routes and no longer accepts an agent token from before 3.0. Make the agent again with `agents.create` and give its sandbox or container `agent.env`: see [An agent for a sandbox](#an-agent-for-a-sandbox).
- `getGatewaySkill` is now `onecli.v1.getGatewaySkill`, deprecated. It takes the same project API keys as 3.x. A managing key needs `projectId` set to a vault id (sent as `X-Project-Id`).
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
