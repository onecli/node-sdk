import { OneCLIError } from "./errors.js";
import { TOKEN_CHARS, tokenKind } from "./token-prefixes.js";

const TOKEN_RE = new RegExp(`^[${TOKEN_CHARS}]+$`);

/** The owner part takes a managing key. Fails before any call. */
export const assertOwnerKey = (key: string): void => {
  const kind = tokenKind(key);
  if (kind === "session") {
    throw new OneCLIError(
      "This is an agent session's token. Use OneCLI.agentSession() for the session's own part. new OneCLI({ key }) needs a managing key (oc_key_...).",
    );
  }
  if (kind === "authKey") {
    throw new OneCLIError(
      "This is an identity's auth key. Use OneCLI.identity() for the identity part. new OneCLI({ key }) needs a managing key (oc_key_...).",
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

/** The identity part takes an identity's auth key only. Fails before any call. */
export const assertAuthKey = (authKey: string): void => {
  if (authKey.trim() === "") {
    throw new OneCLIError("No auth key: pass one to OneCLI.identity({ authKey }) or set ONECLI_AUTH_KEY.");
  }
  const kind = tokenKind(authKey);
  if (kind === "session") {
    throw new OneCLIError(
      "This is an agent session's token. Use OneCLI.agentSession() for the session's own part. OneCLI.identity({ authKey }) needs an identity's auth key (oc_auth_...).",
    );
  }
  if (kind !== "authKey") {
    throw new OneCLIError(
      "OneCLI.identity() needs an identity's auth key (oc_auth_...). For a managing key use new OneCLI({ key }).",
    );
  }
  if (!TOKEN_RE.test(authKey)) {
    throw new OneCLIError("The auth key has characters a key never has.");
  }
};
