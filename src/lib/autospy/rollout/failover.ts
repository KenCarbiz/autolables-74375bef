import type { HealthState, Microusd, NormalizedObservation } from "./types.ts";
import type { ProviderAdapter } from "./adapter.ts";

// Provider health with a circuit breaker, and the failover decision. In this
// phase no live secondary provider exists, so the default failover allowance
// is zero. A fallback may only fill rooftops the primary did not cover, and it
// can never bypass a budget refusal, a licensing restriction or a shutdown.

export interface CircuitConfig { failureThreshold: number; cooldownMs: number; maxRetries: number }
export const DEFAULT_CIRCUIT: CircuitConfig = { failureThreshold: 3, cooldownMs: 30 * 60_000, maxRetries: 1 };

interface Circuit { health: HealthState; failures: number; openedAt: number | null; probing: boolean }

const IMMEDIATE_OPEN: HealthState[] = ["authentication_failure", "licensing_restricted", "administratively_disabled"];
const NO_RETRY: HealthState[] = ["budget_refused", "licensing_restricted", "administratively_disabled", "authentication_failure"];

export class HealthController {
  private circuits = new Map<string, Circuit>();
  constructor(private cfg: CircuitConfig = DEFAULT_CIRCUIT) {}

  private get(p: string): Circuit {
    let c = this.circuits.get(p);
    if (!c) { c = { health: "healthy", failures: 0, openedAt: null, probing: false }; this.circuits.set(p, c); }
    return c;
  }

  record(provider: string, health: HealthState, at: string) {
    const c = this.get(provider);
    c.health = health;
    c.probing = false;
    if (health === "healthy") { c.failures = 0; c.openedAt = null; return; }
    if (health === "budget_refused" || health === "partial_collection" || health === "stale_provider_data") return;
    c.failures++;
    if (IMMEDIATE_OPEN.includes(health) || c.failures >= this.cfg.failureThreshold) c.openedAt = Date.parse(at);
  }

  canDispatch(provider: string, at: string): { ok: true; probe: boolean } | { ok: false; reason: string } {
    const c = this.get(provider);
    if (c.health === "administratively_disabled") return { ok: false, reason: "administratively_disabled" };
    if (c.openedAt === null) return { ok: true, probe: false };
    if (IMMEDIATE_OPEN.includes(c.health)) return { ok: false, reason: `circuit_open:${c.health}` };
    if (Date.parse(at) - c.openedAt < this.cfg.cooldownMs || c.probing) return { ok: false, reason: "circuit_open" };
    c.probing = true;
    return { ok: true, probe: true };
  }

  /** Bounded retries; never retry a refusal that a retry cannot change. */
  shouldRetry(health: HealthState, attempt: number): boolean {
    return !NO_RETRY.includes(health) && health !== "healthy" && attempt < this.cfg.maxRetries;
  }

  status(provider: string) { const c = this.get(provider); return { health: c.health, failures: c.failures, open: c.openedAt !== null }; }
  disable(provider: string) { this.get(provider).health = "administratively_disabled"; }
}

export interface FailoverCandidate { adapter: ProviderAdapter; enabled: boolean; allowanceMicrousd: Microusd }

export type FailoverDecision =
  | { kind: "none_needed" }
  | { kind: "refused"; reason: string; missingRooftops: string[] }
  | { kind: "fallback"; provider: string; rooftops: string[]; maxExposureMicrousd: Microusd };

export function decideFailover(opts: {
  coverage: Record<string, "complete" | "incomplete" | "reused">;
  primaryRefusal: "budget_refused" | "licensing_restricted" | "administratively_disabled" | "emergency_stop" | null;
  candidates: FailoverCandidate[];
  rooftopsSupported: (adapter: ProviderAdapter, rooftopId: string) => boolean;
}): FailoverDecision {
  const missing = Object.entries(opts.coverage).filter(([, c]) => c === "incomplete").map(([r]) => r).sort();
  if (!missing.length) return { kind: "none_needed" };
  if (opts.primaryRefusal) return { kind: "refused", reason: `primary_${opts.primaryRefusal}_cannot_be_bypassed`, missingRooftops: missing };
  for (const c of opts.candidates) {
    if (!c.enabled) continue;
    const rooftops = missing.filter((r) => opts.rooftopsSupported(c.adapter, r));
    if (!rooftops.length) continue;
    const pages = Math.ceil(rooftops.length / c.adapter.getCapabilities().maxRooftopIdsPerRequest);
    const cost = c.adapter.estimateMaximumCost(pages, 0);
    if (cost === null) return { kind: "refused", reason: "fallback_rate_unknown", missingRooftops: missing };
    if (cost > c.allowanceMicrousd) return { kind: "refused", reason: "fallback_allowance", missingRooftops: missing };
    return { kind: "fallback", provider: c.adapter.id, rooftops, maxExposureMicrousd: cost };
  }
  return { kind: "refused", reason: "no_enabled_fallback", missingRooftops: missing };
}

/** Keeps prior valid observations for rooftops not covered today, with their original timestamps. */
export function retainForOutage(today: readonly NormalizedObservation[], prior: readonly NormalizedObservation[], coverage: Record<string, "complete" | "incomplete" | "reused">) {
  const fresh = new Set(Object.entries(coverage).filter(([, c]) => c !== "incomplete").map(([r]) => r));
  const retained = prior.filter((o) => !fresh.has(o.rooftopId));
  return { current: [...today], retained, retainedRooftops: [...new Set(retained.map((o) => o.rooftopId))].sort() };
}
