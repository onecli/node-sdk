import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  allowHostsFor,
  buildAgentEnv,
  checkHome,
  DEFAULT_AGENT_HOME,
  gatewayBaseUrl,
  SETUP_COMMAND,
  type AgentEnvInput,
} from "../src/agent-env.js";
import { OneCLIError } from "../src/errors.js";
import type { AgentGateway } from "../src/v2/types.js";

// Made from parts, so no key-shaped text is in this file.
const CRED = ["oc", "agent", "envtest0123456789_AbC"].join("_");
const PLACEHOLDER = "<credential>";

interface FixtureCase {
  name: string;
  input: Omit<AgentEnvInput, "credential">;
  env: Record<string, string>;
  allowHosts: string[];
}

const fixture: { cases: FixtureCase[] } = JSON.parse(
  readFileSync(new URL("./fixtures/agent-env.json", import.meta.url), "utf8"),
);

const withCredential = (env: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).map(([name, value]) => [name, value.replaceAll(PLACEHOLDER, CRED)]));

const HOSTED: AgentEnvInput = {
  credential: CRED,
  agentId: "agt_0123",
  vaultId: "vlt_4567",
  gateway: { address: "gateway.onecli.sh:443", scheme: "https" },
  apiUrl: "https://api.onecli.sh",
  home: DEFAULT_AGENT_HOME,
};

/** A value that did not come through the type checker, as a server or plain JavaScript could send it. */
const loose = <T>(value: unknown): T => JSON.parse(JSON.stringify(value));

