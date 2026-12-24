// Typed bodies for the errors the OneCLI gateway returns on proxied agent
// traffic. The management API's errors use the `{ error: { code, message } }`
// envelope instead and are thrown as OneCLIApiError.
//
// Agent requests reach providers through the gateway, so these bodies arrive
// on ordinary fetch responses inside agent code. Most carry
// `x-should-retry: false`: an unchanged retry will not succeed, and the fix is
// the one the body names (add the service header, run the request command,
// open the URL).
//
// Where a body says the request went out without a credential, that is the
// proxy. A call by address (`<gateway>/r/<host>/<path>`) is not sent: it
// answers 403 with the same fields.

/** One service of the session, as listed in disambiguation responses and the
 * `x-onecli-services` response header. */
export interface GatewayServiceChoice {
  id: string;
  label: string | null;
  /** The service's app, such as `github`. */
  provider: string;
  display_name: string | null;
  /** The host the service's credential is bound to. Only for apps that bind one. */
  host?: string;
}

/** Request header naming which service a proxied request should use. */
export const SERVICE_ID_HEADER = "x-onecli-service-id";

/** Response header advertising the services that could serve the request (a
 * JSON array of {@link GatewayServiceChoice}) on successfully forwarded responses. */
export const SERVICES_HEADER = "x-onecli-services";

/**
 * 409: two or more services of the session could serve the request, of one
 * app or of several (each choice names its app in `provider`). Retry the
 * identical request with {@link SERVICE_ID_HEADER} set to one of the listed
 * `services[].id`.
 */
export interface MultipleServicesError {
  error: "multiple_services";
  message: string;
  services: GatewayServiceChoice[];
  header: string;
  example: string;
}

/** 404: the id sent in {@link SERVICE_ID_HEADER} names no service of the
 * session. It is stale or removed. Pick again from `services`. An empty list
 * means the session has no service for this host: send the request without
 * the header. */
export interface ServiceNotFoundError {
  error: "service_not_found";
  message: string;
  services: GatewayServiceChoice[];
  header: string;
}

/** 421: the request went to a host none of the session's services is bound
 * to. Send it to the bound host instead. */
export interface ServiceHostMismatchError {
  error: "service_host_mismatch";
  message: string;
  requested_host: string;
  provider: string;
  services: GatewayServiceChoice[];
  header: string;
}

/** 401: the provider rejected the service's saved login. `url`
 * reconnects it. */
export interface ServiceNeedsReconnectError {
  error: "service_needs_reconnect";
  message: string;
  provider: string;
  service_id: string;
  url: string;
}

/**
 * 401/403 (the upstream status is kept): the vault has a service for this
 * host, and the session was not given it. A person can add it on the
 * session's page, `url`.
 */
export interface NotInSessionError {
  error: "not_in_session";
  message: string;
  provider: string;
  service_id: string;
  url: string;
}

/** 401/403 (the upstream status is kept): the session lists a service for
 * this host, but the vault has set no permission for it, so the request went
 * out without its credential. Asking for the service again changes nothing:
 * a person sets what agents may do with it at `url`. */
export interface PermissionNotSetError {
  error: "permission_not_set";
  message: string;
  provider: string;
  service_id: string;
  url: string;
}

/** 401/403 (the upstream status is kept): the session lists a service for
 * this host, but the vault is set to never give it to agents, so the request
 * went out without its credential. Only a person can change that, at
 * `url`. */
export interface PermissionNeverError {
  error: "permission_never";
  message: string;
  provider: string;
  service_id: string;
  url: string;
}

/** 401/403 (the upstream status is kept): the session has a key for this
 * host, but its stored value could not be read, so the request went out
 * without it. `url` is where the value is entered again. */
export interface CredentialUnavailableError {
  error: "credential_unavailable";
  message: string;
  provider: string;
  service_id: string;
  url: string;
}

