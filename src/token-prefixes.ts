/**
 * The kinds of token the three parts tell apart, in one place. A key with
 * another shape is none of them and goes to the server as a managing key.
 * A test holds this list against every prefix openapi/v2.json names, and
 * checks that `redact` hides each one.
 */
export const TOKEN_PREFIXES = {
  /** A managing key. */
  managing: "oc_key_",
  /** A machine identity's auth key. */
  authKey: "oc_auth_",
  /** A device key, made by `onecli login`. */
  device: "oc_device_",
  /** An agent session's token. */
  session: "oc_agent_",
  /** The token an agent session request is read with. */
  poll: "oc_poll_",
  /** A directory sync token. */
  directorySync: "oc_scim_",
} as const;

/**
 * The characters a token has after its prefix, as the server makes one: an
 * id, an underscore and a secret, all letters and digits. No dot and no
 * dash. The one alphabet for every place that reads a token: the check of a
 * session's token and of an auth key, the check before a token goes into a
 * sandbox's environment, and `redact`. So what a check lets through is hidden whole.
 */
export const TOKEN_CHARS = "A-Za-z0-9_";

export type TokenKind = keyof typeof TOKEN_PREFIXES;

/** Which token this is by its prefix, or null for a word with none of them. */
export const tokenKind = (token: string): TokenKind | null => {
  let kind: TokenKind;
  for (kind in TOKEN_PREFIXES) {
    if (token.startsWith(TOKEN_PREFIXES[kind])) return kind;
  }
  return null;
};
