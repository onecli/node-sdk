// Public types for the /v2 surface. Every shape here is an alias of the
// generated `components["schemas"]` in ./openapi.ts, which is made from the
// server's openapi/v2.json (`pnpm gen:types`). Never edit openapi.ts by hand.
import type { components, paths } from "./openapi.js";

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
/** @deprecated The API answers a plain Vault now. */
export type VaultDetail = Vault;
/** One of the people who can use a vault. */
export type VaultMember = S["VaultMember"];
export type VaultInput = S["VaultName"];
export type ConnectToken = S["ConnectToken"];
export type CreatedConnectToken = S["CreatedConnectToken"];
/** A connect token that connects one agent and then stops. Never the token itself. */
export type OneUseConnectToken = S["OneUseConnectToken"];
/** A one-use connect token as the create call answers it, with the token shown once. */
export type CreatedOneUseConnectToken = S["CreatedOneUseConnectToken"];
/** `expiresInMinutes` defaults to 15 on the server. */
export type CreateOneUseConnectTokenInput = Omit<S["CreateOneUseConnectToken"], "expiresInMinutes"> &
  Partial<Pick<S["CreateOneUseConnectToken"], "expiresInMinutes">>;
export interface ListVaultsOptions extends PageOptions {
  /** Find vaults by name. */
  q?: string;
}

// Items
export type Item = S["Item"];
export type ItemDetails = S["ItemDetails"];
export type ItemKind = S["Item"]["kind"];
export type ItemState = S["Item"]["state"];
export type PermissionSummary = S["PermissionSummary"];
export type CreateItemInput = Exclude<S["ItemCreate"], { kind: "app" }>;
export type CreateApiKeyInput = Extract<CreateItemInput, { kind: "api_key" }>;
export type CreateLlmKeyInput = Extract<CreateItemInput, { kind: "llm_key" }>;
export type UpdateItemInput = S["ItemUpdate"];
export type ItemPermissions = S["ItemPermissions"];
/** `tools` defaults to [] on the server. */
export type ItemPermissionsInput = Omit<S["ItemPermissionsWrite"], "tools"> &
  Partial<Pick<S["ItemPermissionsWrite"], "tools">>;
export type PermissionLevel = NonNullable<S["ItemPermissions"]["item"]>;
export type ToolPermission = S["ToolPermission"];
export type ItemVersion = S["ItemVersion"];
export type ItemVersionRestored = S["ItemVersionRestored"];
export interface ListItemsOptions extends PageOptions {
  /** true: list deleted items (restorable for 30 days) instead of live ones. */
  deleted?: boolean;
}

// Agents (owner view)
export type Agent = S["Agent"];
export type AgentStatus = S["Agent"]["status"];
export type AgentRuntime = NonNullable<S["CreateAgent"]["runtime"]>;
export type AgentGateway = S["AgentGateway"];
/** The agent's vault, as the agent list shows it. */
export type AgentVault = S["AgentVault"];
/** Who made the agent. */
export type AgentCreatedBy = S["AgentCreatedBy"];
/** An agent as the create call answers it, with its credential shown once. */
export type CreatedAgent = S["CreatedAgent"];
/**
 * Words that describe a new agent. They show in the dashboard and in the
 * activity list. None of them decides what the agent may do: its vault does.
 */
export interface AgentLabels {
  /** 1 to 64 characters. Unset: the agent is named after `host`, or the server picks a name. */
  name?: string;
  /** What the agent runs on. Server default: linux. */
  runtime?: AgentRuntime;
  /** The machine's host name, 1 to 64 characters. */
  host?: string;
  /** Where the agent runs: a short label in small letters, such as `e2b`. */
  provider?: string;
  /** Which agent it is: a short label in small letters, such as `claude` or `codex`. */
  kind?: string;
}
/** The vault the agent draws from, by id or by its exact name. One agent, one vault. */
export type AgentVaultChoice =
  | {
      vaultId: string;
      vaultName?: never;
    }
  | {
      /** The vault's exact name. An error when no vault or more than one has it. */
      vaultName: string;
      vaultId?: never;
    };
