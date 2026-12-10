import { OneCLIError } from "./errors.js";
import { TOKEN_CHARS, tokenKind } from "./token-prefixes.js";

const TOKEN_RE = new RegExp(`^[${TOKEN_CHARS}]+$`);

/**
 * A key or token is text. The types say so, a caller with no type checker
 * may not: a file read as bytes, a number. The value is never in the message.
 */
const assertText = (value: unknown, option: string): void => {
  if (typeof value !== "string") {
    throw new OneCLIError(`${option} must be a string, not ${typeof value}.`);
  }
};

/**
 * The owner part takes a managing key. A device key (`oc_device_...`) is let
 * through too: one that may manage acts as its person. Fails before any call.
 */
export const assertOwnerKey = (key: string): void => {
  assertText(key, "key");
  const kind = tokenKind(key);
  if (kind === "session") {
    throw new OneCLIError(
      "This is an agent session's token. Use OneCLI.agentSession() for the session's own part. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
  if (kind === "authKey") {
    throw new OneCLIError(
      "This is a machine's auth key. Use OneCLI.identity() for the identity part. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
  if (kind === "poll" || kind === "directorySync") {
    throw new OneCLIError(
      "This token is not a key. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
};

/** The session's own part takes a session's token only. Fails before any call. */
export const assertSessionToken = (token: string): void => {
  assertText(token, "token");
  if (token.trim() === "") {
    throw new OneCLIError(
      "No agent session token: pass one to OneCLI.agentSession({ token }) or set ONECLI_AGENT_TOKEN.",
    );
  }
  if (tokenKind(token) !== "session") {
    throw new OneCLIError(
      "OneCLI.agentSession() needs an agent session's token (oc_agent_...). For a managing key use new OneCLI({ key }).",
    );
  }
  if (!TOKEN_RE.test(token)) {
    throw new OneCLIError("The agent session token has characters a token never has.");
  }
};

/**
 * The identity part takes a machine identity's auth key (`oc_auth_...`) or a
 * device key (`oc_device_...`). Fails before any call.
 */
export const assertAuthKey = (authKey: string): void => {
  assertText(authKey, "authKey");
  if (authKey.trim() === "") {
    throw new OneCLIError("No auth key: pass one to OneCLI.identity({ authKey }) or set ONECLI_AUTH_KEY.");
  }
  const kind = tokenKind(authKey);
  if (kind === "session") {
    throw new OneCLIError(
      "This is an agent session's token. Use OneCLI.agentSession() for the session's own part. OneCLI.identity({ authKey }) needs a machine's auth key (oc_auth_...) or a device key (oc_device_...).",
    );
  }
  if (kind !== "authKey" && kind !== "device") {
    throw new OneCLIError(
      "OneCLI.identity() needs a machine's auth key (oc_auth_...) or a device key (oc_device_...). For a managing key use new OneCLI({ key }).",
    );
  }
  if (!TOKEN_RE.test(authKey)) {
    throw new OneCLIError("The key has characters a key never has.");
  }
};
