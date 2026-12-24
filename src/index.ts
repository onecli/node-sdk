export { OneCLI, OneCLIAgentSession, OneCLIIdentity } from "./client.js";
export type {
  OneCLIOptions,
  OneCLIAgentSessionOptions,
  OneCLIIdentityOptions,
  SandboxOptions,
  CheckOptions,
  CheckServiceTarget,
  SignupOptions,
  TransportOptions,
} from "./client.js";
import type * as owner from "./owner.js";
import type * as signup from "./signup.js";
import type { IdentityStartAgentSessionInput, StartAgentSessionInput } from "./v2/types.js";

// The groups of the owner part and of the identity part are made by
// `new OneCLI()` and `OneCLI.identity()` only, so each is exported as a
// type: to name one, not to construct one. An alias, because a class that is
// re-exported as a type still reads as a value in the built declaration file.
export type Activities = owner.Activities;
export type AgentSessions<Start extends IdentityStartAgentSessionInput = StartAgentSessionInput> =
  owner.AgentSessions<Start>;
export type Approvals = owner.Approvals;
export type AuthKeys = owner.AuthKeys;
export type Machines = owner.Machines;
export type Keys = owner.Keys;
export type OrgMcpApps = owner.OrgMcpApps;
export type OrgRules = owner.OrgRules;
export type ServiceReads = owner.ServiceReads;
export type Services = owner.Services;
export type Signups = signup.Signups;
export type Sources = owner.Sources;
export type VaultReads = owner.VaultReads;
export type Vaults = owner.Vaults;
export type {
  DeleteServiceOptions,
  IdempotentOptions,
  RevokeAuthKeyOptions,
  RevokeKeyOptions,
  VersionOptions,
} from "./owner.js";
export { AgentSession } from "./agent-session.js";
export { CreatedAuthKey } from "./auth-key.js";
export { SandboxSession } from "./sandbox-session.js";
export { SignupKey, StartedSignup } from "./signup.js";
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
  ApprovalPendingError,
  TooManyPendingApprovalsError,
  ApprovalResultUnknownError,
  ApprovalAnswerTooLargeError,
  ApprovalCancelledError,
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
  UnclearPathRefusedError,
  SessionOverError,
  SessionPausedError,
  UpstreamTimeoutError,
  UpstreamUnreachableError,
  UseTlsError,
} from "./gateway/types.js";
