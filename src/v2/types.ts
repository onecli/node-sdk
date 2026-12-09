// Public types for the /v2 surface. Every shape here is an alias of the
// generated `components["schemas"]` in ./openapi.ts, which is made from the
// server's openapi/v2.json (`pnpm gen:types`). Never edit openapi.ts by hand.
import type { components } from "./openapi.js";

type S = components["schemas"];

export type ApiErrorBody = S["Error"];
export type ApiErrorCode = S["Error"]["error"]["code"];
export type ApiErrorDetail = S["ErrorDetail"];

/** One page of a list. Pass `nextCursor` as `cursor` for the next page. */
export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

export interface PageOptions {
  /** Page size (server default 50). */
  limit?: number;
  /** The `nextCursor` of the previous page. */
  cursor?: string;
}

export type Health = S["Health"];

// Vaults
export type Vault = S["Vault"];
/** One of the people who can use a vault. */
export type VaultMember = S["VaultMember"];
export type VaultInput = S["VaultName"];
export interface ListVaultsOptions extends PageOptions {
  /** Find vaults by name. */
  q?: string;
}
/** A password manager paired with a vault. Its id is what `sourceIds` takes. */
export type Source = S["Source"];

// Services
export type Service = S["Service"];
export type ServiceDetails = S["ServiceDetails"];
export type ServiceKind = S["Service"]["kind"];
export type ServiceState = S["Service"]["state"];
export type PermissionSummary = S["PermissionSummary"];
export type CreateServiceInput = Exclude<S["ServiceCreate"], { kind: "app" }>;
export type CreateApiKeyInput = Extract<CreateServiceInput, { kind: "api_key" }>;
export type CreateLlmKeyInput = Extract<CreateServiceInput, { kind: "llm_key" }>;
export type UpdateServiceInput = S["ServiceUpdate"];
export type ServicePermissions = S["ServicePermissions"];
/** `tools` defaults to [] on the server. */
export type ServicePermissionsInput = Omit<S["ServicePermissionsWrite"], "tools"> &
  Partial<Pick<S["ServicePermissionsWrite"], "tools">>;
export type PermissionLevel = NonNullable<S["ServicePermissions"]["service"]>;
export type ToolPermission = S["ToolPermission"];
export type ServiceVersion = S["ServiceVersion"];
export type ServiceVersionRestored = S["ServiceVersionRestored"];
export interface ListServicesOptions extends PageOptions {
  /** true: list deleted services (restorable for 30 days) instead of live ones. */
  deleted?: boolean;
}

// Agent sessions (owner view)
/** A session as the list shows it: how many services, not which. */
export type AgentSessionSummary = S["AgentSessionSummary"];
/** One session with the services it may use. Never its token. */
export type AgentSessionDetails = S["AgentSession"];
/**
 * live: its token works. paused: it is not over, but its token does not work
 * now, because its starter can no longer use this vault: a person taken off
 * it, or an identity that is paused. It works again by itself when the
 * starter can, and until then it can still be renamed, changed and ended. expired: its end date has passed. ended:
 * someone ended it, its key was revoked, or its identity was deleted.
 */
export type AgentSessionStatus = S["AgentSession"]["status"];
/** One thing a session may use: a service of its vault, or a paired password manager. */
export type AgentSessionService = S["AgentSessionService"];
/** Who or what started the session, and through what. `identity` is set when `via` is `identity`. */
export type AgentSessionStartedBy = S["AgentSessionStartedBy"];
/** The session's vault, as the session list shows it. */
export type AgentSessionVault = S["AgentSession"]["vault"];
export type SessionGateway = S["AgentSessionGateway"];
/** A session as the start call answers it, with its token shown once. */
export type StartedAgentSession = S["StartedAgentSession"];
/**
 * Words that describe the agent that uses a session. They show in the
 * dashboard and in the activity list. None of them decides what the session
 * may use: its services do.
 */
