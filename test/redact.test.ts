import { describe, expect, it } from "vitest";
import { OneCLI } from "../src/index.js";
import { redact } from "../src/errors.js";

describe("redact", () => {
  it("keeps the SDK's own prefix hints readable", () => {
    expect(() => new OneCLI({ key: "oc_agent_abcdefghijkl" })).toThrow("managing key (oc_key_...)");
  });
  it("removes real-looking keys and URL user info", () => {
    expect(redact("x oc_key_abcdefgh12345678 y")).toBe("x [redacted] y");
    expect(redact("aoc_0123456789abcdef")).toBe("[redacted]");
    expect(redact("http://x:oc_agent_abcdefgh123@gw:1")).toBe("http://[redacted]@gw:1");
    expect(redact("the process_id oc_ is fine")).toBe("the process_id oc_ is fine");
  });
});
