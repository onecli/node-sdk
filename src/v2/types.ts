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
/** A secret manager connected to a vault. Never its token or pairing code. */
export type Source = S["Source"];
/** A source with whether it works now. */
export type SourceDetails = S["SourceDetails"];
/** Whether a source works now, and why not. */
export type SourceLive = S["SourceLive"];
/** The secret managers a source can be: `onepassword` or `bitwarden`. */
export type SourceProvider = S["ConnectSourceBody"]["provider"];
/**
 * What `vaults.connectSource` takes: a 1Password service account token, or
 * the pairing code `aac listen --psk` prints for Bitwarden. Sent once, never
 * shown again.
 */
export type ConnectSourceInput = S["ConnectSourceBody"];
/** A folder, an item or a field of a source. Names only, never a value. */
export type SourceEntry = S["SourceEntry"];
export interface ListSourceEntriesOptions extends PageOptions {
  /** An entry's `id`: list what is under it. Unset: the top level. */
  parent?: string;
  /** Browse sources: names that contain it. Search sources (Bitwarden): the website, required. */
  search?: string;
}
/** The answer of a check that found the item. Any other result is an error. */
export type SourceCheck = S["SourceCheck"];
/** Where a key reads its value: an item in a source of its vault. null: a value kept here, or an app. */
export type KeySource = S["KeySource"];
/** What a key write takes to read its value from a source instead of a value. */
export type KeySourceInput = NonNullable<S["ReplaceServiceValue"]["source"]>;
/** Exactly one of a value kept here and an item in a source. The server refuses both or neither. */
export type ServiceValueInput = { value: string; source?: never } | { source: KeySourceInput; value?: never };
/** A generated key body with its optional value and source made exactly one of the two. */
type WithValueOrSource<T> = T extends unknown ? Omit<T, "value" | "source"> & ServiceValueInput : never;

// Services
export type Service = S["Service"];
export type ServiceDetails = S["ServiceDetails"];
export type ServiceKind = S["Service"]["kind"];
export type ServiceState = S["Service"]["state"];
export type PermissionSummary = S["PermissionSummary"];
/** An API key or an LLM key, with exactly one of `value` and `source`. */
export type CreateServiceInput = WithValueOrSource<Exclude<S["ServiceCreate"], { kind: "app" }>>;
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
  /** Only keys that read their value from this secret manager. */
  source?: SourceProvider;
}

// Agent sessions (owner view)
/** A session as the list shows it: how many services, not which. */
export type AgentSessionSummary = S["AgentSessionSummary"];
/** One session with the services it may use. Never its token. */
export type AgentSessionDetails = S["AgentSession"];
/**
 * live: its token works. paused: it is not over, but its token does not work
 * now, because its starter can no longer use this vault: a person taken off
 * it, or a machine that is paused. It works again by itself when the
 * starter can, and until then it can still be renamed, changed and ended. expired: its end date has passed. ended:
 * someone ended it, its key was revoked, its machine was deleted, or its device was signed out.
 */
export type AgentSessionStatus = S["AgentSession"]["status"];
/** One service a session may use. */
export type AgentSessionService = S["AgentSessionService"];
/**
 * Who or what started the session, and through what. `identity` is set when
 * `via` is `identity`, and `mcpApp` when it is `mcp`: the chat app a person
 * connected over MCP.
 */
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
 * the vault has now. A service added to the vault later is not in the session.
 */
export type AgentSessionServices = "all" | string[];
/** No vault named: the session starts on a machine's one vault. */
export interface AgentSessionOwnVault {
  vaultId?: never;
  vaultName?: never;
}
type StartAgentSessionOn<VaultChoice> = AgentSessionLabels &
  VaultChoice &
  AgentSessionLifetime & {
    /** Required. There is no default: a session uses what you name here. */
    services: AgentSessionServices;
    /**
     * The folder in the sandbox where the setup command puts the certificate
     * files. Default `/tmp/onecli`. An absolute path.
     */
    home?: string;
  };