export interface AgentSessionLabels {
  /** 1 to 64 characters. Unset: the server picks a name. */
  name?: string;
  /** What the agent runs on: a short label in small letters, such as `docker`. */
  runtime?: string;
  /** Where the agent runs: a short label in small letters, such as `e2b`. */
  provider?: string;
  /** Which agent it is: a short label in small letters, such as `claude` or `codex`. */
  kind?: string;
}
/** The vault the session is on, by id or by name. One session, one vault. */
export type AgentSessionVaultChoice =
  | {
      vaultId: string;
      vaultName?: never;
    }
  | {
      /** The vault's name. The server refuses a name that two of your vaults have. */
      vaultName: string;
      vaultId?: never;
    };
/**
 * How long the session runs: at most one of the three. With none, it stops
 * by itself after one hour.
 */
export type AgentSessionLifetime =
  | {
      /**
       * Seconds until the session stops by itself: a whole number from 300
       * (5 minutes) to 7776000 (90 days). Set it above your longest run.
       */
      ttlSeconds?: number;
      expiresAt?: never;
      noExpiry?: never;
    }
  | {
      /**
       * The moment the session stops by itself: at least 5 minutes and at
       * most 90 days ahead. A Date or an ISO 8601 string.
       */
      expiresAt: Date | string;
      ttlSeconds?: never;
      noExpiry?: never;
    }
  | {
      /** true: the session runs until someone ends it. */
      noExpiry: true;
      ttlSeconds?: never;
      expiresAt?: never;
    };
/**
 * The services a session may use: their ids, or `"all"` for every service
 * the vault has now. `"all"` never takes a source, and a service added to
 * the vault later is not in the session.
 */
export type AgentSessionServices = "all" | string[];
/** No vault named: the session starts on the one vault of a vault's identity. */
export interface AgentSessionOwnVault {
  vaultId?: never;
  vaultName?: never;
}
type StartAgentSessionOn<VaultChoice> = AgentSessionLabels &
  VaultChoice &
  AgentSessionLifetime & {
    /** Required. There is no default: a session uses what you name here. */
    services: AgentSessionServices;
    /** The vault's paired password managers the session may read from, by id. Unset: none. */
    sourceIds?: string[];
    /**
     * The folder in the sandbox where the setup command puts the certificate
     * files. Default `/tmp/onecli`. An absolute path.
     */
    home?: string;
  };
export type StartAgentSessionInput = StartAgentSessionOn<AgentSessionVaultChoice>;
/**
 * A start by the identity part. A vault's identity may leave the vault out:
 * it has one. A computer names one of its person's vaults.
 */
export type IdentityStartAgentSessionInput = StartAgentSessionOn<AgentSessionVaultChoice | AgentSessionOwnVault>;
/** A new end for a live session, counted from now: exactly one of the three. */
export type ExtendAgentSessionInput =
  | { ttlSeconds: number; expiresAt?: never; noExpiry?: never }
  | { expiresAt: Date | string; ttlSeconds?: never; noExpiry?: never }
  | { noExpiry: true; ttlSeconds?: never; expiresAt?: never };
export interface ListAgentSessionsOptions extends PageOptions {
  /** Only sessions on this vault. */
  vault?: string;
  /** Only sessions whose name contains this, in any case. 1 to 100 characters. */
  q?: string;
  /** Only the sessions that were given this service or this source, by its id. */
  service?: string;
  /** live: only sessions that are not over, live or paused. ended: only sessions that are over, ended or expired. */
  status?: "live" | "ended";
  /** Only the sessions this identity started, by its id. One you cannot reach answers 404. */
  identity?: string;
}
/**
 * What an agent session request says about the agent. These are words only:
 * the person who approves it picks the vault, the services and the end.
 */
export type RequestSessionInput = Pick<AgentSessionLabels, "name" | "runtime" | "kind"> & {
  /**
   * The folder in the sandbox where the setup command puts the certificate
   * files. Default `/tmp/onecli`. An absolute path.
   */
  home?: string;
};

