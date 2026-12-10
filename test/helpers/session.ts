// The server's answers for an agent session, as openapi/v2.json shapes them.
import type {
  AccessRequest,
  AgentSessionSelf,
  AuthKey,
  Identity,
  IdentitySelf,
  StartedAgentSession,
} from "../../src/index.js";

/** An identity's auth key for tests, made from parts so no key-shaped text is in a file. */
export const authKeyOf = (tail: string): string => ["oc", "auth", tail].join("_");

/** A session's token for tests, made from parts so no key-shaped text is in a file. */
export const tokenOf = (tail: string): string => ["oc", "agent", tail].join("_");

/** What `POST /v2/agent-sessions` and the poll of a session request answer. */
export const startedSession = (token: string, change: Partial<StartedAgentSession> = {}): StartedAgentSession => ({
  id: "ses_1",
  name: "box",
  vaultId: "vlt_1",
  vault: { id: "vlt_1", name: "Production", logoUrl: null },
  kind: "claude",
  provider: "e2b",
  runtime: "docker",
  status: "live",
  startedBy: { via: "key", person: "Dana", keyName: "ci", yourKey: null, identity: null },
  services: [{ id: "svc_1", kind: "api_key", name: "Stripe", app: null, shared: false }],
  serviceCount: 1,
  createdAt: "2026-12-07T12:00:00.000Z",
  expiresAt: "2026-12-07T13:00:00.000Z",
  endedAt: null,
  lastUsedAt: null,
  gateway: { address: "gateway.onecli.sh:443", scheme: "https" },
  token,
  ...change,
});

/** What `GET /v2/agent-sessions/me` answers. */
export const sessionSelf = (change: Partial<AgentSessionSelf> = {}): AgentSessionSelf => ({
  id: "ses_1",
  name: "research-bot",
  expiresAt: "2026-12-07T13:00:00.000Z",
  vault: { id: "vlt_1", name: "Production" },
  gateway: { address: "gw.test:443", scheme: "https" },
  ...change,
});

/** An access request, as every access request route answers it. */
export const accessRequest = (change: Partial<AccessRequest> = {}): AccessRequest => ({
  id: "req_1",
  vaultId: "vlt_1",
  sessionId: "ses_1",
  sessionName: "research-bot",
  kind: "service",
  service: { id: "svc_2", name: "GitHub", kind: "app", app: "github" },
  wanted: null,
  moreSeconds: null,
  reason: null,
  status: "pending",
  url: "https://app.test/v/vlt_1?request=req_1",
  createdAt: "2026-12-07T12:00:00.000Z",
  expiresAt: "2026-12-08T12:00:00.000Z",
  decidedAt: null,
  ...change,
});

/** A vault's identity, as every identity route answers it. */
export const identity = (change: Partial<Identity> = {}): Identity => ({
  id: "idn_1",
  kind: "vault",
  name: "nightly-ci",
  description: null,
  vaultId: "vlt_1",
  owner: null,
  paused: false,
  createdAt: "2026-12-07T12:00:00.000Z",
  lastUsedAt: null,
  authKeyCount: 1,
  liveSessionCount: 0,
  createdBy: { person: "Dana", keyName: null },
  canChange: true,
  ...change,
});

/** An auth key as the lists show it: never the key itself. */
export const authKey = (change: Partial<AuthKey> = {}): AuthKey => ({
  id: "ak_1",
  name: "runner",
  createdAt: "2026-12-07T12:00:00.000Z",
  expiresAt: "2027-03-07T12:00:00.000Z",
  lastUsedAt: null,
  ...change,
});

/** What `GET /v2/identity` answers. An identity that reads itself may change nothing and is not told who made it. */
export const identitySelf = (change: Partial<IdentitySelf> = {}): IdentitySelf => ({
  identity: identity({ canChange: false, createdBy: { person: null, keyName: null } }),
  organization: { id: "org_1", name: "Acme", slug: "acme" },
  authKey: { id: "ak_1", name: "runner", expiresAt: "2027-03-07T12:00:00.000Z" },
  ...change,
});

/** The `/v2` error body. */
export const errorBody = (code: string, message = code): unknown => ({
  error: { code, message, details: [], requestId: null },
});
