import { describe, expect, it, vi, afterEach } from "vitest";
import { OneCLI, OneCLIApiError } from "../src/index.js";
import { redact } from "../src/errors.js";

afterEach(() => vi.restoreAllMocks());

describe("redact", () => {
  it("keeps the SDK's own prefix hints readable", () => {
    expect(() => new OneCLI({ key: "oc_agent_abcdefghijkl" })).toThrow("managing key (oc_key_...)");
  });

  it.each([
    "oc_key_abcdefghijkl_0123456789",
    "oc_agent_abcdefghijkl_0123456789",
    "oc_connect_abcdefghijkl_0123456789",
    "oc_poll_0123456789abcdef",
    "oc_scim_0123456789abcdef",
    "oc_org_0123456789abcdef",
    "oc_0123456789abcdef",
    "aoc_0123456789abcdef",
    "oat_0123456789abcdef",
  ])("removes every token family the server issues: %s", (token) => {
    expect(redact(`a ${token} b`)).toBe("a [redacted] b");
    expect(redact(`Bearer=${token}`)).toBe("Bearer=[redacted]");
  });

  it("removes URL user info and leaves plain words", () => {
    expect(redact("http://x:oc_agent_abcdefgh123@gw:1")).toBe("http://[redacted]@gw:1");
    expect(redact("the process_id oc_ is fine")).toBe("the process_id oc_ is fine");
    expect(redact("doc_string and taco_tuesday")).toBe("doc_string and taco_tuesday");
  });

  it("covers error details too", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "validation_failed",
            message: "bad",
            details: [{ field: "x", issue: "y", message: "got oc_scim_0123456789abcdef" }, { junk: 1 }],
            requestId: null,
          },
        }),
        { status: 422 },
      ),
    );
    const e = (await new OneCLI({ key: "oc_key_x", url: "https://api.test" }).vaults.list().catch((x: unknown) => x)) as OneCLIApiError;
    expect(e.details).toEqual([{ field: "x", issue: "y", message: "got [redacted]" }]);
  });

  it.each(["oat_abc", "oc_poll_abc", "oc_scim_abc"])("the owner part refuses %s", (key) => {
    expect(() => new OneCLI({ key })).toThrow(/managing key/);
  });
});
