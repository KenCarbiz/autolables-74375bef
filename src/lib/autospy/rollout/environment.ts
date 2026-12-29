// Which provider host a request may reach. Development and CI use local mocks;
// integration tests may reach the free sandbox with a test credential; only an
// explicitly authorized production environment may reach the paid host. There
// is no fallback between environments in either direction.

export type RuntimeEnvironment = "local" | "ci" | "sandbox" | "production";

export const PROVIDER_HOSTS: Record<string, { sandbox: string | null; production: string }> = {
  marketcheck: { sandbox: "api.sandbox.marketcheck.com", production: "api.marketcheck.com" },
};

export const SANDBOX_CREDENTIAL_PREFIX = "mc_test_";

export type EndpointDecision =
  | { kind: "mock"; environment: "local" | "ci" }
  | { kind: "remote"; environment: "sandbox" | "production"; host: string; baseUrl: string }
  | { kind: "refused"; reason: string };

export interface EndpointRequest {
  environment: unknown;
  provider: string;
  credential: string | null | undefined;
  /** Production needs a separate, explicit owner authorization. */
  productionAuthorized?: boolean;
  /** Sandbox calls are bounded per test run. */
  sandboxCallsRemaining?: number;
}

const ENVIRONMENTS: RuntimeEnvironment[] = ["local", "ci", "sandbox", "production"];

export function readEnvironment(raw: unknown): RuntimeEnvironment | null {
  return typeof raw === "string" && (ENVIRONMENTS as string[]).includes(raw) ? (raw as RuntimeEnvironment) : null;
}

export function resolveProviderEndpoint(req: EndpointRequest): EndpointDecision {
  const env = readEnvironment(req.environment);
  if (!env) return { kind: "refused", reason: "unknown_environment" };
  const hosts = PROVIDER_HOSTS[req.provider];
  if (!hosts) return { kind: "refused", reason: "unknown_provider" };
  if (env === "local" || env === "ci") return { kind: "mock", environment: env };
  const credential = (req.credential ?? "").trim();
  if (!credential) return { kind: "refused", reason: "missing_credential" };
  const isTest = credential.startsWith(SANDBOX_CREDENTIAL_PREFIX);
  if (env === "sandbox") {
    if (!hosts.sandbox) return { kind: "refused", reason: "no_sandbox_for_provider" };
    if (!isTest) return { kind: "refused", reason: "production_credential_in_sandbox" };
    if (!Number.isSafeInteger(req.sandboxCallsRemaining) || (req.sandboxCallsRemaining as number) <= 0) {
      return { kind: "refused", reason: "sandbox_allowance_exhausted" };
    }
    return { kind: "remote", environment: "sandbox", host: hosts.sandbox, baseUrl: `https://${hosts.sandbox}` };
  }
  if (isTest) return { kind: "refused", reason: "test_credential_in_production" };
  if (req.productionAuthorized !== true) return { kind: "refused", reason: "production_not_authorized" };
  return { kind: "remote", environment: "production", host: hosts.production, baseUrl: `https://${hosts.production}` };
}

/** A URL may only go to the host its environment resolved; anything else is refused. */
export function hostAllowed(url: string, decision: EndpointDecision): boolean {
  if (decision.kind !== "remote") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === decision.host && !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
}

/** Removes every credential occurrence and key-like query values from a log line. */
export function redact(text: string, secrets: readonly (string | null | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("[redacted]");
  return out.replace(/([?&](?:api_?key|key|token|access_token|auth|signature|sig)=)[^&\s"]+/gi, "$1[redacted]");
}
