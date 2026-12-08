export { OneCLI, OneCLIAgentSession } from "./client.js";
export type {
  AccessRequestWaitOptions,
  OneCLIOptions,
  OneCLIAgentSessionOptions,
  SandboxOptions,
  TransportOptions,
} from "./client.js";
import type * as owner from "./owner.js";

// The groups of the owner part are made by `new OneCLI()` only, so each is
// exported as a type: to name one, not to construct one. An alias, because a
// class that is re-exported as a type still reads as a value in the built
// declaration file.
export type AccessRequests = owner.AccessRequests;
export type Activities = owner.Activities;
export type AgentSessions = owner.AgentSessions;
export type Approvals = owner.Approvals;
export type Keys = owner.Keys;
export type OrgRules = owner.OrgRules;
export type Services = owner.Services;
export type Vaults = owner.Vaults;
export type { DeleteServiceOptions, IdempotentOptions, VersionOptions } from "./owner.js";
export { AgentSession } from "./agent-session.js";
export { SandboxSession } from "./sandbox-session.js";
export { AgentSessionRequest } from "./agent-session-request.js";
export type { AgentSessionRequestWaitOptions } from "./agent-session-request.js";
export type { RequestOptions, ResponseInfo } from "./http.js";
export { OneCLIError, OneCLIRequestError, OneCLIApiError } from "./errors.js";
export { CLIENT_HEADER, SDK_VERSION } from "./http.js";
export { TOKEN_PREFIXES } from "./token-prefixes.js";

export type * from "./v2/types.js";

export { SERVICE_ID_HEADER, SERVICES_HEADER, parseGatewayError } from "./gateway/types.js";
export type {
  AppUnavailableError,
  ApprovalStoreUnavailableError,
  BadGatewayError,
  BlockedByDefaultPolicyError,
  BlockedByPolicyError,
  CleartextRefusedError,
  CommitTrailerFailedError,
  CredentialUnavailableError,
  CreditsExhaustedError,
  DestinationLookupTimeoutError,
  DestinationNotAllowedError,
  GatewayError,
  GatewayRestartingError,
  GatewayServiceChoice,
  GithubOrgAccessRequiredError,
  InvalidProxyTargetError,
  ManualApprovalDeniedError,
  ApprovalNoLongerValidError,
  MethodOverrideRefusedError,
  MultipleServicesError,
  NoServiceError,
  NotInSessionError,
  PermissionNeverError,
  PermissionNotSetError,
  ProxyNotServedError,
  RateLimitedError,
  ResolutionFailedError,
  ResourceAccessDeniedError,
  ServiceHostMismatchError,
  ServiceNeedsReconnectError,
  ServiceNotFoundError,
  ThrottledError,
  UnauthenticatedError,
  SessionOverError,
  SessionPausedError,
  UpstreamTimeoutError,
  UpstreamUnreachableError,
  UseTlsError,
} from "./gateway/types.js";
