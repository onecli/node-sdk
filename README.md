<h1 align="center">
  <code>@onecli-sh/sdk</code>
</h1>

<p align="center">
  Official Node.js SDK for <a href="https://onecli.sh">OneCLI</a>. Keep keys and app connections in vaults, start agent sessions for the services you choose, and let agents call APIs through the OneCLI gateway without ever seeing a secret.
</p>

<p align="center">
  <a href="https://onecli.sh/docs/sdks/node">Documentation</a> &nbsp;|&nbsp;
  <a href="https://onecli.sh">Website</a> &nbsp;|&nbsp;
  <a href="https://onecli.sh/pricing">Pricing</a> &nbsp;|&nbsp;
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

A vault holds **services**: keys and app connections. An **agent session** is a token for chosen services of one vault, with an end date. An **identity** is what starts agent sessions with an **auth key**, and can do nothing else. The SDK has an **owner part**, an **identity part** and a **session's own part**. The key you hold picks the part.

| Part | Made with | Key | Can |
| --- | --- | --- | --- |
| Owner | `new OneCLI({ key })` | a managing key (`oc_key_...`) | manage vaults and services, identities and their auth keys, start and end agent sessions, answer requests |
| Identity | `OneCLI.identity()` | an identity's auth key (`oc_auth_...`) | start agent sessions on the vaults it reaches, change and end the ones it started, read those vaults and their services. Nothing else |
| The session's own | `OneCLI.agentSession()` | the session's token (`oc_agent_...`) | see the services it was given, check a call, ask a person for one more service or more time, set up a sandbox, end itself |

A key of the wrong kind throws at once, before any network call, and the message names the right part. The server checks every call anyway: a session's token and an auth key never reach a managing call, and a session can never give itself a service or more time.

