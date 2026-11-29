// Typed bodies for the errors the OneCLI gateway returns on proxied agent
// traffic. The management API's errors use the `{ error: { code, message } }`
// envelope instead and are thrown as OneCLIApiError.
//
// Agent requests reach providers through the gateway, so these bodies arrive
// on ordinary fetch responses inside agent code. Most carry
// `x-should-retry: false`: an unchanged retry will not succeed, and the fix is
// the one the body names (add the connection header, attach the credential,
// open the URL).

/** One connectable account, as listed in disambiguation responses and the
 * `x-onecli-connections` response header. */
export interface GatewayConnectionChoice {
  id: string;
  label: string | null;
  provider: string;
  display_name: string | null;
  /** The host the account's credential is bound to. Only for providers that bind one. */
  host?: string;
}

/** Request header naming which account a proxied request should use. */
export const CONNECTION_ID_HEADER = "x-onecli-connection-id";

/** Response header advertising the available accounts (a JSON array of
 * {@link GatewayConnectionChoice}) on successfully forwarded responses. */
export const CONNECTIONS_HEADER = "x-onecli-connections";

/**
 * 409: two or more accounts of the same app could serve the request. Retry
 * the identical request with {@link CONNECTION_ID_HEADER} set to one of the
 * listed `connections[].id`.
 */
export interface MultipleConnectionsError {
  error: "multiple_connections";
  message: string;
  connections: GatewayConnectionChoice[];
  header: string;
  example: string;
}

/** 409: accounts of different apps both match the request. Same retry
 * protocol as {@link MultipleConnectionsError}. */
export interface MultipleProvidersError {
  error: "multiple_providers";
  message: string;
  connections: GatewayConnectionChoice[];
  header: string;
  example: string;
}

/** 404: the id sent in {@link CONNECTION_ID_HEADER} names no available
 * connection (stale or removed). Pick again from `connections`. */
export interface ConnectionNotFoundError {
  error: "connection_not_found";
  message: string;
  connections: GatewayConnectionChoice[];
  header: string;
}

/** 421: the request went to a host none of the agent's accounts is bound to.
 * Send it to the bound host instead. */
export interface ConnectionHostMismatchError {
  error: "connection_host_mismatch";
  message: string;
  requested_host: string;
  provider: string;
  connections: GatewayConnectionChoice[];
  header: string;
}

/** 401: the provider rejected the connection's saved login. `connect_url`
 * reconnects it. */
export interface ConnectionNeedsReconnectError {
  error: "connection_needs_reconnect";
  message: string;
  provider: string;
  connection_id: string;
  connect_url: string;
}

/**
 * 401/403 (the upstream status is kept): a credential for this host exists,
 * but the agent cannot use it. `manage_url` opens the page that turns it on
 * for the agent. `connect_url` is set for apps, to connect another account.
 */
export interface AccessRestrictedError {
  error: "access_restricted";
  message: string;
  provider: string;
  manage_url: string;
  connect_url?: string;
}

/** 401/403 (the upstream status is kept): the agent holds a credential for
 * this host, but its stored value could not be read, so the request went out
 * without it. `manage_url` is where the value is entered again. */
export interface CredentialUnavailableError {
  error: "credential_unavailable";
  message: string;
  provider: string;
  manage_url: string;
}

/** 401/403 (the upstream status is kept): no credential exists for the host.
 * `secret_url` is a pre-built create link. */
export interface CredentialNotFoundError {
  error: "credential_not_found";
  message: string;
  hostname: string;
  path: string;
  secret_url: string;
}

/** 401/403 (the upstream status is kept): no app is connected for this host.
 * `provider` is set for a known app, `hostname` for an unknown one. */
export interface AppNotConnectedError {
  error: "app_not_connected";
  message: string;
  provider?: string;
  hostname?: string;
  connect_url: string;
}

/** 403: a GitHub organization refused the connection's token. */
export interface GithubOrgAccessRequiredError {
  error: "github_org_access_required";
  message: string;
  provider: string;
  org: string;
  reason: "approval_required" | "sso_required";
  connect_url: string;
}

/** 403: the gateway does not send a credential over plain HTTP. */
export interface CleartextRefusedError {
  error: "cleartext_refused";
  message: string;
  host: string;
  https_url: string;
}

/** 403: a policy rule blocked the request. */
export interface BlockedByPolicyError {
  error: "blocked_by_policy";
  message: string;
  rule_name: string;
  method: string;
  path: string;
  dashboard_url: string;
}

/** 403: nothing allowed the request under a deny-by-default posture. */
export interface BlockedByDefaultPolicyError {
  error: "blocked_by_default_policy";
  message: string;
  method: string;
  host: string;
  path: string;
  dashboard_url: string;
}

/** 403: the request asks the service to run it as another method
 * (a method override header or parameter). Send the real method instead. */
export interface MethodOverrideRefusedError {
  error: "method_override_refused";
  message: string;
  method: string;
  path: string;
  override: string;
}

/** 429: a policy rule's rate limit was reached. Retry-After says when to retry. */
export interface RateLimitedError {
  error: "rate_limited";
  message: string;
  limit: number;
  window: string;
}

/** 403: a person declined the request, or its approval expired. */
export interface ManualApprovalDeniedError {
  error: "manual_approval_denied";
  message: string;
  reason: "declined" | "expired";
  approval_id: string;
}

