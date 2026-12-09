// The server's answers for an agent session, as openapi/v2.json shapes them.
import type { AccessRequest, AgentSessionSelf, StartedAgentSession } from "../../src/index.js";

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
  startedBy: { via: "key", person: "Dana", keyName: "ci", yourKey: null },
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

/** The `/v2` error body. */
export const errorBody = (code: string, message = code): unknown => ({
  error: { code, message, details: [], requestId: null },
});
