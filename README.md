<h1 align="center">
  <code>@onecli-sh/sdk</code>
</h1>

<p align="center">
  Official Node.js SDK for <a href="https://onecli.sh">OneCLI</a>. Keep keys and app connections in vaults, start agent sessions for the services you choose, and let agents call APIs through the OneCLI gateway without ever seeing a secret.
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

## Three parts, one package

A vault holds **services**: keys and app connections. An **agent session** is a token for chosen services of one vault, with an end date. An **identity** starts agent sessions and can do nothing else: a **machine** (a vault's machine identity, with an **auth key**) or a **device** (a person's device, signed in by `onecli login`, with a **device key**). The SDK has an **owner part**, an **identity part** and a **session's own part**. The key you hold picks the part.

| Part | Made with | Key | Can |
| --- | --- | --- | --- |
| Owner | `new OneCLI({ key })` | a managing key (`oc_key_...`) | manage vaults and services, machines and their auth keys, start and end agent sessions, answer held calls |
| Identity | `OneCLI.identity()` | a machine's auth key (`oc_auth_...`) or a device key (`oc_device_...`) | start agent sessions on the vaults it reaches, change and end the ones it started, read those vaults and their services. Nothing else |
| The session's own | `OneCLI.agentSession()` | the session's token (`oc_agent_...`) | see the services it was given, check a call, set up a sandbox, end itself |

A key of the wrong kind throws at once, before any network call, and the message names the right part. The server checks every call anyway: a session's token and an auth key never reach a managing call, and a session can never give itself a service or more time.

