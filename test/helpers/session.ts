// The server's answers for an agent session, as openapi/v2.json shapes them.
import type {
  AgentSessionSelf,
  AuthKey,
  IdentitySelf,
  Machine,
  StartedAgentSession,
  StartedSignupAnswer,
} from "../../src/index.js";

/** A machine's auth key for tests, made from parts so no key-shaped text is in a file. */
export const authKeyOf = (tail: string): string => ["oc", "auth", tail].join("_");

/** A session's token for tests, made from parts so no key-shaped text is in a file. */
export const tokenOf = (tail: string): string => ["oc", "agent", tail].join("_");

/** What `POST /v2/agent-sessions` and the poll of a session request answer. */
export const startedSession = (token: string, change: Partial<StartedAgentSession> = {}): StartedAgentSession => ({
  id: "ses_1",
  name: "box",
  vaultId: "vlt_1",
  vault: { id: "vlt_1", name: "Production", logoUrl: null, color: "navy" },
  kind: "claude",
  provider: "e2b",
  runtime: "docker",
  status: "live",
  startedBy: { via: "key", person: "Dana", keyName: "ci", yourKey: null, identity: null, mcpApp: null },
  services: [{ id: "svc_1", kind: "api_key", name: "Stripe", app: null, shared: false }],
  serviceCount: 1,
  requestCount: 0,
  requestCountCapped: false,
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
  approveUrl: "https://app.test/o/org_1/v/vlt_1/approvals",
  ...change,
});

/** A vault's machine, as every machine route answers it. */
export const machine = (change: Partial<Machine> = {}): Machine => ({
  id: "idn_1",
  name: "nightly-ci",
  description: null,
  vaultId: "vlt_1",
  paused: false,
  createdAt: "2026-12-07T12:00:00.000Z",
  lastUsedAt: null,
  authKeyCount: 1,
  liveSessionCount: 0,
  createdBy: { person: "Dana", keyName: null, left: false },
  canChange: true,
  ...change,
});

/** An auth key as the lists show it: never the key itself. */
export const authKey = (change: Partial<AuthKey> = {}): AuthKey => ({
  id: "ak_1",
  name: "runner",
  createdAt: "2026-12-07T12:00:00.000Z",
  expiresAt: null,
  lastUsedAt: null,
  ...change,
});

/** What `GET /v2/identity` answers for a machine's auth key. */
export const identitySelf = (change: Partial<IdentitySelf> = {}): IdentitySelf => ({
  identity: { id: "idn_1", kind: "machine", name: "nightly-ci", vaultId: "vlt_1" },
  organization: { id: "org_1", name: "Acme", slug: "acme" },
  key: { id: "ak_1", name: "runner", expiresAt: "2027-03-07T12:00:00.000Z" },
  ...change,
});

/** What `POST /v2/signups` answers for `computer: "agent"`, with its key. */
export const startedSignup = (change: Partial<StartedSignupAnswer> = {}): StartedSignupAnswer => ({
  id: "sgn_1",
  status: "unclaimed",
  computer: "agent",
  claimedAs: null,
  replaceKey: false,
  identity: { id: "idn_1", kind: "machine", name: "research-bot" },
  expiresAt: "2026-12-27T12:00:00.000Z",
  openedAt: null,
  claimedAt: null,
  claimedBy: null,
  email: null,
  manages: false,
  organizationId: "org_1",
  vaultId: "vlt_1",
  services: [{ name: "github", kind: "app", label: "GitHub", state: "asked" }],
  key: authKeyOf("signup0123456789"),
  claimUrl: "https://app.test/claim/sgn_1#ct_1",
  code: "KTRM-DQWX",
  unknownServices: [],
  mail: "none",
  ...change,
});

/** The `/v2` error body. */
export const errorBody = (code: string, message = code): unknown => ({
  error: { code, message, details: [], requestId: null },
});