describe("the sandbox's environment", () => {
  it("has cases to check", () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(4);
  });

  it.each(fixture.cases)("is exactly the fixture's: $name", ({ input, env, allowHosts }) => {
    expect(buildAgentEnv({ ...input, credential: CRED })).toEqual(withCredential(env));
    expect(allowHostsFor(input.apiUrl, input.gateway)).toEqual(allowHosts);
  });

  it("has 21 names, and every value is plain: no space, quote, dollar sign or backtick", () => {
    for (const { input } of fixture.cases) {
      const env = buildAgentEnv({ ...input, credential: CRED });
      expect(Object.keys(env)).toHaveLength(21);
      for (const value of Object.values(env)) expect(value).toMatch(/^[A-Za-z0-9_.:/@,[\]-]+$/);
    }
  });

  it("carries the credential in the proxy settings and one name of its own, and nowhere else", () => {
    const env = buildAgentEnv(HOSTED);
    const holders = Object.entries(env)
      .filter(([, value]) => value.includes(CRED))
      .map(([name]) => name)
      .sort();
    expect(holders).toEqual(["HTTPS_PROXY", "HTTP_PROXY", "ONECLI_AGENT_CREDENTIAL", "http_proxy", "https_proxy"]);
  });

  it("lets a call to the API or to the gateway's own address skip the proxy", () => {
    // The address form is a call to the gateway. Through the proxy as well, it
    // fails from Node's http and https modules behind an allow list by name.
    const env = buildAgentEnv(HOSTED);
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1,api.onecli.sh,gateway.onecli.sh");
    expect(env.no_proxy).toBe(env.NO_PROXY);
  });

  it("names in NO_PROXY every host of the allow list that is not an IPv6 address, once", () => {
    for (const { input } of fixture.cases) {
      const skipped = buildAgentEnv({ ...input, credential: CRED }).NO_PROXY?.split(",") ?? [];
      expect(new Set(skipped).size).toBe(skipped.length);
      for (const host of allowHostsFor(input.apiUrl, input.gateway)) {
        if (!host.includes(":")) expect(skipped).toContain(host);
      }
      // Names only: a port or a credential here would be read as part of a host name.
      for (const entry of skipped) expect(entry).toMatch(/^[A-Za-z0-9.-]+$/);
    }
  });

  it.each([
    ["no credential", { credential: "" }],
    ["a managing key", { credential: ["oc", "key", "abc"].join("_") }],
    ["a credential with a shell character", { credential: `${CRED};id` }],
    ["a credential with a space", { credential: `${CRED} x` }],
    ["a credential with a quote", { credential: `${CRED}'` }],
    ["a credential with a line break", { credential: `${CRED}\nX=1` }],
    ["a credential that ends in a line break", { credential: `${CRED}\n` }],
    ["an agent id with a space", { agentId: "agt 1" }],
    ["an agent id with a command", { agentId: "$(id)" }],
    ["an empty vault id", { vaultId: "" }],
    ["a vault id with a slash", { vaultId: "v/1" }],
  ])("refuses %s", (_, change) => {
    expect(() => buildAgentEnv({ ...HOSTED, ...change })).toThrow(OneCLIError);
  });

  it.each<[string, unknown]>([
    ["no gateway", undefined],
    ["an empty gateway", {}],
    ["a scheme that is not http or https", { address: "gw.example:443", scheme: "ftp" }],
    ["an address with no port", { address: "gw.example", scheme: "https" }],
    ["an address with a path", { address: "gw.example:443/x", scheme: "https" }],
    ["an address with a user", { address: "u@gw.example:443", scheme: "https" }],
    ["an address with a space", { address: "gw.example:443 x", scheme: "https" }],
    ["an address with a command", { address: "$(id):443", scheme: "https" }],
    ["an address that is a full URL", { address: "https://gw.example:443", scheme: "https" }],
  ])("refuses a server answer with %s", (_, gateway) => {
    const input = { ...HOSTED, gateway: loose<AgentGateway>(gateway ?? null) };
    expect(() => buildAgentEnv(input)).toThrow(OneCLIError);
    expect(() => allowHostsFor(HOSTED.apiUrl, input.gateway)).toThrow(OneCLIError);
    expect(() => gatewayBaseUrl(input.gateway, "api.example.com")).toThrow(OneCLIError);
  });

  it.each([
    "api.onecli.sh",
    "ftp://api.onecli.sh",
    "https://user:pass@api.onecli.sh",
    "https://api.onecli.sh/?x=1",
    "https://api.onecli.sh/#f",
    "https://api.onecli.sh/a b",
    "https://api.onecli.sh/$(id)",
    "https://api.onecli.sh'",
    "https://[fd00::5",
    "",
  ])("refuses the API address %s", (apiUrl) => {
    expect(() => buildAgentEnv({ ...HOSTED, apiUrl })).toThrow(OneCLIError);
    expect(() => allowHostsFor(apiUrl, HOSTED.gateway)).toThrow(OneCLIError);
  });

  it("never puts the credential into an error", () => {
    const tries = [
      () => buildAgentEnv({ ...HOSTED, credential: `${CRED};id` }),
      () => buildAgentEnv({ ...HOSTED, apiUrl: `https://x:${CRED}@api.onecli.sh` }),
      () => buildAgentEnv({ ...HOSTED, home: `/tmp/${CRED} x` }),
    ];
    for (const run of tries) {
      let message = "no error";
      try {
        run();
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).not.toBe("no error");
      expect(message).not.toContain(CRED);
    }
  });
});

describe("home, the folder for the certificate files", () => {
  it("is /tmp/onecli unless the caller says otherwise", () => {
    expect(DEFAULT_AGENT_HOME).toBe("/tmp/onecli");
  });

  it.each([
    ["/tmp/onecli", "/tmp/onecli"],
    ["/home/agent/.onecli", "/home/agent/.onecli"],
    ["/opt/one_cli-2/", "/opt/one_cli-2"],
    ["/a//", "/a"],
  ])("takes %s", (home, expected) => {
    expect(checkHome(home)).toBe(expected);
  });

  it.each([
    "",
    "/",
    "//",
    "tmp/onecli",
    "~/onecli",
    "./onecli",
    "/tmp/../etc",
    "/tmp/onecli/..",
    "/tmp/my folder",
    "/tmp/$HOME",
    "/tmp/`id`",
    "/tmp/a;b",
    "/tmp/a'b",
    '/tmp/a"b',
    "/tmp/a\nb",
    "/tmp/onecli\n",
    "C:\\onecli",
  ])("refuses %j", (home) => {
    expect(() => checkHome(home)).toThrow(OneCLIError);
  });

  it("refuses a home that is not text", () => {
    expect(() => checkHome(loose<string>(42))).toThrow(OneCLIError);
  });
});