/**
 * 401/403 (the upstream status is kept): the vault has nothing for this
 * host. A person can add it: for a known app, `provider` names it and
 * `url` adds it. For any other host, `path` is set and `url` opens the new
 * key form.
 */
export interface NoServiceError {
  error: "no_service";
  message: string;
  hostname: string;
  provider?: string;
  path?: string;
  url?: string;
}

/** 403: a GitHub organization refused the service's token. */
export interface GithubOrgAccessRequiredError {
  error: "github_org_access_required";
  message: string;
  provider: string;
  org: string;
  reason: "approval_required" | "sso_required";
  url: string;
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
  url: string;
}

/** 403: nothing allowed the request under a deny-by-default posture. */
export interface BlockedByDefaultPolicyError {
  error: "blocked_by_default_policy";
  message: string;
  method: string;
  host: string;
  path: string;
  url: string;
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

/** 403: the path hides a `.` or `..` (next to an encoded slash, encoded
 * twice, or before a `;`), so services read it as different addresses.
 * Nothing was sent. Send it again with the full path written out. */
export interface UnclearPathRefusedError {
  error: "unclear_path_refused";
  message: string;
  method: string;
  path: string;
}

/** 429: a policy rule's rate limit was reached. Retry-After says when to
 * retry. The limit is counted for the vault, across its sessions, not for one
 * session. */
export interface RateLimitedError {
  error: "rate_limited";
  message: string;
  limit: number;
  window: string;
}

/**
 * 403: a person declined the request, or its approval expired.
 *
 * `url` is set on one answer only: a request that could not be kept waited on
 * its connection, and nobody answered in time. It was not refused, and
 * nothing was sent. Give your person `url`, the page where they answer, and
 * send the request again when they are ready: they answer while it waits.
 */
export interface ManualApprovalDeniedError {
  error: "manual_approval_denied";
  message: string;
  reason: "declined" | "expired";
  approval_id: string;
  url?: string;
}

/**
 * 403: the request needs a person's approval, and the gateway kept it.
 * Nothing was sent yet. Give your person `url`. They approve the request, or
 * the whole command it came from. Then collect the answer: send the very
 * same request again once they have approved, as an agent does by running
 * the same command again, or read the request's outcome by its id
 * (`GET /v2/agent-sessions/me/approvals/{id}`, which
 * `onecli approvals wait <approval_id>` calls). Do one or the other.
 * Sent before a person answers, the same request answers `approval_pending`
 * again at once, with the same `approval_id`: do not send it in a loop to
 * wait. A person can approve until `expires_at`.
 *
 * An outcome with the state `command_approved` means a person approved the
 * whole command. Nothing was sent: the agent runs the command again, and
 * that one run's requests to the service go through.
 *
 * A request the gateway could not keep (a body over 1 MiB, git, a model
 * provider) answers this too when a command run with `onecli exec` made it,
 * and `message` says so. Nothing of it is stored, so the gateway never sends
 * it and it has no answer to collect: a person approves the whole command or
 * denies, and the agent runs the command again. A request whose answer
 * carries a secret (GitHub's secret scanning alerts) does not: it still
 * waits on its connection.
 *
 * Once the request has its outcome, a read its service answered with a status
 * under 400, and whose answer's body was kept, gets that same answer each
 * time it is sent again, until the outcome is dropped: its outcome has
 * `readAgain: true`. A read is a GET or HEAD that only reads: the gateway
 * does not treat a GET that runs code or changes data as one. An answer
 * larger than 1 MiB, or one dropped because the organization's kept requests
 * were at their size limit, has no kept body: its outcome has
 * `readAgain: false`. Every other outcome is told once, and the request sent
 * again is then a new one.
 */
export interface ApprovalPendingError {
  error: "approval_pending";
  message: string;
  approval_id: string;
  /** The page where a person approves the session's waiting requests. */
  url: string;
  /** RFC 3339. */
  expires_at: string;
}

/** 429: the session, or its vault across its sessions, already has as many
 * requests waiting for approval as it may have. This one was not kept
 * and nothing was sent. A person answers the waiting ones at `url`. */
export interface TooManyPendingApprovalsError {
  error: "too_many_pending_approvals";
  message: string;
  url: string;
}

/** 403: a kept request was approved and sent, and no answer came back. It
 * may have run: check before sending it again. */
export interface ApprovalResultUnknownError {
  error: "approval_result_unknown";
  message: string;
  approval_id: string;
}

/** 403: a kept request was approved and sent, and the body of the service's
 * answer was not kept: it was larger than 1 MiB, or the organization's kept
 * requests were at their size limit. It ran: `status` is the service's own
 * status. To read an answer that was not kept, send the read with the request
 * header `X-OneCLI-Keep: false`: it is not kept, it waits on its connection,
 * and its answer comes back whole. For a request of a command run with
 * `onecli exec`, run the command again and ask the person to approve the
 * command. */
export interface ApprovalAnswerTooLargeError {
  error: "approval_answer_too_large";
  message: string;
  approval_id: string;
  status: number;
}

/** 403: the agent cancelled the kept request, or sent a call that replaced
 * it (`X-OneCLI-Replaces`), just as this connection was being answered.
 * Nothing was sent. Rare: at any other time a cancelled request sent again
 * is a new request, with a new `approval_id`. */
export interface ApprovalCancelledError {
  error: "approval_cancelled";
  message: string;
  approval_id: string;
}

/** 403: the request was approved, but while it waited the session lost the
 * service it uses, or the vault's permissions changed to refuse it. Nothing
 * was sent. Do not send it again on your own: run `onecli check` to see what
 * the call would do now, and tell your person. */
export interface ApprovalNoLongerValidError {
  error: "approval_no_longer_valid";
  message: string;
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

/** 502: a commit's body could not be read to add the agent's trailer (it is
 * over the size the gateway buffers), so nothing was sent. */
export interface CommitTrailerFailedError {
  error: "commit_trailer_failed";
  message: string;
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

/** 401/407: the session's token was sent in plain text to a gateway that
 * takes it over TLS only. Use the https proxy URL. */
export interface UseTlsError {
  error: "use_tls";
  message: string;
}

/** 401/407: no session token, or one that did not check out. A new
 * connection of a paused, ended or expired session reads the same. */
export interface UnauthenticatedError {
  error: "unauthenticated";
  message: string;
}

/** 401: a call inside a connection that was accepted, whose session has
 * since ended or run out. Nothing was sent, and the gateway closes the
 * connection. Do not retry with this token: start a new session. */
export interface SessionOverError {
  error: "session_over";
  message: string;
}

/** 401: a call that waited for approval, or one on a connection that was
 * open when the session was paused. Nothing was sent, and the gateway
 * closes the connection. Do not start a new session: the same token works
 * again when what started it, a person or an identity, can use the vault
 * again. */
export interface SessionPausedError {
  error: "session_paused";
  message: string;
}

/** 429: too many refused tokens from this address. Retry-After says when. */
export interface ThrottledError {
  error: "throttled";
  message: string;
}

/** 429: the organization has used its credits for this period. Nothing was
 * sent. `refills_on` is the day they refill, and a person can upgrade at
 * `upgrade_url`. */
export interface CreditsExhaustedError {
  error: "credits_exhausted";
  message: string;
  /** The period's credits. */
  limit: number;
  /** The first day of the next period. */
  refills_on: string;
  upgrade_url: string;
}

/** 403: the organization does not allow this app. Only an admin can change
 * that. Some gateways also say which call was blocked. */
export interface AppUnavailableError {
  error: "app_unavailable";
  message: string;
  provider?: string;
  method?: string;
  host?: string;
  path?: string;
}

/** 403: the call is outside what the session may reach on this service.
 * `allowed` lists what it may reach, when the gateway says. */
export interface ResourceAccessDeniedError {
  error: "resource_access_denied";
  message: string;
  allowed?: string[];
  /** The cause, in a few words. */
  detail?: string;
}

export type GatewayError =
  | MultipleServicesError
  | ServiceNotFoundError
  | ServiceHostMismatchError
  | ServiceNeedsReconnectError
  | NotInSessionError
  | PermissionNotSetError
  | PermissionNeverError
  | CredentialUnavailableError
  | NoServiceError
  | GithubOrgAccessRequiredError
  | CleartextRefusedError
  | BlockedByPolicyError
  | BlockedByDefaultPolicyError
  | MethodOverrideRefusedError
  | UnclearPathRefusedError
  | RateLimitedError
  | ManualApprovalDeniedError
  | ApprovalPendingError
  | TooManyPendingApprovalsError
  | ApprovalResultUnknownError
  | ApprovalAnswerTooLargeError
  | ApprovalCancelledError
  | ApprovalNoLongerValidError
  | GatewayRestartingError
  | ApprovalStoreUnavailableError
  | CommitTrailerFailedError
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
  | SessionOverError
  | SessionPausedError
  | ThrottledError
  | CreditsExhaustedError
  | AppUnavailableError
  | ResourceAccessDeniedError;

/** Every `error` code above. A new member of GatewayError fails to compile
 * until it is listed here. */
export const GATEWAY_ERROR_CODES = {
  multiple_services: true,
  service_not_found: true,
  service_host_mismatch: true,
  service_needs_reconnect: true,
  not_in_session: true,
  permission_not_set: true,
  permission_never: true,
  credential_unavailable: true,
  no_service: true,
  github_org_access_required: true,
  cleartext_refused: true,
  blocked_by_policy: true,
  blocked_by_default_policy: true,
  method_override_refused: true,
  unclear_path_refused: true,
  rate_limited: true,
  manual_approval_denied: true,
  approval_pending: true,
  too_many_pending_approvals: true,
  approval_result_unknown: true,
  approval_answer_too_large: true,
  approval_cancelled: true,
  approval_no_longer_valid: true,
  gateway_restarting: true,
  approval_store_unavailable: true,
  commit_trailer_failed: true,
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
  session_over: true,
  session_paused: true,
  throttled: true,
  credits_exhausted: true,
  app_unavailable: true,
  resource_access_denied: true,
} satisfies Record<GatewayError["error"], true>;

/**
 * Narrow an already-parsed response body to a typed gateway error, or `null`
 * when the body is not one (an ordinary provider error, a management-API
 * envelope, a non-object). A gateway body always has a string `message`, so
 * a provider body that only shares a code name, like `{ error: "rate_limited" }`,
 * is not taken for one.
 *
 * For a provider whose clients read errors in a format of their own (Google,
 * Stripe, Slack and others), the gateway answers in that format and puts its
 * own error under `onecli`. That is the one returned here. Slack's comes with
 * status 200, as every error of Slack's does, so there read the body whatever
 * the status.
 *
 * ```ts
 * const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me");
 * if (!res.ok) {
 *   const err = parseGatewayError(await res.json().catch(() => null));
 *   if (err?.error === "multiple_services") {
 *     // retry with { [SERVICE_ID_HEADER]: err.services[0].id }
 *   }
 * }
 * ```
 */
export const parseGatewayError = (body: unknown): GatewayError | null => {
  if (typeof body !== "object" || body === null) return null;
  const answer = "onecli" in body ? body.onecli : body;
  if (typeof answer !== "object" || answer === null) return null;
  const candidate = answer as { error?: unknown; message?: unknown };
  if (
    typeof candidate.error !== "string" ||
    typeof candidate.message !== "string" ||
    !Object.hasOwn(GATEWAY_ERROR_CODES, candidate.error)
  ) {
    return null;
  }
  return answer as GatewayError;
};
