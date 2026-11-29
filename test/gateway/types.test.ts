import { describe, expect, it } from "vitest";

import {
  CONNECTION_ID_HEADER,
  CONNECTIONS_HEADER,
  parseGatewayError,
} from "../../src/gateway/types.js";

// parseGatewayError narrows a parsed proxied-response body. The negative arms
// matter as much as the positive ones: a management-API envelope and an
// ordinary provider error must NOT be mistaken for a gateway error.

const CHOICE = {
  id: "conn_1",
  label: "Work",
  provider: "gmail",
  display_name: "Gmail",
};

describe("parseGatewayError", () => {
  it("narrows multiple_connections and keeps the retry fields", () => {
    const body = {
      error: "multiple_connections",
      message: "Multiple Google Mail accounts are connected.",
      connections: [CHOICE],
      header: "x-onecli-connection-id",
      example: "x-onecli-connection-id: conn_1",
    };
    const parsed = parseGatewayError(body);
    expect(parsed?.error).toBe("multiple_connections");
    if (parsed?.error === "multiple_connections") {
      expect(parsed.connections[0]?.id).toBe("conn_1");
      expect(parsed.header).toBe(CONNECTION_ID_HEADER);
    }
  });

  it("narrows multiple_providers the same way", () => {
    const parsed = parseGatewayError({
      error: "multiple_providers",
      message: "Accounts from more than one app match this request.",
      connections: [CHOICE],
      header: "x-onecli-connection-id",
      example: "x-onecli-connection-id: conn_1",
    });
    expect(parsed?.error).toBe("multiple_providers");
  });

  it("narrows connection_not_found (the stale-id case, no example field)", () => {
    const parsed = parseGatewayError({
      error: "connection_not_found",
      message: "No available connection matches that id.",
      connections: [CHOICE],
      header: "x-onecli-connection-id",
    });
    expect(parsed?.error).toBe("connection_not_found");
  });

  it("narrows access_restricted with its manage_url", () => {
    const parsed = parseGatewayError({
      error: "access_restricted",
      message: "This agent has no grant for the Gmail connection.",
      provider: "gmail",
      manage_url: "https://app.onecli.sh/connections/apps/gmail",
    });
    if (parsed?.error === "access_restricted") {
      expect(parsed.manage_url).toContain("/connections/apps/gmail");
    } else {
      expect.unreachable("expected access_restricted");
    }
  });

  it("narrows both policy blocks (rule_name only on the named one)", () => {
    const named = parseGatewayError({
      error: "blocked_by_policy",
      message: "Blocked by rule.",
      rule_name: "No deletes",
      method: "DELETE",
      path: "/gmail/v1/users/me/messages/abc",
      dashboard_url: "https://app.onecli.sh/agents",
    });
    expect(named?.error).toBe("blocked_by_policy");

    const unnamed = parseGatewayError({
      error: "blocked_by_default_policy",
      message: "Nothing allows this request.",
      method: "POST",
      host: "api.stripe.com",
      path: "/v1/charges",
      dashboard_url: "https://app.onecli.sh/agents",
    });
    expect(unnamed?.error).toBe("blocked_by_default_policy");
  });

  it("narrows credential_not_found", () => {
    const parsed = parseGatewayError({
      error: "credential_not_found",
      message: "No credential exists for this host.",
      hostname: "api.stripe.com",
      path: "/v1/charges",
      secret_url: "https://app.onecli.sh/secrets/new?hostname=api.stripe.com",
    });
    expect(parsed?.error).toBe("credential_not_found");
  });

  it("rejects the management-API error envelope", () => {
    expect(
      parseGatewayError({
        error: { message: "Agent not found", type: "invalid_request_error" },
      }),
    ).toBeNull();
  });

  it("rejects ordinary provider errors and non-objects", () => {
    expect(parseGatewayError({ error: "invalid_grant" })).toBeNull();
    // A provider body that shares a code name but has no message string.
    expect(parseGatewayError({ error: "rate_limited" })).toBeNull();
    expect(parseGatewayError({ error: "toString", message: "x" })).toBeNull();
    expect(parseGatewayError({ message: "rate limited" })).toBeNull();
    expect(parseGatewayError("upstream text body")).toBeNull();
    expect(parseGatewayError(null)).toBeNull();
    expect(parseGatewayError(undefined)).toBeNull();
    expect(parseGatewayError(42)).toBeNull();
  });

  it("exports the two protocol header names", () => {
    expect(CONNECTION_ID_HEADER).toBe("x-onecli-connection-id");
    expect(CONNECTIONS_HEADER).toBe("x-onecli-connections");
  });
});

// Bodies with the fields the gateway's response.rs writes (dashboard
// https://app.onecli.sh, workspace ws1, agent ag-1).
const DASH = "https://app.onecli.sh";

