// The /v1 calls OneCLI 3.0 keeps for machines that already run them
// from before it. Each one is deprecated and goes when the server removes it.
import { OneCLIError, OneCLIRequestError } from "./errors.js";
import type { Http } from "./http.js";
import { writeCaCertificate, buildCombinedCaBundle } from "./container/ca.js";
import { writeCredentialStub } from "./container/credentials.js";
import type {
  ApplyContainerConfigOptions,
  ContainerConfig,
  GetContainerConfigOptions,
} from "./container/types.js";

/** An agent from before 3.0, as `GET /v1/agents` lists it. */
export interface LegacyAgent {
  id: string;
  name: string;
  identifier: string;
  isDefault: boolean;
  createdAt: string;
}

export interface EnsureAgentInput {
  name: string;
  identifier: string;
}

export interface EnsureAgentResponse {
  name: string;
  identifier: string;
  /** Whether the call made the agent. On OneCLI 3.0 it never does, so it is false. */
  created: boolean;
}

/** Per-call options of the kept calls. */
export interface LegacyRequestOptions {
  /** Workspace to target, for an organization key. */
  projectId?: string;
}

export class LegacyV1 {
  readonly #http: Http;
  readonly #projectId: string | null;

  constructor(http: Http, projectId: string | null) {
    this.#http = http;
    this.#projectId = projectId;
  }

  #headers = (o?: LegacyRequestOptions): Record<string, string> | undefined => {
    const p = o?.projectId ?? this.#projectId;
    return p ? { "X-Project-Id": p } : undefined;
  };

  #get = async (path: string, o?: LegacyRequestOptions): Promise<string> => {
    const { res, url, text } = await this.#http.raw({ method: "GET", path, headers: this.#headers(o) });
    if (!res.ok) throw legacyError(res, url, text);
    return text;
  };

  #getJson = async <T>(path: string, o?: LegacyRequestOptions): Promise<T> => {
    const text = await this.#get(path, o);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new OneCLIError("OneCLI answered with a body that is not JSON.");
    }
  };

  /** @deprecated Kept from the old model. The gateway skill markdown. */
  getGatewaySkill = (options?: LegacyRequestOptions): Promise<string> =>
    this.#get("/v1/skill/gateway", options);

  /**
   * @deprecated Kept from the old model for agents from before 3.0. New
   * agents: `onecli.agents.create()` and pass the credential in.
   */
  getContainerConfig = async (options?: GetContainerConfigOptions): Promise<ContainerConfig> => {
    const { agent, ...o } = options ?? {};
    const path = agent ? `/v1/container-config?agent=${encodeURIComponent(agent)}` : "/v1/container-config";
    return this.#getJson<ContainerConfig>(path, o);
  };

  /**
   * @deprecated Kept from the old model. Pushes `-e` / `-v` flags for an
   * agent from before 3.0 onto a Docker `run` argument array. Returns false
   * when OneCLI is unreachable or answers 5xx, throws on a 4xx.
   */
  applyContainerConfig = async (args: string[], options?: ApplyContainerConfigOptions): Promise<boolean> => {
    const { combineCaBundle = true, addHostMapping = true, agent, projectId } = options ?? {};
    let config: ContainerConfig;
    try {
      config = await this.getContainerConfig({ agent, projectId });
    } catch (error) {
      if (error instanceof OneCLIRequestError && error.statusCode >= 400 && error.statusCode < 500) {
        throw error;
      }
      return false;
    }
    for (const [key, value] of Object.entries(config.env)) {
      args.push("-e", `${key}=${value}`);
    }
    const hostCaPath = writeCaCertificate(config.caCertificate);
    args.push("-v", `${hostCaPath}:${config.caCertificateContainerPath}:ro`);
    if (combineCaBundle) {
      const combinedPath = buildCombinedCaBundle(config.caCertificate);
      if (combinedPath) {
        args.push("-e", "SSL_CERT_FILE=/tmp/onecli-combined-ca.pem");
        args.push("-e", "DENO_CERT=/tmp/onecli-combined-ca.pem");
        args.push("-v", `${combinedPath}:/tmp/onecli-combined-ca.pem:ro`);
      }
    }
    for (const stub of config.credentialStubs ?? []) {
      const hostPath = writeCredentialStub(stub.containerPath, stub.content);
      args.push("-v", `${hostPath}:${stub.containerPath}:ro`);
    }
    if (addHostMapping && process.platform === "linux") {
      args.push("--add-host", "host.docker.internal:host-gateway");
    }
    return true;
  };

  /** @deprecated Kept from the old model: lists the agents from before 3.0. Use `onecli.agents.list()`. */
  listAgents = async (options?: LegacyRequestOptions): Promise<LegacyAgent[]> =>
    this.#getJson<LegacyAgent[]>("/v1/agents", options);

  /**
   * @deprecated Kept from the old model. Succeeds when the agent from before
   * 3.0 exists. It no longer creates one: a new name throws with the server's
   * pointer to `onecli.agents.create()`.
   */
  ensureAgent = async (input: EnsureAgentInput, options?: LegacyRequestOptions): Promise<EnsureAgentResponse> => {
    const { res, url, text } = await this.#http.raw({
      method: "POST",
      path: "/v1/agents",
      body: { name: input.name, identifier: input.identifier },
      headers: this.#headers(options),
    });
    if (res.ok) return { name: input.name, identifier: input.identifier, created: true };
    if (res.status === 409) return { name: input.name, identifier: input.identifier, created: false };
    if (res.status === 403) {
      const agents = await this.listAgents(options).catch(() => [] as LegacyAgent[]);
      if (agents.some((a) => a.identifier === input.identifier)) {
        return { name: input.name, identifier: input.identifier, created: false };
      }
    }
    throw legacyError(res, url, text);
  };
}

/** The server's message from an old flat or nested error body, else the status line. */
const legacyError = (res: Response, url: string, text: string): OneCLIRequestError => {
  let message = `OneCLI returned ${res.status} ${res.statusText}`;
  try {
    const body = JSON.parse(text) as { error?: string | { message?: string } };
    const m = typeof body.error === "string" ? body.error : body.error?.message;
    if (m) message = m;
  } catch {
    // keep the status line
  }
  return new OneCLIRequestError(message, { url, statusCode: res.status });
};
