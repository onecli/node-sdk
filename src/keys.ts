import { OneCLIError } from "./errors.js";

export const AGENT_PREFIX = "oc_agent_";
export const CONNECT_PREFIX = "oc_connect_";
export const MANAGING_PREFIX = "oc_key_";
/** The old agent token (decision 35). It reaches the gateway only. */
export const OLD_AGENT_PREFIX = "aoc_";

export type KeyKind = "managing" | "agent" | "connect" | "old-agent" | "none";

export const keyKind = (key: string): KeyKind => {
  if (key === "") return "none";
  if (key.startsWith(AGENT_PREFIX)) return "agent";
  if (key.startsWith(CONNECT_PREFIX)) return "connect";
  if (key.startsWith(OLD_AGENT_PREFIX)) return "old-agent";
  return "managing";
};

/** The owner part takes a managing key (or an older API key). Fails before any call. */
export const assertOwnerKey = (key: string): void => {
  const kind = keyKind(key);
  if (kind === "agent") {
    throw new OneCLIError(
      "This is an agent credential. Use OneCLI.agent() for the agent part. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
  if (kind === "connect") {
    throw new OneCLIError(
      "This is a vault's connect token. It is for the connect command in a sandbox. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
  if (kind === "old-agent") {
    throw new OneCLIError(
      "This is an old agent token. It works with the gateway only. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
};

/** The agent part takes an agent credential only. Fails before any call. */
export const assertAgentCredential = (credential: string): void => {
  if (credential === "") {
    throw new OneCLIError(
      "No agent credential: pass one to OneCLI.agent({ credential }) or set ONECLI_AGENT_CREDENTIAL.",
    );
  }
  if (keyKind(credential) !== "agent") {
    throw new OneCLIError(
      "OneCLI.agent() needs an agent credential (oc_agent_...). For a managing key use new OneCLI({ key }).",
    );
  }
  if (!/^[A-Za-z0-9_\-.]+$/.test(credential)) {
    throw new OneCLIError("The agent credential has characters a credential never has.");
  }
};