No key at all? [`OneCLI.requestSession()`](#an-agent-that-asks-for-a-session-with-no-key) asks a person to start a session for your agent, and they pick its vault and services.

## Start a session with an auth key

Code that only starts agent sessions, such as a CI job or a server that runs agents in sandboxes, should hold an auth key and not a managing key. An auth key cannot read a value, change a vault, make a key or answer a request, so a leaked one costs far less.

A person who manages a vault makes an identity for it and an auth key in the dashboard, or with the [owner part](#identities-and-auth-keys). Keep the auth key in `ONECLI_AUTH_KEY`, beside your own code.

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

- **Which vault.** A vault's identity has one vault, so `vaultId` and `vaultName` can be left out. A computer (the identity `onecli login` makes for a person's computer) reaches every vault its person can use, so it names one. A vault the identity does not reach answers 404. An empty `vaultId` or `vaultName` is refused: leave both out to mean the identity's own vault.
- **Its own sessions only.** `identity.agentSessions.list()` shows the sessions this identity started, and another one's session answers 404.
- **No tie to the key.** An auth key always ends (90 days unless set, 365 at most). Its end or its revoke does not end the sessions it started: they belong to the identity.
- **Paused or deleted.** A person can pause an identity: its auth keys answer 403 (`error.details[0].issue` is `identity_paused`) and its sessions are paused, until it is turned on again. Deleting it revokes its auth keys and ends its sessions. An auth key that ran out, was revoked or belongs to a deleted identity answers 401. A call an identity may not make answers 403 with `identity_not_allowed`.

| Call | Route |
| --- | --- |
| `me()` (the identity, its organization, and the auth key that called with its end date) | `GET /v2/identity` |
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
- `sourceIds`: the vault's paired password managers the session may read from, by id (`onecli.vaults.sources(vault.id)`). `"all"` never takes one. Only a source whose `sessionsCanList` is true can be listed. One that is false is used through the keys that point at it, by every session that has the key, and listing it answers 422 with `source_not_listable` in `error.details[0].issue`.

Leaving `services` out is a type error. Sent anyway from plain JavaScript, the server refuses the call with 422 and starts nothing. The SDK never reads a missing list as `"all"`.

Each of a session's services says whether it is `shared`: `true` for a service of the organization that is shared with the vault. Such a service is not the vault's own, so `services.list(vaultId)` does not list it. A session's services can change while it runs: `agentSessions.addService(id, serviceId)` and `agentSessions.removeService(id, serviceId)`, or a person [allows a request](#access-requests) the session made.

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

A session is `live`, `paused`, `expired` (its end date passed) or `ended` (someone ended it, its key was revoked, or its identity was deleted). A `paused` one is not over, but its token does not work now, because what started it can no longer use the vault: a person who was taken off it, or an identity that is paused. `startedBy` says which (`startedBy.identity.paused`). It works again by itself when the starter can use the vault again, and until then it can still be renamed, changed and ended. One that is paused or over fails the same way everywhere, from the next call on:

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

## An agent that asks for a session, with no key

Your code holds no managing key and no token here. It asks for a session, and a person approves it in the dashboard and picks the vault, the services and the end. It is what `onecli connect` does.

```typescript
import { OneCLI } from "@onecli-sh/sdk";

const request = await OneCLI.requestSession({ name: "research-bot", runtime: "linux", kind: "claude" });
console.log(`Open ${request.verificationUrl}`);
console.log(`The page shows a code. It must be ${request.userCode}: if it shows another, they should not go on.`);

const session = await request.wait(); // polls until your person decides
await saveToken(session.token); // shown once: keep it now, somewhere safe

const sandbox = await Sandbox.create({ env: session.env, allowedHosts: session.allowHosts });
await sandbox.exec(session.setupCommand);
```

- Your person opens `verificationUrl`, signs in, checks that the page shows `userCode` (or types it, if they opened the page without the link), picks a vault and its services, and approves. What the session may use is their choice.
- A request lasts 15 minutes (`expiresAt`). `wait()` polls every `interval` seconds, as the server asks, slows down when the server says so, and stops by itself after the request ends.
- `wait()` throws `OneCLIApiError` with `code` `access_denied` when your person says no, and `expired_token` when the request is over: start a new one. When the server no longer has the request (a computer that slept past its end), it throws a `OneCLIError` that says so, with the server's answer as `cause`. After any other error, call `wait()` again. `wait({ signal })` stops it.
- The answer is an `AgentSession`, as [above](#what-the-session-gives-you). `session.end()` ends it with its own token.
- `requestSession` is sent once, and again only when the server was too busy to start it (429): a second try could start a second request. The server limits how many requests one address can start, and its 429 says when to try again.
- Neither `console.log` nor `JSON.stringify` shows the poll token of a request or the token of the session.
- Two `wait()` calls at once make one poll and share its answer or its error, and the first call's `signal` stops both. The Python SDK's second call tries again itself after a failure.
- Next time, start from the saved token, as below.

## A token you already hold

For a session's token you have already, from a request, `agentSessions.create` or the dashboard:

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

const asked = await me.request({ service: "github", reason: "to open the pull request" }); // onecli request
console.log(`Please open ${asked.url}`); // a link for the agent's person
const answer = await me.waitForRequest(asked.id); // until a person answers, 15 minutes at most
if (answer.status === "allowed") {
  // The next call through the gateway uses the service.
}

const settings = await me.sandbox(); // env, setupCommand and allowHosts, for a sandbox you start
await me.end(); // onecli disconnect
```

| Call | What it does |
| --- | --- |
| `status()` | The session: its name, its vault, when it ends, where its gateway is. |
| `services({ limit?, cursor? })`, `iterateServices()` | The services the session was given, with what each allows. Never a value. |
| `check(method, url)` | What the gateway would decide for one call, with nothing sent. `no_service` with `code: "not_in_session"` means the vault has a service for the host that the session was not given: `service.id` names it, and `request({ service: service.id })` asks for it. With `code: "permission_not_set"` or `"permission_never"` the session has the service and the vault withholds its credential: the call would go out with none, there is nothing to ask for, and only a person can change the permission. |
| `request({ service, reason? })` | Asks a person for one more service: the id of a service of the vault, an app's id like `github`, or a host like `api.example.com`. |
| `request({ moreSeconds, reason? })` | Asks a person for more time, 60 seconds to 90 days. A session with no end date cannot ask (422). |
| `getRequest(id)` | One of the session's own requests, as it stands now. |
| `waitForRequest(id, { timeoutSeconds?, signal? })` | Reads the request every 3 seconds until a person answers. It answers the request as `allowed`, `denied` or `expired`, and never throws for an answer you did not hope for: read `status`. After `timeoutSeconds` (default 900) it answers the request still `pending`. |
| `sandbox({ home? })` | See [A token you already hold](#a-token-you-already-hold). |
| `end()` | Ends the session. Its token stops working at once for new requests. A connection already open stops on its next request. Everything else the session has open is closed: a response still streaming, a WebSocket, a tunnel, a database connection. Closing starts within 10 seconds, or within 70 seconds if the gateway could not be told. A response still streaming arrives broken, not whole. One that ends within a second of starting may still arrive whole. `fetch` throws `TypeError: terminated`. A database statement in flight is cancelled. Safe to call twice: a session the API says is over (`session_over`) counts as done. Any other 401 throws the server's error with one sentence added: the server does not know this token, so the SDK cannot tell that the session ended (a wrong `ONECLI_URL` answers that way while the session lives on). |

A request waits 24 hours for an answer, then reads `expired`. Asking again for the same thing while it is pending answers the first request. Only a person answers, or a key with `approve` that a person made for that: nothing here lets an agent allow its own request.

The SDK's own calls to the OneCLI API never go through the gateway. Where the proxy variables name the gateway (a session's token in the proxy URL, as in a shell that `onecli connect` set up), the SDK calls the API directly, so a paused or ended session reads `session_paused` or `session_over` and not a proxy error. Any other proxy, such as a company's, is used as before.

Inside `onecli run` the agent holds no token, so the SDK's session part cannot be used there: use the onecli commands. Under --enforce nothing but the gateway is reachable, so the SDK cannot call the OneCLI API at all.

## Access requests

What live sessions asked for, on the owner part. **Every call here asks a key for `approve`**, the list and the read too. A key with `manage` alone gets 403, and so does an identity's auth key: what a computer holds for an agent can neither see nor answer what waits on a person.

```typescript
const approver = new OneCLI({ key: process.env.ONECLI_APPROVE_KEY });

for await (const request of approver.accessRequests.iterate({ vault: vault.id, status: "pending" })) {
  console.log(request.id, request.sessionName, request.kind, request.service?.name ?? request.wanted ?? request.moreSeconds);
}
await approver.accessRequests.allow(requestId); // adds the service to the session, or moves its end
await approver.accessRequests.deny(otherRequestId);
```

- `reason` and `wanted` are words an agent wrote. Show them as plain text, never as a link or as markup.
- A request for something the vault lacks has `service: null` and `wanted` (an app's id or a host). Add the service to the vault, then `allow(id, { serviceId })`.
- Allowing more time moves the session's end forward by `moreSeconds`, never past 90 days from now.
- A request that was answered or has expired is refused (409), and so is one whose session is over.

## What the gateway says

Calls from a sandbox reach their API through the gateway, so the gateway's own refusals arrive on ordinary responses. `parseGatewayError(body)` reads them:

```typescript
import { parseGatewayError, SERVICE_ID_HEADER } from "@onecli-sh/sdk";

const res = await fetch("https://api.github.com/user");
if (!res.ok) {
  const refused = parseGatewayError(await res.json().catch(() => null));
  if (refused?.error === "not_in_session") {
    // The vault has a service for this host, and the session was not given it.
    await me.request({ service: refused.service_id });
  } else if (refused?.error === "no_service") {
    // The vault has nothing for this host. refused.request_command is the line to run: onecli request <app or host>
    await me.request({ service: refused.provider ?? refused.hostname });
  } else if (refused?.error === "multiple_services") {
    // Send it again with { [SERVICE_ID_HEADER]: refused.services[0].id }
  }
}
```

| Code | Means |
| --- | --- |
| `not_in_session` | The vault has a service for this host, and the session does not include it. Carries `service_id`, `request_command` and `manage_url`. |
| `permission_not_set` | The session includes a service for this host, but the vault has set no permission for it, so the call went out without its credential. Carries `service_id` and `manage_url`, where a person sets it. |
| `permission_never` | The session includes a service for this host, but the vault is set to never give it to agents, so the call went out without its credential. Carries `service_id` and `manage_url`. Only a person can change that. When a tool of the service is set above never, that tool still works (a tool at ask waits for your person), and every other call to the service is refused with 403 `blocked_by_policy`. |
| `no_service` | The vault has nothing for this host. Carries `request_command`, and `connect_url` (a known app) or `secret_url` (any other host). |
| `multiple_services` | More than one service of the session serves the call. Send it again with the `x-onecli-service-id` header (`SERVICE_ID_HEADER`). |
| `service_not_found`, `service_host_mismatch`, `service_needs_reconnect` | The named service is not the session's for this host (pick from `services`, and when that list is empty send the call without the header), the call went to another host than the service is bound to, or the app must be signed in again. |
| `unauthenticated` | No token, or one that does not work: also a new connection of a session that is paused, ended or expired. |
| `session_over` | 401 on a connection that was open when the session ended or ran out. Nothing was sent, and the gateway closes the connection. Start a new session. |
| `session_paused` | 401 for a call that waited for approval, or on a connection that was open when the session was paused. Nothing was sent. Do not start a new session: the same token works again when what started it, a person or an identity, can use the vault again. |
| `approval_no_longer_valid` | 403: a person allowed the call, but while it waited the session lost the service, or the vault's permissions changed to refuse it. Nothing was sent. Do not send it again on your own: run `onecli check` to see what the call would do now, and tell your person. Carries `approval_id`. |
| `credits_exhausted` | 429: the organization has used its credits for this period. Nothing was sent. `refills_on` is the day they refill. Tell your person: they can upgrade at `upgrade_url`. |
| `app_unavailable` | 403: the organization does not allow this app. Only an admin can change that. |
| `resource_access_denied` | 403: the call is outside what the session may reach on this service. `allowed` lists what it may reach, when the gateway says. |

When an agent session ends, runs out or is paused, the gateway closes everything it has open: a response still streaming, a WebSocket, a tunnel, a database connection. For a session that is ended or paused, closing starts within 10 seconds, or within 70 seconds if the gateway could not be told. A session that runs out is closed at its end date, or up to a second later for a response that had just started. A WebSocket is closed with code 1008, with `session_over` or `session_paused` as the reason. A response still streaming arrives broken, not whole. One that ends within a second of starting may still arrive whole. `fetch` throws `TypeError: terminated`. A database statement in flight is cancelled.

The answer header `x-onecli-services` (`SERVICES_HEADER`) lists the services that could serve a call. The other codes (`blocked_by_policy`, `rate_limited`, `manual_approval_denied`, ...) are typed too: see `GatewayError`.

## Owner calls

| Call | Route |
| --- | --- |
| `vaults.list({ q?, limit?, cursor? })`, `vaults.iterate()` | `GET /v2/vaults` |
| `vaults.get(id)`, `vaults.create({ name })`, `vaults.rename(id, { name })`, `vaults.delete(id)` | `/v2/vaults/:id` |
| `vaults.getByName(name)` (the one vault with exactly this name) | `GET /v2/vaults?q=` |
| `vaults.sources(id, { limit?, cursor? })`, `vaults.iterateSources(id)` (paired password managers) | `GET /v2/vaults/:id/sources` |
| `services.list(vaultId, { deleted? })`, `services.iterate(vaultId)` | `GET /v2/vaults/:id/services` |
| `services.create(vaultId, input)` (an API key or an LLM key) | `POST /v2/vaults/:id/services` |
| `services.get(id)`, `services.update(id, change, { ifMatch? })`, `services.delete(id, { destroy? })`, `services.restore(id)` | `/v2/services/:id` |
| `services.setValue(id, value, { ifMatch })` | `PUT /v2/services/:id/value` |
| `services.versions(id)`, `services.restoreVersion(id, version)` | `/v2/services/:id/versions` |
| `services.getPermissions(id)`, `services.setPermissions(id, { service, tools? })` | `/v2/services/:id/permissions` |
| `agentSessions.list({ vault?, q?, service?, status?, identity? })`, `agentSessions.iterate()` (`q`: the name contains it, `service`: only sessions that were given this service or source, `status`: `live` for the sessions that are not over, live or paused, or `ended`, `identity`: only the sessions this identity started) | `GET /v2/agent-sessions` |
| `agentSessions.create({ vaultId or vaultName, services, sourceIds?, name?, runtime?, provider?, kind?, ttlSeconds? or expiresAt? or noExpiry?, home? })` | `POST /v2/agent-sessions` |
| `agentSessions.get(id)`, `agentSessions.rename(id, { name })`, `agentSessions.extend(id, { ttlSeconds or expiresAt or noExpiry })`, `agentSessions.end(id)` | `/v2/agent-sessions/:id` |
| `agentSessions.addService(id, serviceId)`, `agentSessions.removeService(id, serviceId)` (a service's id or a source's) | `PUT`, `DELETE /v2/agent-sessions/:id/services/:serviceId` |
| `accessRequests.list({ vault?, session?, status? })` (every state unless `status` is given), `.iterate()`, `.get(id)`, `.allow(id, { serviceId? })`, `.deny(id)` (a key needs `approve`) | `/v2/access-requests` |
| `approvals.list({ vault? })`, `approvals.decide(id, { vault, decision })` (a key needs `approve`) | `/v2/approvals` |
| `identities.list(vaultId, { kind?, limit?, cursor? })`, `identities.iterate(vaultId, { kind? })` (`kind`: `vault` for the vault's own identities, the default, or `computer` for the computers of the people who can use the vault) | `GET /v2/vaults/:id/identities` |
| `identities.create(vaultId, { name, description? })` | `POST /v2/vaults/:id/identities` |
| `identities.get(id)`, `identities.update(id, { name?, description?, paused? })`, `identities.delete(id)` | `/v2/identities/:id` |
| `authKeys.list(identityId, { limit?, cursor? })`, `authKeys.iterate(identityId)` (never the key itself) | `GET /v2/identities/:id/auth-keys` |
| `authKeys.create(identityId, { name, expiresInDays? })` (the key is shown once) | `POST /v2/identities/:id/auth-keys` |
| `authKeys.revoke(identityId, keyId, { endSessions? })` | `DELETE /v2/identities/:id/auth-keys/:keyId` |
| `keys.list()`, `keys.iterate()`, `keys.get(id)`, `keys.revoke(id, { revokeAuthKeys? })` (a key cannot make a key) | `/v2/keys` |
| `orgRules.list()`, `.get(id)`, `.create(input)`, `.update(id, change)`, `.delete(id)` | `/v2/org/rules` |
| `activity.list({ vault?, session?, result?, from?, to? })`, `activity.iterate()` | `GET /v2/activity` |
| `activity.usage({ days?, vault?, session? })` (`days`: 4, 14 or 30) | `GET /v2/usage` |
| `health()` | `GET /v2/health` |

What a key may do:

| Permission | Reaches |
| --- | --- |
| `manage` | Everything on the vaults its person can use, short of answering requests. A session it starts never ends after the key does. |
| `approve` | Held calls (`approvals`) and access requests (`accessRequests`). No other permission includes it. |

A key has `manage`, `approve` or both. For code that only starts sessions there is no key permission: use an [identity's auth key](#start-a-session-with-an-auth-key).

### Identities and auth keys

```typescript
const identity = await onecli.identities.create(vault.id, { name: "nightly-ci" });

const authKey = await onecli.authKeys.create(identity.id, { name: "runner", expiresInDays: 30 });
await saveToYourSecretStore("ONECLI_AUTH_KEY", authKey.key); // shown once, here: it cannot be read again
```

- `authKey.key` is the key itself. `console.log(authKey)` and `JSON.stringify(authKey)` show `[redacted]` for it. `authKey.expiresAt` is when it ends, as the server set it.
- **Replace a key with no gap.** An identity may hold several live auth keys: make the new one, switch your code to it, then `authKeys.revoke(identity.id, oldKeyId)`.
- `authKeys.revoke` leaves the sessions the key started running. `{ endSessions: true }` ends them too.
- `identities.update(id, { paused: true })` refuses the identity's auth keys and pauses its sessions at once. `{ paused: false }` brings back the same keys and the sessions that are not over. `identities.delete(id)` revokes its keys and ends its sessions for good.
- A computer is made only by `onecli login`, and so is its auth key: `authKeys.create` on one answers 409. Its person and an organization admin can pause and delete it. Someone who manages a vault sees it in `identities.list(vaultId, { kind: "computer" })` and cannot change it: `canChange` on each identity says whether you may.
- `keys.revoke(id)` leaves the auth keys that key made working. `{ revokeAuthKeys: true }` revokes them too. `authKeyCount` on a key says how many are live.
- `authKeys.create` is never sent twice by the SDK after it may have run, and you should not wrap it in a retry of your own: see [Retries](#retries-timeouts-and-request-ids).

## Retries, timeouts and request ids

A call that failed is tried again only when that cannot do its work twice.

| Call | Tried again on |
| --- | --- |
| Reads, `PUT` and `DELETE` | no answer (network, timeout), 429, 502, 503, 504 |
| Creates that take an `Idempotency-Key`: `vaults.create`, `services.create`, `services.restore`, `services.restoreVersion`, `identities.create`, `orgRules.create` | The same. The SDK sends the key itself, one key for every try of a call. |
| Every other call: `agentSessions.create`, `authKeys.create`, `requestSession` and its poll, the session's `request` and `check`, a rename or another `PATCH` | 429 only, where the limiter answered before the call ran. These send no `Idempotency-Key`: the server refuses one. After a lost answer the call may have run, and a second run could start a second session or make a second auth key. |

**Do not write a retry of your own around `agentSessions.create`.** It shows a token once, so the server cannot give the first answer again. When it fails with no answer (a timeout, a dropped connection), a session may have started whose token nobody holds. List the live sessions (`agentSessions.list({ vault, q: name, status: "live" })`), end the stray one by its name with `agentSessions.end(id)`, and only then start again. Give each session a `name` you can find it by.

**The same holds for `authKeys.create`.** It shows a key once. When it fails with no answer, a key may have been made that nobody holds: list the identity's auth keys (`authKeys.list(identityId)`), revoke the one with your name with `authKeys.revoke(identityId, keyId)`, and only then make another. Two live auth keys of one identity cannot have the same name (409, `name_taken`). The same error comes when the server's answer cannot be read: the key may have been made.

Two live sessions on one vault cannot have the same name. A name that a live session on the vault has answers 409, and `error.details[0].issue` is `"name_taken"`, so starting again while the stray one lives fails that way. The name of a session that ended or ran out is free at once.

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
| `ONECLI_API_HOST` | the identity part, the session's own part and `OneCLI.requestSession`, when `url` and `ONECLI_URL` are not given |

Each part reads only its own key variable: the owner part never reads `ONECLI_AUTH_KEY`, and the identity part never reads `ONECLI_API_KEY`.

The `onecli` CLI reads `ONECLI_API_HOST` and never `ONECLI_URL`. The owner part reads `ONECLI_URL` and never `ONECLI_API_HOST`. So a shell that sets only one of them can send the SDK and the CLI to different servers. For a server of your own, set both to the same address.

`session.env` gives a sandbox `ONECLI_AGENT_TOKEN`, `ONECLI_AGENT_SESSION_ID`, `ONECLI_VAULT_ID`, `ONECLI_API_HOST` and `ONECLI_HOME`, with the proxy and certificate variables.

## Errors

Every error the package throws is a `OneCLIError`, so one `instanceof` check catches them all. A call the server answered with a failure throws `OneCLIApiError`, with `statusCode`, `code` (for example `not_found`), `reason`, `details`, `requestId` and `retryAfter`. A 2xx answer that cannot be read throws its parent `OneCLIRequestError`, with `url` and `statusCode`. A network failure, a wrong or missing key and a refused argument throw a plain `OneCLIError` before or without an answer. Messages never contain a key, an auth key, a session's token or a proxy address with a token in it. A call that starts or makes something that is shown once (`agentSessions.create`, `authKeys.create`, `OneCLI.requestSession`, `wait()`) is sent once. When no answer comes its error also says the call may have run, and how to find and end or revoke what it made.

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
ONECLI_LIVE_URL=... ONECLI_LIVE_KEY=... pnpm run test:live  # Live test, ends and deletes what it makes. The key has manage and not approve.
# ONECLI_LIVE_KEY_APPROVE=...  a key with approve, to answer an access request (skipped without it)
# ONECLI_LIVE_KEY_OTHER=...    a key of another organization, to prove it sees nothing (skipped without it)
# ONECLI_LIVE_AUTH_KEY=...     an auth key of a vault's identity, for the identity part (skipped without it)
```

`openapi/v2.json` is the server's API description. The public types are aliases of the generated schemas, so a change there shows up as a type error.

What CI checks, and what it cannot:

- CI generates `src/v2/openapi.ts` again from `openapi/v2.json` and fails when that changes the file. After a change to the spec, run `pnpm run gen:types` and commit both files.
- CI runs `pnpm run check:proxy` on the built package: `status()` and `end()` in a process with a connect shell's proxy variables, a stand-in proxy that answers 407 and a stand-in API. The calls must reach the API directly when the proxy is the gateway, and go through any other proxy.
- CI cannot check that `openapi/v2.json` is the server's newest: the server's repository is not there. Run `CHECK=1 pnpm run sync:spec <cloud dir> <ref>` yourself when the API changes.
- CI skips `test/gateway/codes.test.ts`, which compares the gateway's error codes in `GatewayError` with the gateway's own source. Run it yourself when the gateway changes: `ONECLI_GATEWAY_SRC=<onecli>/apps/gateway/crates/proxy/src pnpm run test`.

## License

MIT. See [LICENSE](LICENSE).