/** 503: the gateway restarted while the request waited for approval. */
export interface GatewayRestartingError {
  error: "gateway_restarting";
  message: string;
  approval_id: string;
}

/** 502: the approval service could not be reached. Do not retry on your own. */
export interface ApprovalStoreUnavailableError {
  error: "approval_store_unavailable";
  message: string;
  approval_id?: string;
}

/** 403: the destination resolves to a private, loopback or link-local address. */
export interface DestinationNotAllowedError {
  error: "destination_not_allowed";
  message: string;
  host: string;
}

/** 504: the destination could not be looked up in time. Safe to send again. */
export interface DestinationLookupTimeoutError {
  error: "destination_lookup_timeout";
  message: string;
  host: string;
}

/** 502: the destination could not be reached (DNS, connection or TLS). */
export interface UpstreamUnreachableError {
  error: "upstream_unreachable";
  message: string;
  host: string;
}

/** 504: the destination took too long to answer. It may have run the request. */
export interface UpstreamTimeoutError {
  error: "upstream_timeout";
  message: string;
}

/** 502: the gateway could not work out the rules for this request. */
export interface ResolutionFailedError {
  error: "resolution_failed";
  message: string;
}

/** 502: an error inside the gateway. */
export interface BadGatewayError {
  error: "bad_gateway";
  message: string;
}

/** 400: the proxy target is not a plain host[:port]. */
export interface InvalidProxyTargetError {
  error: "invalid_proxy_target";
  message: string;
}

/** 400: this gateway port does not serve proxy requests. */
export interface ProxyNotServedError {
  error: "proxy_not_served";
  message: string;
}

/** 401/407: the agent credential was sent in plain text to a gateway that
 * takes it over TLS only. Use the https proxy URL. */
export interface UseTlsError {
  error: "use_tls";
  message: string;
}

/** 401: no agent credential, or one that did not check out. */
export interface UnauthenticatedError {
  error: "unauthenticated";
  message: string;
}

/** 429: too many refused credentials from this address. Retry-After says when. */
export interface ThrottledError {
  error: "throttled";
  message: string;
}

export type GatewayError =
  | MultipleConnectionsError
  | MultipleProvidersError
  | ConnectionNotFoundError
  | ConnectionHostMismatchError
  | ConnectionNeedsReconnectError
  | AccessRestrictedError
  | CredentialUnavailableError
  | CredentialNotFoundError
  | AppNotConnectedError
  | GithubOrgAccessRequiredError
  | CleartextRefusedError
  | BlockedByPolicyError
  | BlockedByDefaultPolicyError
  | MethodOverrideRefusedError
  | RateLimitedError
  | ManualApprovalDeniedError
  | GatewayRestartingError
  | ApprovalStoreUnavailableError
  | DestinationNotAllowedError
  | DestinationLookupTimeoutError
  | UpstreamUnreachableError
  | UpstreamTimeoutError
  | ResolutionFailedError
  | BadGatewayError
  | InvalidProxyTargetError
  | ProxyNotServedError
  | UseTlsError
  | UnauthenticatedError
  | ThrottledError;

/** Every `error` code above. A new member of GatewayError fails to compile
 * until it is listed here. */
const GATEWAY_ERROR_CODES = {
  multiple_connections: true,
  multiple_providers: true,
  connection_not_found: true,
  connection_host_mismatch: true,
  connection_needs_reconnect: true,
  access_restricted: true,
  credential_unavailable: true,
  credential_not_found: true,
  app_not_connected: true,
  github_org_access_required: true,
  cleartext_refused: true,
  blocked_by_policy: true,
  blocked_by_default_policy: true,
  method_override_refused: true,
  rate_limited: true,
  manual_approval_denied: true,
  gateway_restarting: true,
  approval_store_unavailable: true,
  destination_not_allowed: true,
  destination_lookup_timeout: true,
  upstream_unreachable: true,
  upstream_timeout: true,
  resolution_failed: true,
  bad_gateway: true,
  invalid_proxy_target: true,
  proxy_not_served: true,
  use_tls: true,
  unauthenticated: true,
  throttled: true,
} satisfies Record<GatewayError["error"], true>;

/**
 * Narrow an already-parsed response body to a typed gateway error, or `null`
 * when the body is not one (an ordinary provider error, a management-API
 * envelope, a non-object). A gateway body always has a string `message`, so
 * a provider body that only shares a code name, like `{ error: "rate_limited" }`,
 * is not taken for one.
 *
 * ```ts
 * const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me");
 * if (!res.ok) {
 *   const err = parseGatewayError(await res.json().catch(() => null));
 *   if (err?.error === "multiple_connections") {
 *     // retry with { [CONNECTION_ID_HEADER]: err.connections[0].id }
 *   }
 * }
 * ```
 */
export const parseGatewayError = (body: unknown): GatewayError | null => {
  if (typeof body !== "object" || body === null) return null;
  const candidate = body as { error?: unknown; message?: unknown };
  if (
    typeof candidate.error !== "string" ||
    typeof candidate.message !== "string" ||
    !Object.hasOwn(GATEWAY_ERROR_CODES, candidate.error)
  ) {
    return null;
  }
  return body as GatewayError;
};