/**
 * How long the agent lives: at most one of the three. With none, the agent
 * stops by itself after one hour.
 */
export type AgentLifetime =
  | {
      /**
       * Seconds until the credential stops by itself, give or take a few: a
       * whole number from 300 (5 minutes) to 7776000 (90 days). Set it above
       * your longest run.
       */
      ttlSeconds?: number;
      expiresAt?: never;
      noExpiry?: never;
    }
  | {
      /**
       * The moment the credential stops by itself: at least 5 minutes and at
       * most 90 days ahead. A Date or an ISO 8601 string.
       */
      expiresAt: Date | string;
      ttlSeconds?: never;
      noExpiry?: never;
    }
  | {
      /** true: the agent lives until it is disconnected. */
      noExpiry: boolean;
      ttlSeconds?: never;
      expiresAt?: never;
    };
export type CreateAgentInput = AgentLabels &
  AgentVaultChoice &
  AgentLifetime & {
    /**
     * The folder in the sandbox where the setup command puts the certificate
     * files. Default `/tmp/onecli`. An absolute path.
     */
    home?: string;
  };
/**
 * What an agent sign-up says about the agent. These are words only: the
 * person who approves the sign-up picks the vault.
 */
export type StartAgentSignupInput = Pick<AgentLabels, "name" | "runtime" | "kind"> & {
  /**
   * The folder in the sandbox where the setup command puts the certificate
   * files. Default `/tmp/onecli`. An absolute path.
   */
  home?: string;
};
/** An agent the place already held, answered with no credential. */
export type KeptAgent = S["KeptAgent"];
/** Options for a place that may already hold an agent's credential. */
export interface HeldCredentialOptions {
  /** The agent credential this place holds. On the same vault, that agent is answered and nothing is made. */
  heldCredential?: string;
  /** With `heldCredential` on another vault: disconnect that agent and connect a new one here. */
  replace?: boolean;
}
export interface ConnectAgentInput extends HeldCredentialOptions {
  name?: string;
  runtime?: AgentRuntime;
  expiresAt?: Date | string;
}
export interface ListAgentsOptions extends PageOptions {
  /** Only agents on this vault. */
  vault?: string;
  /** Find agents by name. */
  q?: string;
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

// Organization rules
export type OrgRule = S["OrgRule"];
export type OrgRuleCreate = S["OrgRuleCreate"];
export type OrgRuleUpdate = S["OrgRuleUpdate"];

// Activity and usage
export type Activity = S["Activity"];
export type ActivityResult = NonNullable<Activity["result"]>;
export interface ListActivityOptions extends PageOptions {
  vault?: string;
  agent?: string;
  result?: ActivityResult;
  /** At or after this. A Date or an ISO 8601 string. */
  from?: Date | string;
  /** At or before this. A Date or an ISO 8601 string. */
  to?: Date | string;
}
export type Usage = S["Usage"];
export interface UsageOptions {
  /** 4 or 30, today included. Server default 30. */
  days?: 4 | 30;
  vault?: string;
  agent?: string;
}

// Agent part
export type AgentSelf = S["AgentSelf"];
export type AgentItem = S["AgentItem"];
export type AgentCheck = S["AgentCheck"];
export type AgentCheckUnknown = S["AgentCheckUnknown"];
export type AgentCheckDecision = AgentCheck["decision"] | AgentCheckUnknown["decision"];
/** What `agent.request(service)` gives: a link for the agent's person. */
export interface AgentItemRequest {
  service: string;
  vaultId: string;
  /**
   * The dashboard path. For an app id (no dot, like `github`): the app's
   * connect step in the agent's vault, naming the agent. For a host: the vault.
   */
  path: string;
  /** The full link, or null when the dashboard's address is not known. */
  url: string | null;
  /** A line to show the person. */
  message: string;
}

/** The route map, for callers who want to type their own extra calls. */
export type V2Paths = paths;