describe("the setup command", () => {
  it("is this exact line", () => {
    expect(SETUP_COMMAND).toBe(
      `s=$(env -u CURL_CA_BUNDLE -u SSL_CERT_FILE curl --noproxy '*' -fsSL "$ONECLI_API_HOST/v1/install/connect")` +
        ` && printf %s "$s" | sh -s -- --credential "$ONECLI_AGENT_CREDENTIAL"`,
    );
  });

  it("holds no secret and no address: it reads both from the environment", () => {
    expect(SETUP_COMMAND).not.toContain("oc_");
    expect(SETUP_COMMAND).not.toContain("http");
    expect(SETUP_COMMAND).toContain('"$ONECLI_AGENT_CREDENTIAL"');
    expect(SETUP_COMMAND).toContain('"$ONECLI_API_HOST/');
  });

  it("is one line", () => {
    expect(SETUP_COMMAND).not.toMatch(/[\r\n]/);
  });
});

describe("the hosts a sandbox must reach", () => {
  it("are host names only: no scheme, no port, no credential", () => {
    for (const { input } of fixture.cases) {
      for (const host of allowHostsFor(input.apiUrl, input.gateway)) {
        expect(host).toMatch(/^[A-Za-z0-9.:-]+$/);
        expect(host).not.toContain("//");
        expect(host).not.toContain(CRED);
      }
    }
  });
});

describe("the address form", () => {
  const https: AgentGateway = { address: "gateway.onecli.sh:443", scheme: "https" };
  const local: AgentGateway = { address: "localhost:10255", scheme: "http" };

  it.each<[AgentGateway, string, string]>([
    [https, "api.example.com", "https://gateway.onecli.sh/r/api.example.com"],
    [https, "API.Example.com", "https://gateway.onecli.sh/r/api.example.com"],
    [https, "  api.example.com ", "https://gateway.onecli.sh/r/api.example.com"],
    [https, "api.example.com:8443", "https://gateway.onecli.sh/r/api.example.com:8443"],
    [https, "10.1.2.3", "https://gateway.onecli.sh/r/10.1.2.3"],
    [local, "api.example.com", "http://localhost:10255/r/api.example.com"],
    [{ address: "gw.example:80", scheme: "http" }, "api.example.com", "http://gw.example/r/api.example.com"],
    [{ address: "gw.example:443", scheme: "http" }, "api.example.com", "http://gw.example:443/r/api.example.com"],
    [{ address: "gw.example:8443", scheme: "https" }, "api.example.com", "https://gw.example:8443/r/api.example.com"],
  ])("on %j for %j is %s", (gateway, host, expected) => {
    expect(gatewayBaseUrl(gateway, host)).toBe(expected);
  });

  it.each([
    "",
    " ",
    "https://api.example.com",
    "api.example.com/v1",
    "api.example.com/",
    "user@api.example.com",
    "api.example.com?x=1",
    "api.example.com#f",
    "api example.com",
    "api.example.com:99999",
    "api.example.com:",
    ".api.example.com",
    "api.example.com.",
    "-api.example.com",
    "[::1]",
    "../x",
    "a/../b",
  ])("refuses %j as a host", (host) => {
    expect(() => gatewayBaseUrl(https, host)).toThrow(/give the API's host/);
  });

  it("refuses a host that is not text", () => {
    expect(() => gatewayBaseUrl(https, loose<string>(null))).toThrow(OneCLIError);
  });
});
