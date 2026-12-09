// The SDK's list of gateway error codes against the gateway's own source.
// The gateway lives in another repository, so this runs only when
// ONECLI_GATEWAY_SRC names its proxy crate's src folder
// (apps/gateway/crates/proxy/src in onecli). Run it when the gateway changes.
//
// Three places answer an agent's own call: the proxy crate, the shared
// answers of the context crate's hooks, and, in a checkout that has it, the
// hosted build's response.rs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { GATEWAY_ERROR_CODES } from "../../src/gateway/types.js";

const src = process.env.ONECLI_GATEWAY_SRC;

const read = (path: string): string => readFileSync(path, "utf8");

const WRITTEN = /"error": "([a-z_]+)"/g;

/** The codes only the hosted build answers. A checkout without its source
 * cannot show them, so there the SDK's list is compared without them. */
const HOSTED_ONLY = ["credits_exhausted"];

const hostedSource = (dir: string): string => join(dir, "../../../private/crates/gateway-private/src/response.rs");

/** Every code the gateway can answer: written in place, a constant of the
 * proxy crate, or the code of a shared `forbidden(...)` answer. */
const gatewayCodes = (dir: string): string[] => {
  const codes = new Set<string>();
  for (const m of read(join(dir, "response.rs")).matchAll(WRITTEN)) codes.add(m[1] ?? "");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".rs"))) {
    for (const m of read(join(dir, file)).matchAll(/pub const ERROR_[A-Z_]*: &str = "([a-z_]+)"/g)) codes.add(m[1] ?? "");
  }
  // Read without a check that it is there: a gateway without it must fail here.
  const hooks = read(join(dir, "../../context/src/hooks.rs"));
  for (const m of hooks.matchAll(/forbidden\(\s*"([a-z_]+)"/g)) codes.add(m[1] ?? "");
  const hosted = hostedSource(dir);
  if (existsSync(hosted)) {
    for (const m of read(hosted).matchAll(WRITTEN)) codes.add(m[1] ?? "");
  }
  return [...codes].sort();
};

(src ? describe : describe.skip)("the gateway's error codes", () => {
  it("are the codes GatewayError has, no more and no fewer", () => {
    const hosted = existsSync(hostedSource(src ?? ""));
    const ours = Object.keys(GATEWAY_ERROR_CODES).filter((code) => hosted || !HOSTED_ONLY.includes(code));
    expect(ours.sort()).toEqual(gatewayCodes(src ?? ""));
  });

  it("lists as hosted only the codes GatewayError has", () => {
    expect(Object.keys(GATEWAY_ERROR_CODES)).toEqual(expect.arrayContaining(HOSTED_ONLY));
  });
});