describe("parseGatewayError: the rest of the gateway's codes", () => {
  it("narrows credential_unavailable (an unreadable key on a host with no app)", () => {
    // credential_unavailable(401, LlmKey, "api.example.com", "/v1/messages", ws1, ag-1)
    const body: unknown = JSON.parse(
      JSON.stringify({
        error: "credential_unavailable",
        message:
          "This agent has a api.example.com key in OneCLI, but its stored value could not be read, " +
          `so the request was sent without it. Ask the user to re-enter the key: ${DASH}/w/ws1/agents/ag-1/models`,
        provider: "api.example.com",
        manage_url: `${DASH}/w/ws1/agents/ag-1/models`,
      }),
    );
    const parsed = parseGatewayError(body);
    if (parsed?.error !== "credential_unavailable") {
      expect.unreachable("expected credential_unavailable");
    }
    expect(parsed.manage_url).toBe(`${DASH}/w/ws1/agents/ag-1/models`);
    expect(parsed.provider).toBe("api.example.com");
  });

  const cases: Record<string, unknown>[] = [
    {
      error: "connection_host_mismatch",
      message: "Your Salesforce connection is bound to acme.my.salesforce.com, but this request went to login.salesforce.com.",
      requested_host: "login.salesforce.com",
      provider: "salesforce",
      connections: [{ ...CHOICE, host: "acme.my.salesforce.com" }],
      header: "x-onecli-connection-id",
    },
    {
      error: "connection_needs_reconnect",
      message: "The Gmail connection (Work) has expired and must be reconnected.",
      provider: "gmail",
      connection_id: "conn_1",
      connect_url: `${DASH}/w/ws1/connections/apps/gmail?reconnect=conn_1`,
    },
    {
      error: "app_not_connected",
      message: "Gmail is not connected in OneCLI.",
      provider: "gmail",
      connect_url: `${DASH}/w/ws1/connections?connect=gmail`,
    },
    {
      error: "app_not_connected",
      message: "No app is connected for this API on api.example.com.",
      hostname: "api.example.com",
      connect_url: `${DASH}/w/ws1/connections?request=api%2Eexample%2Ecom`,
    },
    {
      error: "github_org_access_required",
      message: "The GitHub organization acme has not approved OneCLI yet.",
      provider: "github",
      org: "acme",
      reason: "approval_required",
      connect_url: `${DASH}/w/ws1/connections/apps/github`,
    },
    {
      error: "cleartext_refused",
      message: "OneCLI does not send credentials over plain HTTP.",
      host: "api.example.com",
      https_url: "https://api.example.com/v1/items",
    },
    {
      error: "method_override_refused",
      message: "OneCLI refused POST /v1/items.",
      method: "POST",
      path: "/v1/items",
      override: "DELETE",
    },
    { error: "rate_limited", message: "This request was rate-limited by an OneCLI policy rule.", limit: 10, window: "minute" },
    { error: "manual_approval_denied", message: "The reviewer declined this approval request.", reason: "declined", approval_id: "apr_1" },
    { error: "gateway_restarting", message: "OneCLI gateway is restarting.", approval_id: "apr_1" },
    { error: "approval_store_unavailable", message: "OneCLI manual approval service is temporarily unavailable." },
    { error: "destination_not_allowed", message: "OneCLI gateway refused to connect to 10.0.0.1.", host: "10.0.0.1" },
    { error: "destination_lookup_timeout", message: "OneCLI gateway could not look up api.example.com in time.", host: "api.example.com" },
    { error: "upstream_unreachable", message: "Could not reach api.example.com.", host: "api.example.com" },
    { error: "upstream_timeout", message: "OneCLI gateway timed out waiting for upstream response headers." },
    { error: "resolution_failed", message: "OneCLI gateway failed to resolve rules for this request." },
    { error: "bad_gateway", message: "OneCLI gateway internal error." },
    { error: "invalid_proxy_target", message: "The proxy target must be a plain host[:port]." },
    { error: "proxy_not_served", message: "This port serves the gateway's own routes, not proxy requests." },
    { error: "use_tls", message: "This gateway takes agent credentials over TLS only. Use the https:// proxy URL." },
    { error: "unauthenticated", message: "Send the agent credential as Authorization: Bearer oc_agent_..." },
    { error: "throttled", message: "Too many refused proxy credentials from this address." },
  ];

  it.each(cases)("narrows $error", (body) => {
    expect(parseGatewayError(body)?.error).toBe(body.error);
  });

  it("narrows manual_approval_denied to its reason", () => {
    const parsed = parseGatewayError({
      error: "manual_approval_denied",
      message: "This approval request expired without approval.",
      reason: "expired",
      approval_id: "apr_2",
    });
    if (parsed?.error !== "manual_approval_denied") {
      expect.unreachable("expected manual_approval_denied");
    }
    expect(parsed.reason).toBe("expired");
    expect(parsed.approval_id).toBe("apr_2");
  });
});
