import { describe, expect, expectTypeOf, it } from "vitest";

import { SERVICE_ID_HEADER, SERVICES_HEADER, parseGatewayError } from "../../src/gateway/types.js";

// parseGatewayError narrows a parsed proxied-response body. The negative arms
// matter as much as the positive ones: a management-API envelope and an
// ordinary provider error must NOT be mistaken for a gateway error.

const CHOICE = {
  id: "svc_1",
  label: "Work",
  provider: "gmail",
  display_name: "Gmail",
};

// Bodies with the fields the gateway's response.rs writes (dashboard
// https://app.onecli.sh, vault v1, session s1).
const DASH = "https://app.onecli.sh";

describe("parseGatewayError", () => {
  it("narrows multiple_services and keeps the retry fields", () => {
    const body = {
      error: "multiple_services",
      message: "More than one service of this agent session serves this request.",
      services: [CHOICE, { ...CHOICE, id: "svc_2", provider: "google-calendar" }],
      header: "x-onecli-service-id",
      example: "x-onecli-service-id: svc_1",
    };
    const parsed = parseGatewayError(body);
    expect(parsed?.error).toBe("multiple_services");
    if (parsed?.error === "multiple_services") {
      expect(parsed.services[0]?.id).toBe("svc_1");
      // One code for one app and for several: each choice names its app.
      expect(parsed.services.map((choice) => choice.provider)).toEqual(["gmail", "google-calendar"]);
      expect(parsed.header).toBe(SERVICE_ID_HEADER);
    }
  });

  it("narrows service_not_found (the stale-id case, no example field)", () => {
    const parsed = parseGatewayError({
      error: "service_not_found",
      message: "Service 'svc_9' is not in this agent session, or has been removed.",
      services: [CHOICE],
      header: "x-onecli-service-id",
    });
    expect(parsed?.error).toBe("service_not_found");
  });

  it("narrows not_in_session with the service and the page where a person adds it", () => {
    const parsed = parseGatewayError({
      error: "not_in_session",
      message: "The vault has a Gmail service, but this agent session does not include it.",
      provider: "gmail",
      service_id: "svc_1",
      url: `${DASH}/v/v1?session=s1`,
    });
    if (parsed?.error === "not_in_session") {
      expect(parsed.service_id).toBe("svc_1");
      expect(parsed.url).toContain("?session=s1");
    } else {
      expect.unreachable("expected not_in_session");
    }
  });

  it("narrows no_service for a known app: the app and the link that adds it", () => {
    const parsed = parseGatewayError({
      error: "no_service",
      message: "Resend is not in this agent session's vault.",
      provider: "resend",
      hostname: "api.resend.com",
      url: `${DASH}/v/v1?add=resend`,
    });
    if (parsed?.error !== "no_service") expect.unreachable("expected no_service");
    expect(parsed.provider).toBe("resend");
    expect(parsed.url).toBe(`${DASH}/v/v1?add=resend`);
    expect(parsed.path).toBeUndefined();
  });

  it("narrows no_service for any other host: the host and the new key link", () => {
    const parsed = parseGatewayError({
      error: "no_service",
      message: "Nothing in this agent session's vault serves api.example.com.",
      hostname: "api.example.com",
      path: "/v1/charges",
      url: `${DASH}/v/v1?add=api%2Eexample%2Ecom`,
    });
    if (parsed?.error !== "no_service") expect.unreachable("expected no_service");
    expect(parsed.hostname).toBe("api.example.com");
    expect(parsed.url).toContain("?add=");
    expect(parsed.provider).toBeUndefined();
  });

  it.each([
    "multiple_connections",
    "multiple_providers",
    "connection_not_found",
    "connection_host_mismatch",
    "connection_needs_reconnect",
    "access_restricted",
    "credential_not_found",
    "app_not_connected",
  ])("no longer knows the old code %s", (error) => {
    expect(parseGatewayError({ error, message: "An old gateway's words." })).toBeNull();
  });

  it("narrows both policy blocks (rule_name only on the named one)", () => {
    const named = parseGatewayError({
      error: "blocked_by_policy",
      message: "Blocked by rule.",
      rule_name: "No deletes",
      method: "DELETE",
      path: "/gmail/v1/users/me/messages/abc",
      url: `${DASH}/v/v1?session=s1`,
    });
    expect(named?.error).toBe("blocked_by_policy");

    const unnamed = parseGatewayError({
      error: "blocked_by_default_policy",
      message: "Nothing allows this request.",
      method: "POST",
      host: "api.stripe.com",
      path: "/v1/charges",
      url: `${DASH}/v/v1?session=s1`,
    });
    expect(unnamed?.error).toBe("blocked_by_default_policy");
  });

  it("rejects the management-API error envelope", () => {
    expect(
      parseGatewayError({
        error: { message: "Agent not found", type: "invalid_request_error" },
      }),
    ).toBeNull();
  });

  it("returns the gateway's own error out of a provider's error format", () => {
    const own = {
      error: "approval_pending",
      message: `A person must approve this call. ${DASH}/approve/v1/s1`,
      approval_id: "ap-1",
      url: `${DASH}/approve/v1/s1`,
      expires_at: "2026-01-01T00:15:00Z",
    };
    const google = { error: { code: 403, status: own.error, message: own.message }, onecli: own };
    expect(parseGatewayError(google)).toBe(own);
    // Slack's own `error` is a code of the gateway's, with no message beside it.
    expect(parseGatewayError({ ok: false, error: own.error, onecli: own })).toBe(own);
  });

  it("rejects a provider's own `onecli` field that holds no gateway error", () => {
    expect(parseGatewayError({ onecli: null, error: "bad_gateway", message: "x" })).toBeNull();
    expect(parseGatewayError({ onecli: "bad_gateway" })).toBeNull();
    expect(parseGatewayError({ onecli: { error: "nope", message: "x" } })).toBeNull();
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
    expect(SERVICE_ID_HEADER).toBe("x-onecli-service-id");
    expect(SERVICES_HEADER).toBe("x-onecli-services");
  });
});