No key at all? [`OneCLI.signup()`](#an-agent-that-signs-up-with-no-key) gives your agent a key now, and a person claims it later.

## Start a session with an auth key

Code that only starts agent sessions, such as a CI job or a server that runs agents in sandboxes, should hold an auth key and not a managing key. An auth key cannot read a value, change a vault, make a key or answer a held call, so a leaked one costs far less.

A person who manages a vault makes a machine for it and an auth key in the dashboard, or with the [owner part](#machines-and-auth-keys). Keep the auth key in `ONECLI_AUTH_KEY`, beside your own code.

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const identity = OneCLI.identity(); // reads ONECLI_AUTH_KEY

await using session = await identity.agentSessions.create({
  services: "all", // or a list of service ids
  ttlSeconds: 3600,
});

const sandbox = await Sandbox.create({ env: session.env, allowedHosts: session.allowHosts });
await sandbox.exec(session.setupCommand);
```

The session is the same `AgentSession` the owner part answers: see [An agent session for a sandbox](#an-agent-session-for-a-sandbox). The sandbox gets `session.env`, which holds the session's token only. **The auth key never goes into the sandbox.**

- **Which vault.** A machine has one vault, so `vaultId` and `vaultName` can be left out. A device (signed in by `onecli login`) reaches every vault its person can use, so it names one. A vault the identity does not reach answers 404. An empty `vaultId` or `vaultName` is refused: leave both out to mean a machine's own vault.
- **Its own sessions only.** `identity.agentSessions.list()` shows the sessions this identity started, and another one's session answers 404.
- **No tie to the key.** A new auth key has no end date unless it is made with one, and stops by itself after 90 days unused. An older key keeps its end: when `me().key.expiresAt` is not null, the key stops then. Its end or its revoke does not end the sessions it started: they belong to the machine. A device key lasts 90 days, and signing the device out ends the sessions it started.
- **Paused or deleted.** A person can pause a machine: its auth keys answer 403 (`error.details[0].issue` is `identity_paused`) and its sessions are paused, until it is turned on again. Deleting it revokes its auth keys and ends its sessions. An auth key that ran out, was revoked or belongs to a deleted machine answers 401, and so does a device key that ran out or was signed out: run `onecli login` again. A call an identity may not make answers 403 with `identity_not_allowed`.

| Call | Route |
| --- | --- |
| `me()` (the identity, `kind` `machine` or `device`, its organization, and the `key` that called with its end date, or null for none) | `GET /v2/identity` |
| `signups.me()`, `signups.replaceKey()` (for a key from [`OneCLI.signup()`](#an-agent-that-signs-up-with-no-key)) | `GET /v2/signups/me`, `POST /v2/signups/me/key` |
| `vaults.list({ q?, limit?, cursor? })`, `vaults.iterate()`, `vaults.get(id)`, `vaults.getByName(name)` | `GET /v2/vaults`, `GET /v2/vaults/:id` |
| `vaults.sources(id)`, `vaults.iterateSources(id)` | `GET /v2/vaults/:id/sources` |
| `services.list(vaultId)`, `services.iterate(vaultId)` (never a value) | `GET /v2/vaults/:id/services` |
| `agentSessions.create({ services, vaultId? or vaultName?, ... })` | `POST /v2/agent-sessions` |
| `agentSessions.list()`, `.iterate()`, `.get(id)`, `.rename(id, { name })`, `.extend(id, ...)`, `.addService(id, serviceId)`, `.removeService(id, serviceId)`, `.end(id)` | `/v2/agent-sessions` |

These are the owner part's own calls, with the same arguments, retries and errors. An identity is not shown people: a vault's `members` is empty for it.

## Owner part

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const onecli = new OneCLI({ key: process.env.ONECLI_API_KEY });

const vault = await onecli.vaults.create({ name: "ci" });

const stripe = await onecli.services.create(vault.id, {
  kind: "api_key",
  name: "Stripe test key",
  value: process.env.STRIPE_TEST_KEY!,
  hostPattern: "api.stripe.com",
  injectionConfig: { headerName: "Authorization", valueFormat: "Bearer {value}" },
});
```

No answer ever carries a service's value. Every owner call is in the [table below](#owner-calls).

### Keys from a secret manager

A key's value can stay in a secret manager (1Password or Bitwarden) connected to its vault. In the API a connected secret manager is a source. The gateway reads the item when a request needs it and sends it only to the key's host. Connecting one, and pointing a key at it, needs vault manage.

```typescript
// 1Password: a service account token. Bitwarden: { provider: "bitwarden", pairingCode } from `aac listen --psk`.
const op = await onecli.vaults.connectSource(vault.id, {
  provider: "onepassword",
  serviceAccountToken: process.env.OP_SERVICE_ACCOUNT_TOKEN!,
});

// Browse level by level (1Password). Bitwarden finds by website: { search: "api.openai.com" }.
for await (const entry of onecli.sources.iterateEntries(op.id, { parent: "<vault id>/<item id>" })) {
  console.log(entry.kind, entry.name, entry.ref); // names only, never a value
}

const ref = "op://Engineering/OpenAI/credential";
await onecli.sources.check(op.id, ref); // { found: true }, or throws (not_found, not_header_safe, invalid_ref, ...)

const openai = await onecli.services.create(vault.id, {
  kind: "api_key",
  name: "OpenAI",
  source: { provider: "onepassword", ref, label: ["Engineering", "OpenAI", "credential"] },
  hostPattern: "api.openai.com",
  injectionConfig: { headerName: "Authorization", valueFormat: "Bearer {value}" },
});
```

A service's `source` says where its value comes from (`{ provider, ref, label }`, or `null` for a value kept here). `services.setValue(id, { source }, { ifMatch })` points an existing key at an item, and `services.setValue(id, value, { ifMatch })` goes back to a value. `services.list(vaultId, { source: "onepassword" })` lists the keys that read from 1Password. A 1Password ref is `op://<vault>/<item>/<field>` (or with a section), a Bitwarden ref is `bw://<item id>/password` or `bw://<item id>/username`.

## An agent session for a sandbox

`agentSessions.create` starts a session and answers everything a sandbox needs to call APIs through the gateway. `Sandbox` below stands for your sandbox provider's own SDK. Each one has its own names for the two options.

```typescript
await using session = await onecli.agentSessions.create({
  vaultName: "ci",
  services: [stripe.id], // or "all"
  ttlSeconds: 3600,
});

const sandbox = await Sandbox.create({
  env: session.env, // proxy settings, certificate paths and the session's token
  allowedHosts: session.allowHosts, // the gateway and the API, nothing else
});
await sandbox.exec(session.setupCommand); // once, before the first call
await sandbox.exec("curl https://api.stripe.com/v1/balance"); // the gateway adds the key

// Leaving this scope ends the session.
```

`await using` needs TypeScript 5.2 or later. Without it, call `await session.end()` in a `finally`.

### Which services

`services` is required. There is no default.

- A list of service ids: the session may use those and nothing else. `onecli.services.list(vault.id)` gives the ids. An empty list starts a session with no service.
- `"all"`: every service the vault has now. A service added to the vault later is not in the session.
- Secret managers are not added to sessions: a key points at an item in one (see [Keys from a secret manager](#keys-from-a-secret-manager)), and a session that has the key gets its value.

Leaving `services` out is a type error. Sent anyway from plain JavaScript, the server refuses the call with 422 and starts nothing. The SDK never reads a missing list as `"all"`.

Each of a session's services says whether it is `shared`: `true` for a service of the organization that is shared with the vault. Such a service is not the vault's own, so `services.list(vaultId)` does not list it. A session's services can change while it runs: `agentSessions.addService(id, serviceId)` and `agentSessions.removeService(id, serviceId)`. An agent cannot ask for more: a person adds the service, or starts a new session.

### What the session gives you

| Member | What it is |
| --- | --- |
| `session.env` | The environment variables for the sandbox, as a plain object. It holds the token: do not log it. |
| `session.setupCommand` | One shell line to run once in the sandbox. It writes the certificate files that `env` points at. It holds no secret and takes none as an argument: the script reads the token from the environment. Running it again is safe. Where a command is a list of arguments: `["sh", "-c", session.setupCommand]`. |
| `session.allowHosts` | The hosts the sandbox must reach: the gateway and the API. Enough for an allow list. |
| `session.baseUrl(host)` | A base URL on the gateway for one API, for a client that cannot use the proxy settings. See [below](#a-client-that-cannot-use-a-proxy). |
| `session.end()` | Ends the session. Its token stops working at once for new requests. A connection already open stops on its next request. Everything else the session has open is closed: a response still streaming, a WebSocket, a tunnel, a database connection. Closing starts within 10 seconds, or within 70 seconds if the gateway could not be told. A response still streaming arrives broken, not whole. One that ends within a second of starting may still arrive whole. `fetch` throws `TypeError: terminated`. A database statement in flight is cancelled. Safe to call twice. It is done on the API's answer that the session ended or is over, and throws on any other. |
| `session.token` | The token itself (`oc_agent_...`). It is shown once, here: it cannot be read again later. |
| `session.id`, `name`, `vault`, `services`, `status`, `expiresAt`, ... | The session as it started. Read `agentSessions.get(session.id)` for how it is now. |

Good to know:

- Give `session.env` when the sandbox is made, so every command in it has the settings.
- Until `setupCommand` has run, HTTPS calls in the sandbox fail with a certificate error.
- The sandbox needs `sh`, `curl` and the system's root certificates (the `ca-certificates` package).
- `console.log(session)` and `JSON.stringify(session)` show `[redacted]` for the token and leave `env` out.
- The certificate files go to `/tmp/onecli` in the sandbox. For another folder, pass `home: "/an/absolute/path"` to `agentSessions.create`.
- The sandbox must be able to reach the API address your client uses. `session.env` passes it on as `ONECLI_API_HOST`.
- Leaving an `await using` scope ends the session on a best effort. An end that fails there is dropped, so it never takes the place of an error your own code threw in the scope. Call `session.end()` yourself to hear of a failure.
- `agentSessions.create` is never sent twice by the SDK after it may have run, and you should not wrap it in a retry of your own: see [Retries](#retries-timeouts-and-request-ids).

### What works through the gateway

Checked with the hosted gateway, in a sandbox that allows only `session.allowHosts`:

| Client | Works |
| --- | --- |
| `curl`, `git`, `npm`, `pip`, Python `requests`, Deno, Bun, Go `net/http` | Yes |
| Node `fetch`, Node 22.21 and later | Yes |
| Node `fetch`, an older Node (20, or 22 before 22.21) | No. It does not read the proxy from the environment, so the call goes straight to the host with no credential, or is blocked where the sandbox allows only `session.allowHosts`. Use `session.baseUrl(host)`, or a newer Node. |
| Node's `http` and `https` modules, and what is built on them (axios, got) | Yes in a sandbox with an open network. No behind an allow list that goes by host name: Node (22, 24 and 26 when this was written) gives an HTTPS proxy no server name ([nodejs/node#66718](https://github.com/nodejs/node/issues/66718)), so the allow list drops the connection. Use `session.baseUrl(host)` there. |
| `wget`, Python `urllib` | No. They cannot use an HTTPS proxy. Use `session.baseUrl(host)`. |

Call `https://` addresses. The gateway refuses a plain `http://` call to a host that has a service (403 `cleartext_refused`), so a key never travels in clear text. Node `fetch` cannot send a plain `http://` call through the gateway at all: it fails with a protocol error (Node 24 when this was written).

### How long the session runs

```typescript
await onecli.agentSessions.create({ vaultId, services }); // stops by itself after 1 hour
await onecli.agentSessions.create({ vaultId, services, ttlSeconds: 4 * 3600 }); // 5 minutes to 90 days
await onecli.agentSessions.create({ vaultId, services, expiresAt: endOfTheRun }); // a Date or an ISO 8601 string
await onecli.agentSessions.create({ vaultId, services, noExpiry: true }); // until someone ends it

await onecli.agentSessions.extend(session.id, { ttlSeconds: 2 * 3600 }); // a new end, counted from now
```

Give at most one of the three. Set the lifetime above your longest run: when it ends, the sandbox's calls start to fail. The server counts the time. A session started with a key never ends after the key does: its end is moved in to the key's, and `expiresAt` in the answer says when. Revoking the key ends the sessions it started.

A session is `live`, `paused`, `expired` (its end date passed) or `ended` (someone ended it, its key was revoked, its machine was deleted or its device signed out). A `paused` one is not over, but its token does not work now, because what started it can no longer use the vault: a person who was taken off it, or a machine that is paused. `startedBy` says which (`startedBy.identity.paused`). It works again by itself when the starter can use the vault again, and until then it can still be renamed, changed and ended. One that is paused or over fails the same way everywhere, from the next call on:

- Through the proxy, the gateway refuses the tunnel with 407. `curl` exits with code 56 (`CONNECT tunnel failed, response 407`), and Node `fetch` throws `TypeError: Request was cancelled` (Node 24 when this was written).
- `session.baseUrl(host)` and the API answer 401. To the session's own token the API says why in `error.code`: `session_over` (it ended or ran out: start a new one) or `session_paused` (do not start a new one: the same token works again when what started it can use the vault again). `end()` on a paused session throws that 401, because the session is not over. A person, a key or the identity that started it ends it with `agentSessions.end(id)`.
- It stays listed for 30 days: `agentSessions.list({ status: "ended" })`. It cannot be changed or started again (409).

Start a new session to go on.

### A vault by name

`vaultName` is sent to the server, which finds the vault among the ones you can use. Two vaults of that name: the call fails with 409, so use `vaultId`. Give `vaultId` or `vaultName`, never both. `onecli.vaults.getByName(name)` finds a vault by its exact name on its own.

### Words that describe the agent

These show in the dashboard and in the activity list. None of them decides what the session may use: its services do.

| Field | What it is |
| --- | --- |
| `name` | The session's name. Left out: the server picks one. |
| `runtime` | What the agent runs on: a short label in small letters, such as `docker` or `macos`. |
| `provider` | Where it runs: a short label in small letters, such as `e2b`. |
| `kind` | Which agent it is: a short label in small letters, such as `claude` or `codex`. |

### A client that cannot use a proxy

`session.baseUrl("api.example.com")` gives `https://<gateway>/r/api.example.com`. Set it as the client's base URL and send the session's token as `Authorization: Bearer`. The gateway takes the token off and adds the real key, as it does through the proxy. No certificate and no setup command are needed, and `session.env` lets a call to the gateway skip the proxy.

- The client must be able to send `Authorization: Bearer`. One that can only send its key in another header, such as `x-api-key`, cannot use this.
- A host the session has no service for is refused. See [What the gateway says](#what-the-gateway-says).

## An agent that signs up, with no key

Your code holds no key and no person is at hand. It signs up: the answer is a key that works now in an unclaimed account, and a link for your person. When they claim it, the same key works in their organization. It is what `onecli signup` does.

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const started = await OneCLI.signup({ computer: "agent", name: "research-bot", kind: "claude", services: ["github"] });
await saveToYourSecretStore("ONECLI_AUTH_KEY", started.key); // shown once: keep it now
await sendToYourPerson(started.claimUrl, started.code); // privately, never to a log

const identity = OneCLI.identity({ authKey: started.key });
const signup = await identity.signups.me(); // status: unclaimed | claimed
```

- `computer: "person"` when you work for a person at their computer: the key is a device key (`oc_device_...`). `"agent"` when you run on your own: the key is a machine's auth key (`oc_auth_...`). Either one makes an [identity part](#start-a-session-with-an-auth-key).
- Give your person `claimUrl` and `code` together, and only to them (never print or log them, the way `started` itself never prints them): whoever opens the link and signs in can claim. `mail` says whether OneCLI mailed them a link (with `email`). `unknownServices` lists the names that are neither an app nor a host, with the closest apps.
- **When your person chose the other kind.** They may claim a `person` sign-up as a machine, or an `agent` one as a device. Then `signups.me()` answers `replaceKey: true`. Call `signups.replaceKey()`, store the new key, and drop the old one: it is refused from then on.

```typescript
if ((await identity.signups.me()).replaceKey) {
  const { key } = await identity.signups.replaceKey(); // shown once
  await saveToYourSecretStore("ONECLI_AUTH_KEY", key);
  // From here on, OneCLI.identity({ authKey: key }). The old key no longer works.
}
```

- `signup` and `replaceKey` are sent once, and again only when the server was too busy to start them (429): a second `signup` could start a second account, and a second `replaceKey` is refused. `useOnly: true` (a key that never manages) is refused with `computer: "agent"`: a machine never manages.
- Neither `console.log` nor `JSON.stringify` shows the key or the claim link of a sign-up, or the key of `replaceKey`.
- Unclaimed, the account is deleted after 7 days.

## A token you already hold

For a session's token you have already, from `agentSessions.create`, `onecli connect` or the dashboard:

```typescript
const session = await OneCLI.agentSession({ token: savedToken }).sandbox();

const sandbox = await Sandbox.create({ env: session.env, allowedHosts: session.allowHosts });
await sandbox.exec(session.setupCommand);
```

- One call, `GET /v2/agent-sessions/me`. Everything the server sent is checked before `sandbox()` answers, so a bad answer fails here and not when the sandbox starts.
- The answer is a `SandboxSession`: `id`, `name`, `vaultId`, `expiresAt`, `gateway`, and `env`, `setupCommand`, `allowHosts`, `baseUrl(host)`, `token` and `end()`. It does not end when a scope is left: it is a session you were handed. For the certificate files in another folder, pass `sandbox({ home: "/an/absolute/path" })`.
- A session that is over fails with 401 `session_over`. Start a new one, or ask for one again. A paused one fails with 401 `session_paused`: do not start a new one, the same token works again when what started it can use the vault again.

## The session's own part

Inside a sandbox that has `ONECLI_AGENT_TOKEN` and `ONECLI_API_HOST` (`session.env` holds both, and the `onecli connect` command writes them):

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const me = OneCLI.agentSession();

const { vault, gateway, expiresAt } = await me.status(); // onecli status
for await (const service of me.iterateServices()) { // onecli services
  console.log(service.name, service.hosts, service.allows, service.state);
}
const verdict = await me.check("POST", "https://api.stripe.com/v1/charges"); // onecli check
// verdict.decision: allowed | blocked | needs_approval | no_service | destination_refused | unknown
const gmail = await me.requestService("gmail"); // onecli request
if (!gmail.ready) console.log(gmail.line); // Tap to add Gmail: https://...

const settings = await me.sandbox(); // env, setupCommand and allowHosts, for a sandbox you start
await me.end(); // onecli disconnect
```

| Call | What it does |
| --- | --- |
| `status()` | The session: its name, its vault, when it ends, where its gateway is. |
| `services({ limit?, cursor? })`, `iterateServices()` | The services the session was given, with what each allows. Never a value. |
| `check(method, url)` | What the gateway would decide for one call, with nothing sent. `no_service` with `code: "not_in_session"` means the vault has a service for the host that the session was not given: `service.id` names it, and a person can add it on the session's page. With `code: "permission_not_set"` or `"permission_never"` the session has the service and the vault withholds its credential: the call would go out with none, there is nothing to ask for, and only a person can change the permission. `url` is the link a person opens to fix it, and `app` the app the call is for. `check({ service })` asks about an app id or a host instead of one call. |
| `requestService(name)` | Ask for an app id (`gmail`) or a host (`api.stripe.com`). Answers `{ ready, url, app, line }`: `ready` when the session may use it now, else `line` is the one line to send your person (`Tap to add Gmail: <url>`). Nothing waits: ask again after they did. |
| `sandbox({ home? })` | See [A token you already hold](#a-token-you-already-hold). |
| `end()` | Ends the session. Its token stops working at once for new requests. A connection already open stops on its next request. Everything else the session has open is closed: a response still streaming, a WebSocket, a tunnel, a database connection. Closing starts within 10 seconds, or within 70 seconds if the gateway could not be told. A response still streaming arrives broken, not whole. One that ends within a second of starting may still arrive whole. `fetch` throws `TypeError: terminated`. A database statement in flight is cancelled. Safe to call twice: a session the API says is over (`session_over`) counts as done. Any other 401 throws the server's error with one sentence added: the server does not know this token, so the SDK cannot tell that the session ended (a wrong `ONECLI_URL` answers that way while the session lives on). |

The SDK's own calls to the OneCLI API never go through the gateway. Where the proxy variables name the gateway (a session's token in the proxy URL, as in a shell that `onecli connect` set up), the SDK calls the API directly, so a paused or ended session reads `session_paused` or `session_over` and not a proxy error. Any other proxy, such as a company's, is used as before.

Inside `onecli run` the agent holds no token, so the SDK's session part cannot be used there: use the onecli commands. Under --enforce nothing but the gateway is reachable, so the SDK cannot call the OneCLI API at all.

## What the gateway says

Calls from a sandbox reach their API through the gateway, so the gateway's own refusals arrive on ordinary responses. `parseGatewayError(body)` reads them:

```typescript
import { parseGatewayError, SERVICE_ID_HEADER } from "@onecli-sh/sdk";

const res = await fetch("https://api.github.com/user");
if (!res.ok) {
  const refused = parseGatewayError(await res.json().catch(() => null));
  if (refused?.error === "not_in_session") {
    // The vault has a service for this host, and the session was not given it.
    // Tell your person: they can add it on the session's page, refused.url.
  } else if (refused?.error === "no_service") {
    // The vault has nothing for this host. Tell your person: they can add it at
    // refused.url.
  } else if (refused?.error === "multiple_services") {
    // Send it again with { [SERVICE_ID_HEADER]: refused.services[0].id }
  }
}
```

Where a provider's clients read errors in a format of their own (Google, Stripe, Slack and others), the gateway answers in that format, with its own error under `onecli`. `parseGatewayError` returns that one, so you read every gateway error the same way. Slack's comes with status 200 and `"ok": false`, as every error of Slack's does, so for Slack read the body whatever the status.

| Code | Means |
| --- | --- |
| `not_in_session` | The vault has a service for this host, and the session does not include it. Carries `service_id` and `url`, where a person can add it to the session. |
| `permission_not_set` | The session includes a service for this host, but the vault has set no permission for it, so the call went out without its credential. Carries `service_id` and `url`, where a person sets it. |
| `permission_never` | The session includes a service for this host, but the vault is set to never give it to agents, so the call went out without its credential. Carries `service_id` and `url`. Only a person can change that. When a tool of the service is set above never, that tool still works (a tool at ask waits for your person), and every other call to the service is refused with 403 `blocked_by_policy`. |
| `no_service` | The vault has nothing for this host. Carries `url`, where a person can add it: the app's page for a known app (`provider`), the new key form for any other host. |
| `multiple_services` | More than one service of the session serves the call. Send it again with the `x-onecli-service-id` header (`SERVICE_ID_HEADER`). |
| `service_not_found`, `service_host_mismatch`, `service_needs_reconnect` | The named service is not the session's for this host (pick from `services`, and when that list is empty send the call without the header), the call went to another host than the service is bound to, or the app must be signed in again. |
| `unauthenticated` | No token, or one that does not work: also a new connection of a session that is paused, ended or expired. |
| `session_over` | 401 on a connection that was open when the session ended or ran out. Nothing was sent, and the gateway closes the connection. Start a new session. |
| `session_paused` | 401 for a call that waited for approval, or on a connection that was open when the session was paused. Nothing was sent. Do not start a new session: the same token works again when what started it, a person or an identity, can use the vault again. |
| `approval_pending` | 403: the call needs a person's approval. Nothing was sent yet, and nothing is broken. OneCLI kept the call, or says in `message` that it could not. Give your person `url`. They approve the call, or the whole command it came from. Then collect the answer: send the very same call again once they have approved, as an agent does by running the same command again, or read the call's outcome by its id (`GET /v2/agent-sessions/me/approvals/{id}`, which `onecli approvals wait <approval_id>` calls). Do one or the other. An outcome with the state `command_approved` means a person approved the whole command: nothing was sent, and the agent runs the command again. When the `message` says OneCLI could not keep the call, a person can only approve the whole command or deny, and there is no answer to collect: the agent runs the command again. Sent before a person answers, the same call answers `approval_pending` again at once, with the same `approval_id`, so do not send it in a loop to wait. While an approved call is being sent, the same call waits up to 3 seconds for the outcome. A person can approve until `expires_at`. |
| `too_many_pending_approvals` | 429: the session has 50 calls waiting for approval, or its vault has 200 across its sessions. This one was not kept and nothing was sent. A person answers the waiting ones at `url`. |
| `approval_result_unknown` | 403: a kept call was approved and sent, and no answer came back. It may have run: check before you send it again. Carries `approval_id`. |
| `approval_answer_too_large` | 403: a kept call was approved and sent, and the answer's body was not kept: it was larger than 1 MiB, or your organization's kept calls were at their size limit. `status` is the service's own status. Carries `approval_id`. The call ran. To read the whole answer, run the read's command again with `onecli exec` and ask your person to approve the whole command. Or send the read with the request header `X-OneCLI-Keep: false`: that call is not kept, it waits on its connection, and its answer comes back whole. |
| `approval_cancelled` | 403: the agent cancelled the kept call, or sent a call that replaced it (`X-OneCLI-Replaces`), just as this connection was being answered. Nothing was sent. Carries `approval_id`. It is rare: at any other time a cancelled call sent again is a new call, and answers `approval_pending` with a new id. |
| `approval_no_longer_valid` | 403: a person allowed the call, but while it waited the session lost the service, or the vault's permissions changed to refuse it. Nothing was sent. Do not send it again on your own: run `onecli check` to see what the call would do now, and tell your person. Carries `approval_id`. |
| `credits_exhausted` | 429: the organization has used its credits for this period. Nothing was sent. `refills_on` is the day they refill. Tell your person: they can upgrade at `upgrade_url`. |
| `app_unavailable` | 403: the organization does not allow this app. Only an admin can change that. |
| `resource_access_denied` | 403: the call is outside what the session may reach on this service. `allowed` lists what it may reach, when the gateway says. |

A call that needs approval used to wait on its open connection until a person answered. Now it answers `approval_pending` at once, OneCLI sends the call itself when a person approves, and the agent collects the answer afterwards. This holds for a program that answers approvals for its agents too: when `approvals.decide` approves a kept call, OneCLI sends it. Its answer does not come back on the connection the agent made, which was answered already: the agent collects it. A few calls cannot be kept, which means OneCLI cannot store them to send later: a body over 1 MiB, a call whose answer carries a secret, git, a call to a model provider and Postgres. What such a call does depends on how it was sent. Made by a command the agent ran with `onecli exec`, it answers `approval_pending` at once too, and its `message` says OneCLI could not keep it. Nothing of it is stored, so OneCLI never sends it: a person approves the whole command or denies, and the agent runs the command again. Its outcome ends as `command_approved`, `denied`, `expired` or `cancelled`, with no answer to collect. For example, a command that uploads a 5 MB file stops at the upload, a person approves the command, and the same command run again uploads the file. A git clone stops at its first request, and one approval of its command covers the whole clone. In `approvals.list`, such a row has `commandOnly` set to `true`. On it the decision `approve` is refused with `409` `CONFLICT`, and nothing is decided: answer with `approve_command` or `deny`. `always_allow` is not offered on such a row: it answers `422` `UNPROCESSABLE`, and no permission is changed. `commandOnly` is always `false` on a row with no `command`. A call that cannot be kept and has no command to approve still waits on its connection, for up to 180 seconds: one not run with `onecli exec`, one whose command line is over 512 bytes, one that goes out with no credential of the session, one whose answer carries a secret (GitHub's secret scanning alerts), and every Postgres statement. A person answers such a call while it waits, so tell them first and send it when they are ready. When nobody answers in time it answers `manual_approval_denied` with `reason: "expired"` and a `url`, the page where they answer: it was not refused, nothing was sent, and the call is sent again when the person is ready. A call that carries the request header `X-OneCLI-Keep: false` waits on its connection too: it is not kept, and its answer comes back whole, however large. The header is never sent to the service. The header applies to a new call only. While the same call of the session is still kept, it is answered as that kept call, with or without the header: collect its outcome or cancel it first. What the same call gets once it has its outcome depends on the call. A read (GET or HEAD) that its service answered with a status under 400, and whose answer's body was kept, is read again: the same call sent again gets that same answer every time, for the 15 minutes the outcome is kept, and is not sent to the service again. Its outcome has `readAgain: true`. To have the read sent anew, drop the kept answer first: `onecli approvals cancel <approval_id>`, or the request header `X-OneCLI-Replaces: <approval_id>` on the new call. It is then a new call and a new approval. Every other outcome is told to the same call once: any other method, a status of 400 or more, a refusal of OneCLI's own, an answer whose body was not kept, a denial, an expiry and an unknown result. After that, the same call sent again is a new call with a new `approval_id`. A person can also approve the whole command a call came from, when the agent ran it with `onecli exec`. That sends nothing. The waiting call's outcome reads `command_approved`, with no answer, and the agent runs the command again: one approval of a command covers one run of it, for that service, for 15 minutes at most. Approved on a request that only reads, it covers reads only. Another run, or another command, asks again. A program that answers approvals does this with the decision `approve_command`, on a row that has a `command`. In the activity list, a row's `approval` is `cancelled` when the agent cancelled the call, replaced it, or closed the connection of a call that waited on it: nothing was sent. A WebSocket that needs approval is refused: it never waits.

When an agent session ends, runs out or is paused, the gateway closes everything it has open: a response still streaming, a WebSocket, a tunnel, a database connection. For a session that is ended or paused, closing starts within 10 seconds, or within 70 seconds if the gateway could not be told. A session that runs out is closed at its end date, or up to a second later for a response that had just started. A WebSocket is closed with code 1008, with `session_over` or `session_paused` as the reason. A response still streaming arrives broken, not whole. One that ends within a second of starting may still arrive whole. `fetch` throws `TypeError: terminated`. A database statement in flight is cancelled.

The answer header `x-onecli-services` (`SERVICES_HEADER`) lists the services that could serve a call. Every link for a person is `url`, except `credits_exhausted`, which keeps `upgrade_url`. The other codes (`blocked_by_policy`, `rate_limited`, `manual_approval_denied`, ...) are typed too: see `GatewayError`.

## Owner calls

| Call | Route |
| --- | --- |
| `vaults.list({ q?, limit?, cursor? })`, `vaults.iterate()` | `GET /v2/vaults` |
| `vaults.get(id)`, `vaults.create({ name })`, `vaults.rename(id, { name })`, `vaults.delete(id)` | `/v2/vaults/:id` |
| `vaults.getByName(name)` (the one vault with exactly this name) | `GET /v2/vaults?q=` |
| `vaults.sources(id, { limit?, cursor? })`, `vaults.iterateSources(id)` (connected secret managers, with `capabilities` and `usedBy`) | `GET /v2/vaults/:id/sources` |
| `vaults.connectSource(id, { provider: "onepassword", serviceAccountToken } or { provider: "bitwarden", pairingCode })` (connects or replaces, needs manage) | `POST /v2/vaults/:id/sources` |
| `sources.get(id)` (with `live: { connected, problem }`), `sources.disconnect(id)` | `/v2/sources/:id` |
| `sources.entries(id, { parent?, search?, limit?, cursor? })`, `sources.iterateEntries(id, { parent?, search? })` (names and refs, never a value) | `GET /v2/sources/:id/entries` |
| `sources.check(id, ref)` (`{ found: true }` or throws, never the value) | `POST /v2/sources/:id/checks` |
| `services.list(vaultId, { deleted?, source? })`, `services.iterate(vaultId)` | `GET /v2/vaults/:id/services` |
| `services.create(vaultId, input)` (an API key or an LLM key, with `value` or `source`) | `POST /v2/vaults/:id/services` |
| `services.get(id)`, `services.update(id, change, { ifMatch? })`, `services.delete(id, { destroy? })`, `services.restore(id)` | `/v2/services/:id` |
| `services.setValue(id, value or { value } or { source }, { ifMatch })` | `PUT /v2/services/:id/value` |
| `services.versions(id)`, `services.restoreVersion(id, version)` | `/v2/services/:id/versions` |
| `services.getPermissions(id)`, `services.setPermissions(id, { service, tools? })` | `/v2/services/:id/permissions` |
| `agentSessions.list({ vault?, q?, service?, status?, identity? })`, `agentSessions.iterate()` (`q`: the name contains it, `service`: only sessions that were given this service, `status`: `live` for the sessions that are not over, live or paused, or `ended`, `identity`: only the sessions this identity started) | `GET /v2/agent-sessions` |
| `agentSessions.create({ vaultId or vaultName, services, name?, runtime?, provider?, kind?, ttlSeconds? or expiresAt? or noExpiry?, home? })` | `POST /v2/agent-sessions` |
| `agentSessions.get(id)`, `agentSessions.rename(id, { name })`, `agentSessions.extend(id, { ttlSeconds or expiresAt or noExpiry })`, `agentSessions.end(id)` | `/v2/agent-sessions/:id` |
| `agentSessions.addService(id, serviceId)`, `agentSessions.removeService(id, serviceId)` (a service's id) | `PUT`, `DELETE /v2/agent-sessions/:id/services/:serviceId` |
| `approvals.list({ vault? })`, `approvals.decide(id, { vault, decision })` (a key needs `approve`) | `/v2/approvals` |
| `machines.list(vaultId, { limit?, cursor? })`, `machines.iterate(vaultId)` | `GET /v2/vaults/:id/machines` |
| `machines.create(vaultId, { name, description? })` | `POST /v2/vaults/:id/machines` |
| `machines.get(id)`, `machines.update(id, { name?, description?, paused? })`, `machines.delete(id)` | `/v2/machines/:id` |
| `authKeys.list(machineId, { limit?, cursor? })`, `authKeys.iterate(machineId)` (never the key itself) | `GET /v2/machines/:id/auth-keys` |
| `authKeys.create(machineId, { name })` (the key is shown once) | `POST /v2/machines/:id/auth-keys` |
| `authKeys.revoke(machineId, keyId, { endSessions? })` | `DELETE /v2/machines/:id/auth-keys/:keyId` |
| `keys.list()`, `keys.iterate()`, `keys.get(id)`, `keys.revoke(id, { revokeAuthKeys? })` (a key cannot make a key) | `/v2/keys` |
| `orgRules.list()`, `.get(id)`, `.create(input)`, `.update(id, change)`, `.delete(id)` | `/v2/org/rules` |
| `orgMcpApps.list()`, `.set(id, { allowed })` (the chat apps that may connect over MCP. Only an admin's key changes one, and `allowed: false` ends the agent sessions the app started) | `/v2/org/mcp-apps` |
| `activity.list({ vault?, session?, result?, from?, to? })`, `activity.iterate()` | `GET /v2/activity` |
| `activity.usage({ days?, vault?, session? })` (`days`: 4, 14 or 30) | `GET /v2/usage` |
| `health()` | `GET /v2/health` |

What a key may do:

| Permission | Reaches |
| --- | --- |
| `manage` | Everything on the vaults its person can use, short of answering held calls. A session it starts never ends after the key does. |
| `approve` | Held calls (`approvals`). No other permission includes it. |

A key has `manage`, `approve` or both. For code that only starts sessions there is no key permission: use a [machine's auth key](#start-a-session-with-an-auth-key).

### Machines and auth keys

```typescript
const machine = await onecli.machines.create(vault.id, { name: "nightly-ci" });

const authKey = await onecli.authKeys.create(machine.id, { name: "runner" });
await saveToYourSecretStore("ONECLI_AUTH_KEY", authKey.key); // shown once, here: it cannot be read again
```

- `authKey.key` is the key itself. `console.log(authKey)` and `JSON.stringify(authKey)` show `[redacted]` for it. `authKey.expiresAt` is `null`: an auth key has no end date, and stops by itself after 90 days unused.
- **Replace a key with no gap.** A machine may hold several live auth keys: make the new one, switch your code to it, then `authKeys.revoke(machine.id, oldKeyId)`.
- `authKeys.revoke` leaves the sessions the key started running. `{ endSessions: true }` ends them too.
- `machines.update(id, { paused: true })` refuses the machine's auth keys and pauses its sessions at once. `{ paused: false }` brings back the same keys and the sessions that are not over. `machines.delete(id)` revokes its keys and ends its sessions for good.
- `canChange` on each machine says whether you may change it. A device is not a machine: its id answers 404 on these calls. A person signs a device out with `onecli devices sign-out` or in the dashboard.
- `keys.revoke(id)` leaves the auth keys that key made working. `{ revokeAuthKeys: true }` revokes them too. `authKeyCount` on a key says how many are live.
- `authKeys.create` is never sent twice by the SDK after it may have run, and you should not wrap it in a retry of your own: see [Retries](#retries-timeouts-and-request-ids).

## Retries, timeouts and request ids

A call that failed is tried again only when that cannot do its work twice.

| Call | Tried again on |
| --- | --- |
| Reads, `PUT` and `DELETE` | no answer (network, timeout), 429, 502, 503, 504 |
| Creates that take an `Idempotency-Key`: `vaults.create`, `services.create`, `services.restore`, `services.restoreVersion`, `machines.create`, `orgRules.create` | The same. The SDK sends the key itself, one key for every try of a call. |
| Every other call: `agentSessions.create`, `authKeys.create`, `OneCLI.signup`, `signups.replaceKey`, the session's `check` and `requestService`, a rename or another `PATCH` | 429 only, where the limiter answered before the call ran. These send no `Idempotency-Key`: the server refuses one. After a lost answer the call may have run, and a second run could start a second session or make a second auth key. |

**Do not write a retry of your own around `agentSessions.create`.** It shows a token once, so the server cannot give the first answer again. When it fails with no answer (a timeout, a dropped connection), a session may have started whose token nobody holds. List the live sessions (`agentSessions.list({ vault, q: name, status: "live" })`), end the stray one with `agentSessions.end(id)`, and only then start again. Give each session a `name` you can find it by. Its `lastUsedAt` is `null`: nobody has used its token.

**The same holds for `authKeys.create`.** It shows a key once. When it fails with no answer, a key may have been made that nobody holds: list the machine's auth keys (`authKeys.list(machineId)`), revoke the one with your name with `authKeys.revoke(machineId, keyId)`, and only then make another. Two live auth keys of one machine cannot have the same name (409, `name_taken`). The same error comes when the server's answer cannot be read: the key may have been made.

A session's name is a label for a person to read. Another session on the vault may have the same name, so starting again while the stray one lives is not refused: end the stray one first. A session is found by its id.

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
- Every method of every part takes `{ signal, timeout, maxRetries }` as its last argument (the two waits take `signal` only). Aborting the signal stops the call at once, during a wait too.
- `idempotencyKey` on a create makes two calls count as one: `vaults.create({ name }, { idempotencyKey })` with the same key gives the first answer again for 24 hours. A key is 1 to 255 letters, digits or signs, with no space.
- `onResponse` is called after every try with `{ method, path, status, requestId, attempt, durationMs }`, never a header or a body. `status` is `null` for a try that got no answer, so a retry is never silent. Use it to log request ids. Errors carry `requestId` too.
- A `DELETE` that is tried again after a lost answer and then answers 404 counts as done: the first try did the work, and what you deleted or revoked is gone. A 404 on the first try is still an error. Another write that is tried again after a lost answer can fail when its first try did the work: a write with `ifMatch` with a version conflict. Ending a session twice is fine: `end()` counts a session that is already over as done.

## Environment variables

| Variable | Used by |
| --- | --- |
| `ONECLI_API_KEY` | owner part, when `key` is not given |
| `ONECLI_AUTH_KEY` | identity part, when `authKey` is not given |
| `ONECLI_AGENT_TOKEN` | the session's own part, when `token` is not given |
| `ONECLI_URL` | every part (default `https://api.onecli.sh`) |
| `ONECLI_API_HOST` | the identity part, the session's own part and `OneCLI.signup`, when `url` and `ONECLI_URL` are not given |

Each part reads only its own key variable: the owner part never reads `ONECLI_AUTH_KEY`, and the identity part never reads `ONECLI_API_KEY`.

The `onecli` CLI reads `ONECLI_API_HOST` and never `ONECLI_URL`. The owner part reads `ONECLI_URL` and never `ONECLI_API_HOST`. So a shell that sets only one of them can send the SDK and the CLI to different servers. For a server of your own, set both to the same address.

`session.env` gives a sandbox `ONECLI_AGENT_TOKEN`, `ONECLI_AGENT_SESSION_ID`, `ONECLI_VAULT_ID`, `ONECLI_API_HOST` and `ONECLI_HOME`, with the proxy and certificate variables.

## Errors

Every error the package throws is a `OneCLIError`, so one `instanceof` check catches them all. A call the server answered with a failure throws `OneCLIApiError`, with `statusCode`, `code` (for example `not_found`), `reason`, `details`, `requestId` and `retryAfter`. A 2xx answer that cannot be read throws its parent `OneCLIRequestError`, with `url` and `statusCode`. A network failure, a wrong or missing key and a refused argument throw a plain `OneCLIError` before or without an answer. Messages never contain a key, an auth key, a session's token or a proxy address with a token in it. A call that starts or makes something that is shown once (`agentSessions.create`, `authKeys.create`, `OneCLI.signup`, `signups.replaceKey`) is sent once. When no answer comes its error also says the call may have run, and how to find and end or revoke what it made.

Every call sends `OneCLI-Client: node-sdk/<version>`: the header's name is exported as `CLIENT_HEADER` and the version as `SDK_VERSION`. `TOKEN_PREFIXES` holds how each kind of token starts (`oc_key_`, `oc_auth_`, `oc_agent_`, ...), for telling a managing key, an auth key and a session's token apart in your own code.

`onecli.skill()` reads the OneCLI skill for agents as markdown: what OneCLI is, how to call an API through the gateway, and what to do when a call is held. It needs no key.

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
ONECLI_LIVE_URL=... ONECLI_LIVE_KEY=... pnpm run test:live  # Live test, ends and deletes what it makes. The key has manage.
# ONECLI_LIVE_KEY_OTHER=...    a key of another organization, to prove it sees nothing (skipped without it)
# ONECLI_LIVE_AUTH_KEY=...     an auth key of a vault's machine, for the identity part (skipped without it)
```

`openapi/v2.json` is the server's API description. The public types are aliases of the generated schemas, so a change there shows up as a type error.

What CI checks, and what it cannot:

- CI generates `src/v2/openapi.ts` again from `openapi/v2.json` and fails when that changes the file. After a change to the spec, run `pnpm run gen:types` and commit both files.
- CI runs `pnpm run check:proxy` on the built package: `status()` and `end()` in a process with a connect shell's proxy variables, a stand-in proxy that answers 407 and a stand-in API. The calls must reach the API directly when the proxy is the gateway, and go through any other proxy.
- CI cannot check that `openapi/v2.json` is the server's newest: the server's repository is not there. Run `CHECK=1 pnpm run sync:spec <cloud dir> <ref>` yourself when the API changes.
- CI skips `test/gateway/codes.test.ts`, which compares the gateway's error codes in `GatewayError` with the gateway's own source. Run it yourself when the gateway changes: `ONECLI_GATEWAY_SRC=<onecli>/apps/gateway/crates/proxy/src pnpm run test`.

## License

MIT. See [LICENSE](LICENSE).