// Access requests
/** A live session asks a person for one more service, or for more time. */
export type AccessRequest = S["AccessRequest"];
export type AccessRequestKind = AccessRequest["kind"];
export type AccessRequestStatus = AccessRequest["status"];
/** What a session asks for: one more service, or more time. Never both. */
export type AccessRequestAsk =
  | {
      /** The id of a service of the vault, an app's id (`github`), or a host (`api.example.com`). */
      service: string;
      moreSeconds?: never;
      /** Why, for the person who answers. At most 500 characters. */
      reason?: string;
    }
  | {
      /** How much longer the session asks to run, in seconds. */
      moreSeconds: number;
      service?: never;
      /** Why, for the person who answers. At most 500 characters. */
      reason?: string;
    };
export interface ListAccessRequestsOptions extends PageOptions {
  /** Only requests on this vault. */
  vault?: string;
  /** Only what this agent session asked for. */
  session?: string;
  /** Only requests in this state. `pending`: the ones that wait for an answer. Left out: every state. */
  status?: AccessRequest["status"];
}
export interface AllowAccessRequestInput {
  /** For a request that named what the vault lacked (`wanted`): the service you added for it. */
  serviceId?: string;
}

// Approvals
export type Approval = S["Approval"];
export type ApprovalDecision = S["ApprovalDecision"]["decision"];
export type ApprovalDecided = S["ApprovalDecided"];
export interface ApprovalList {
  data: Approval[];
  /** true: you can use more vaults than one call reads. Name a vault to read it. */
  truncated: boolean;
}

// Keys
export type Key = S["Key"];

// Identities and their auth keys
/**
 * Something that starts agent sessions with an auth key and can do nothing
 * else. `kind: "vault"`: it belongs to one vault and reaches that vault.
 * `kind: "computer"`: a person's computer, made by `onecli login`, which
 * reaches the vaults its person can use.
 */
export type Identity = S["Identity"];
export type IdentityKind = Identity["kind"];
export type IdentityInput = S["CreateIdentity"];
/** Any of a new name, a new description, and `paused`. */
export type IdentityUpdate = S["UpdateIdentity"];
export interface ListIdentitiesOptions extends PageOptions {
  /**
   * vault (the default): the identities that belong to the vault. computer:
   * the computers of the people who can use the vault.
   */
  kind?: IdentityKind;
}
/** An auth key as the lists show it. Never the key itself. */
export type AuthKey = S["AuthKey"];
export type AuthKeyInput = S["CreateAuthKey"];
/** An auth key as the create call answers it, with the key shown once. */
export type NewAuthKey = S["CreatedAuthKey"];
/** What the identity part reads about itself: its identity, its organization and the auth key that called. */
export type IdentitySelf = S["OwnIdentity"];

// Organization rules
export type OrgRule = S["OrgRule"];
export type OrgRuleCreate = S["OrgRuleCreate"];
export type OrgRuleUpdate = S["OrgRuleUpdate"];

// Activity and usage
export type Activity = S["Activity"];
export type ActivityResult = NonNullable<Activity["result"]>;
export interface ListActivityOptions extends PageOptions {
  vault?: string;
  /** Only the requests one agent session made, by its id. */
  session?: string;
  result?: ActivityResult;
  /** At or after this. A Date or an ISO 8601 string. */
  from?: Date | string;
  /** At or before this. A Date or an ISO 8601 string. */
  to?: Date | string;
}
export type Usage = S["Usage"];
export interface UsageOptions {
  /** 4, 14 or 30, today included. Server default 30. */
  days?: 4 | 14 | 30;
  vault?: string;
  /** Only the requests one agent session made, by its id. */
  session?: string;
}

// The session's own part
export type AgentSessionSelf = S["AgentSessionSelf"];
/** A service as the session that may use it sees it. Never a value. */
export type OwnService = S["AgentSessionOwnService"];
export type SessionCheck = S["AgentSessionCheck"];
export type SessionCheckUnknown = S["AgentSessionCheckUnknown"];
export type SessionCheckDecision = SessionCheck["decision"] | SessionCheckUnknown["decision"];