describe("parseGatewayError: the rest of the gateway's codes", () => {
  it("narrows permission_never (a service the vault never gives to agents)", () => {
    const parsed = parseGatewayError({
      error: "permission_never",
      message: `Resend is in this agent session, but this vault is set to never give it to agents, so the call went out without it. Only your person can change that: ${DASH}/v/v1?service=svc_1`,
      provider: "resend",
      service_id: "svc_1",
      url: `${DASH}/v/v1?service=svc_1`,
    });
    if (parsed?.error !== "permission_never") {
      expect.unreachable("expected permission_never");
    }
    expect(parsed.service_id).toBe("svc_1");
  });

  it("narrows permission_not_set (a service of the session with no permission set)", () => {
    const body: unknown = JSON.parse(
      JSON.stringify({
        error: "permission_not_set",
        message: `Resend is in this agent session, but what agents may do with it is not set. Ask your person to set it: ${DASH}/v/v1?service=svc_1`,
        provider: "resend",
        service_id: "svc_1",
        url: `${DASH}/v/v1?service=svc_1`,
      }),
    );
    const parsed = parseGatewayError(body);
    if (parsed?.error !== "permission_not_set") {
      expect.unreachable("expected permission_not_set");
    }
    expect(parsed.service_id).toBe("svc_1");
    expect(parsed.url).toBe(`${DASH}/v/v1?service=svc_1`);
  });

  it("narrows credential_unavailable (an unreadable key on a host with no app)", () => {
    const body: unknown = JSON.parse(
      JSON.stringify({
        error: "credential_unavailable",
        message:
          "This agent session has a api.example.com key in OneCLI, but its stored value could not be read, " +
          `so the request was sent without it. Ask the user to enter the key again: ${DASH}/v/v1?service=svc_1`,
        provider: "api.example.com",
        service_id: "svc_1",
        url: `${DASH}/v/v1?service=svc_1`,
      }),
    );
    const parsed = parseGatewayError(body);
    if (parsed?.error !== "credential_unavailable") {
      expect.unreachable("expected credential_unavailable");
    }
    expect(parsed.url).toBe(`${DASH}/v/v1?service=svc_1`);
    expect(parsed.service_id).toBe("svc_1");
    expect(parsed.provider).toBe("api.example.com");
  });

  const cases: Record<string, unknown>[] = [
    {
      error: "service_host_mismatch",
      message: "Your Salesforce service is bound to acme.my.salesforce.com, but this request went to login.salesforce.com.",
      requested_host: "login.salesforce.com",
      provider: "salesforce",
      services: [{ ...CHOICE, host: "acme.my.salesforce.com" }],
      header: "x-onecli-service-id",
    },
    {
      error: "service_needs_reconnect",
      message: "The Gmail service (Work) has expired and must be reconnected.",
      provider: "gmail",
      service_id: "svc_1",
      url: `${DASH}/v/v1?reconnect=svc_1`,
    },
    {
      error: "github_org_access_required",
      message: "The GitHub organization acme has not approved OneCLI yet.",
      provider: "github",
      org: "acme",
      reason: "approval_required",
      url: `${DASH}/v/v1?add=github&org_access=acme`,
    },
    {
      error: "cleartext_refused",
      message: "OneCLI does not send credentials over plain HTTP.",
      host: "api.example.com",
      https_url: "https://api.example.com/v1/things",
    },
    {
      error: "method_override_refused",
      message: "OneCLI refused POST /v1/things.",
      method: "POST",
      path: "/v1/things",
      override: "DELETE",
    },
    {
      error: "unclear_path_refused",
      message: "OneCLI refused GET /v1/x%2F..%2Fthings.",
      method: "GET",
      path: "/v1/x%2F..%2Fthings",
    },
    { error: "rate_limited", message: "This request was rate-limited by an OneCLI policy rule.", limit: 10, window: "minute" },
    { error: "manual_approval_denied", message: "The reviewer declined this approval request.", reason: "declined", approval_id: "apr_1" },
    { error: "approval_no_longer_valid", message: "This request was approved, but while it waited the agent session lost the service it uses.", approval_id: "apr_1" },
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
    { error: "use_tls", message: "This gateway takes agent session tokens over TLS only. Use the https:// proxy URL." },
    { error: "unauthenticated", message: "Send the agent session's token as Authorization: Bearer oc_agent_..." },
    { error: "session_over", message: "This agent session has ended or run out. Nothing was sent." },
    {
      error: "session_paused",
      message:
        "This agent session is paused: what started it cannot use its vault now. Nothing was sent. It works again when it can. Tell your person.",
    },
    { error: "throttled", message: "Too many refused tokens from this address." },
    {
      error: "credits_exhausted",
      message:
        "This organization has used its 1,000 credits for this month, so OneCLI sent nothing. Credits refill on 2027-01-01. Tell your person: they can upgrade at https://app.onecli.sh/org/org_1/billing",
      limit: 1000,
      refills_on: "2027-01-01",
      upgrade_url: "https://app.onecli.sh/org/org_1/billing",
    },
    // As a gateway with only the shared code answers them, and as the hosted one does.
    { error: "app_unavailable", message: 'The "github" app is not available to this vault.' },
    {
      error: "app_unavailable",
      message:
        'The "github" app is not available to this vault. GET api.github.com/user was blocked. Tell your person: an organization admin can make it available on the App Availability page.',
      provider: "github",
      method: "GET",
      host: "api.github.com",
      path: "/user",
    },
    { error: "resource_access_denied", message: "This request is outside the agent session's scope." },
    {
      error: "resource_access_denied",
      message:
        "The service this agent session uses is restricted to: /reports. The requested resource is outside that scope: use a location inside one of those.",
      allowed: ["/reports"],
      detail: "path outside the allowed folders",
    },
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
    expect(parsed.url).toBeUndefined();
  });

  it("narrows manual_approval_denied to the link of a request that waited on its connection", () => {
    const parsed = parseGatewayError({
      error: "manual_approval_denied",
      message: "Nobody answered this request in time. Nothing was sent.",
      reason: "expired",
      approval_id: "apr_5",
      url: `${DASH}/v/v1?session=s1`,
    });
    if (parsed?.error !== "manual_approval_denied") {
      expect.unreachable("expected manual_approval_denied");
    }
    expectTypeOf(parsed.url).toEqualTypeOf<string | undefined>();
    expect(parsed.reason).toBe("expired");
    expect(parsed.approval_id).toBe("apr_5");
    expect(parsed.url).toBe(`${DASH}/v/v1?session=s1`);
  });

  it("narrows approval_pending to the id, the link for a person and the end of the wait", () => {
    const parsed = parseGatewayError({
      error: "approval_pending",
      message: "This request waits for your person's approval. Nothing was sent yet.",
      approval_id: "apr_3",
      url: `${DASH}/v/v1?session=s1`,
      expires_at: "2026-12-22T10:15:00Z",
    });
    if (parsed?.error !== "approval_pending") {
      expect.unreachable("expected approval_pending");
    }
    expect(parsed.approval_id).toBe("apr_3");
    expect(parsed.url).toBe(`${DASH}/v/v1?session=s1`);
    expect(parsed.expires_at).toBe("2026-12-22T10:15:00Z");
  });

  it("narrows approval_answer_too_large to the service's own status", () => {
    const parsed = parseGatewayError({
      error: "approval_answer_too_large",
      message: "This request was approved and sent, and the answer was too large to keep.",
      approval_id: "apr_4",
      status: 200,
    });
    if (parsed?.error !== "approval_answer_too_large") {
      expect.unreachable("expected approval_answer_too_large");
    }
    expect(parsed.approval_id).toBe("apr_4");
    expect(parsed.status).toBe(200);
  });

  it("narrows too_many_pending_approvals to the link where a person answers what waits", () => {
    const parsed = parseGatewayError({
      error: "too_many_pending_approvals",
      message: "This agent session has 50 requests waiting for approval. This one was not kept.",
      url: `${DASH}/v/v1?session=s1`,
    });
    if (parsed?.error !== "too_many_pending_approvals") {
      expect.unreachable("expected too_many_pending_approvals");
    }
    expect(parsed.url).toBe(`${DASH}/v/v1?session=s1`);
  });

  it("narrows approval_result_unknown to the id of the call that may have run", () => {
    const parsed = parseGatewayError({
      error: "approval_result_unknown",
      message: "This request was approved and sent, and no answer came back. It may have run.",
      approval_id: "apr_5",
    });
    if (parsed?.error !== "approval_result_unknown") {
      expect.unreachable("expected approval_result_unknown");
    }
    expect(parsed.approval_id).toBe("apr_5");
  });

  it("narrows approval_cancelled to the id of the call that was taken back", () => {
    const parsed = parseGatewayError({
      error: "approval_cancelled",
      message: "This request was cancelled before a person answered. Nothing was sent.",
      approval_id: "apr_6",
    });
    if (parsed?.error !== "approval_cancelled") {
      expect.unreachable("expected approval_cancelled");
    }
    expect(parsed.approval_id).toBe("apr_6");
  });

  it("narrows credits_exhausted to the day the credits refill", () => {
    const parsed = parseGatewayError({
      error: "credits_exhausted",
      message: "This organization has used its 1,000 credits for this month.",
      limit: 1000,
      refills_on: "2027-01-01",
      upgrade_url: "https://app.onecli.sh/org/org_1/billing",
    });
    if (parsed?.error !== "credits_exhausted") {
      expect.unreachable("expected credits_exhausted");
    }
    expect(parsed.limit).toBe(1000);
    expect(parsed.refills_on).toBe("2027-01-01");
    expect(parsed.upgrade_url).toBe("https://app.onecli.sh/org/org_1/billing");
  });

  it("narrows resource_access_denied to what the session may reach", () => {
    const parsed = parseGatewayError({
      error: "resource_access_denied",
      message: "The service this agent session uses is restricted to: /reports.",
      allowed: ["/reports"],
      detail: "path outside the allowed folders",
    });
    if (parsed?.error !== "resource_access_denied") {
      expect.unreachable("expected resource_access_denied");
    }
    expect(parsed.allowed).toEqual(["/reports"]);
    expect(parsed.detail).toBe("path outside the allowed folders");
  });
});