export type StartAgentSessionInput = StartAgentSessionOn<AgentSessionVaultChoice>;
/**
 * A start by the identity part. A machine may leave the vault out: it has
 * one. A device names one of its person's vaults.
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
  /** Only the sessions that were given this service, by its id. */
  service?: string;
  /** live: only sessions that are not over, live or paused. ended: only sessions that are over, ended or expired. */
  status?: "live" | "ended";
  /** Only the sessions this identity started, by its id. One you cannot reach answers 404. */
  identity?: string;
}

// Sign-ups
/**
 * What `OneCLI.signup` takes. `computer` is required: `person` when you work
 * for a person at their computer (the key is a device key), `agent` when you
 * run on your own (the key is a machine's auth key).
 */
export type SignupInput = S["StartSignup"];
/** The server's answer to a sign-up, key included. `OneCLI.signup` answers it as a `StartedSignup`. */
export type StartedSignupAnswer = S["StartedSignup"];
/** A sign-up as its own key reads it. */
export type Signup = S["Signup"];
/** One service a sign-up asked for, asked or connected. */
export type SignupService = S["SignupService"];
/** A service name a sign-up gave that is neither an app of the catalogue nor a host. */
export type SignupUnknownService = S["SignupUnknownService"];
/** What a sign-up's key belongs to now: a `device` or a `machine`. */
export type SignupIdentity = S["SignupIdentity"];
/** The server's answer to `POST /v2/signups/me/key`. `signups.replaceKey()` answers it as a `SignupKey`. */
export type SignupKeyAnswer = S["SignupKey"];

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

// Machine identities and their auth keys
/**
 * A machine identity: it belongs to one vault, reaches that vault and starts
 * agent sessions there with an auth key. It can do nothing else.
 */
export type Machine = S["Machine"];
export type MachineInput = S["CreateMachine"];
/** Any of a new name, a new description, and `paused`. */
export type MachineUpdate = S["UpdateMachine"];
/** An auth key as the lists show it. Never the key itself. */
export type AuthKey = S["AuthKey"];
export type AuthKeyInput = S["CreateAuthKey"];
/** An auth key as the create call answers it, with the key shown once. */
export type NewAuthKey = S["CreatedAuthKey"];
/**
 * What the identity part reads about itself: its identity (a `machine` or a
 * `device`), its organization and the key that called.
 */
export type IdentitySelf = S["OwnIdentity"];
/** `machine`: a vault's machine identity. `device`: a person's device, signed in by `onecli login`. */
export type IdentityKind = IdentitySelf["identity"]["kind"];

// Organization rules
export type OrgRule = S["OrgRule"];
export type OrgRuleCreate = S["OrgRuleCreate"];
export type OrgRuleUpdate = S["OrgRuleUpdate"];

// The chat apps that may connect over MCP
/** A chat app, with whether it may connect to the organization's vaults. */
export type OrgMcpApp = S["OrgMcpApp"];
/** The known chat apps, and `other` for every app OneCLI does not know. */
export type OrgMcpAppId = OrgMcpApp["id"];
/** An app after its switch changed, with how many agent sessions that ended. */
export type OrgMcpAppChange = S["OrgMcpAppChange"];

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
/** What `check` sends: a call you plan, or a service you need. */
export type SessionCheckRequest = S["AgentSessionCheckRequest"];
export type SessionCheckCall = S["AgentSessionCheckCall"];
export type SessionCheckService = S["AgentSessionCheckService"];
export type SessionCheckDecision = SessionCheck["decision"] | SessionCheckUnknown["decision"];
/** The app a check is for, when known. */
export type SessionCheckApp = NonNullable<SessionCheck["app"]>;
/** What `requestService` answers: ready, or the one line to send your person. */
export interface ServiceRequest {
  /** true: the session may use it now (a call may still wait on a person's approval). */
  ready: boolean;
  /** The link your person opens to add it. null: nothing for a person to do, or the server could not tell. */
  url: string | null;
  app: SessionCheckApp | null;
  /** `Tap to add <app>: <url>` when not ready and there is a link. Send it to your person as it is. null otherwise. */
  line: string | null;
}
