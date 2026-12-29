import { enrichmentDecision, type EvidenceRecord, type Purpose, type ReenrichPolicy, type ReenrichReason, type VinRegistry } from "./vinRegistry.ts";
import type { SpendGuard } from "./spendGuard.ts";
import type { RuntimeEnvironment } from "./environment.ts";
import { stableHash } from "./collection.ts";
import { isVin, type Microusd, type NormalizedObservation } from "./types.ts";

// Enrichment planning after collection and deduplication: one unique list of
// VINs that genuinely lack the evidence the comparison needs, own inventory
// first, competitor VINs only where they could compare with an own vehicle.

export interface EnrichmentQueueItem { vin: string; priority: 1 | 2; reason: ReenrichReason }
export interface EnrichmentPlan {
  planKey: string;
  phase: "startup" | "recurring";
  reused: string[];
  queued: EnrichmentQueueItem[];
  deferred: { vin: string; reason: "allowance" | "in_flight" | "not_relevant" }[];
  estimatedMicrousd: Microusd | null;
  status: "ready" | "nothing_to_enrich" | "refused";
  reasons: string[];
}

export interface EnrichmentInput {
  runDay: string;
  observations: readonly NormalizedObservation[];
  ownRooftopIds: ReadonlySet<string>;
  registry: VinRegistry;
  purpose: Purpose;
  policy: ReenrichPolicy;
  inFlight: ReadonlySet<string>;
  perVinMicrousd: Microusd | null;
  maxVins: number;
  phase: "startup" | "recurring";
  now: string;
}

const groupKey = (o: Pick<NormalizedObservation, "make" | "modelYear" | "model">) => `${(o.make ?? "").toUpperCase()}|${o.modelYear ?? ""}|${(o.model ?? "").toUpperCase()}`;

export function planEnrichment(i: EnrichmentInput): EnrichmentPlan {
  const reasons: string[] = [];
  if (!Number.isSafeInteger(i.maxVins) || i.maxVins < 0) reasons.push("invalid_allowance");
  const ownGroups = new Set(i.observations.filter((o) => i.ownRooftopIds.has(o.rooftopId)).map(groupKey));
  const unique = new Map<string, { own: boolean; relevant: boolean }>();
  for (const o of i.observations) {
    if (!isVin(o.vin) || o.condition !== "new") continue;
    const own = i.ownRooftopIds.has(o.rooftopId);
    const prior = unique.get(o.vin);
    unique.set(o.vin, { own: own || !!prior?.own, relevant: own || ownGroups.has(groupKey(o)) || !!prior?.relevant });
  }
  const reused: string[] = [];
  const candidates: EnrichmentQueueItem[] = [];
  const deferred: EnrichmentPlan["deferred"] = [];
  for (const [vin, f] of [...unique].sort(([a], [b]) => a.localeCompare(b))) {
    const d = enrichmentDecision(i.registry.get(vin, "autospy", i.now), i.purpose, i.now, i.policy, vin);
    if (d.action === "reuse") { reused.push(vin); continue; }
    if (!f.relevant) { deferred.push({ vin, reason: "not_relevant" }); continue; }
    if (i.inFlight.has(vin)) { deferred.push({ vin, reason: "in_flight" }); continue; }
    candidates.push({ vin, priority: f.own ? 1 : 2, reason: d.reason });
  }
  candidates.sort((a, b) => a.priority - b.priority || a.vin.localeCompare(b.vin));
  const queued = candidates.slice(0, Math.max(0, i.maxVins));
  for (const c of candidates.slice(queued.length)) deferred.push({ vin: c.vin, reason: "allowance" });
  const estimatedMicrousd = i.perVinMicrousd === null ? null : queued.length * i.perVinMicrousd;
  if (queued.length && estimatedMicrousd === null) reasons.push("unknown_rate");
  const planKey = `enrich:${i.runDay}:${stableHash(queued.map((q) => q.vin).join(","))}`;
  return { planKey, phase: i.phase, reused, queued, deferred, estimatedMicrousd, status: reasons.length ? "refused" : queued.length ? "ready" : "nothing_to_enrich", reasons };
}

// NeoVIN enterprise batch adapter. Endpoints and billing units are UNVERIFIED
// against the account: the adapter is certified with contract-faithful mocks
// and stays unusable until a batch rate with basis "contract" exists.
export const NEOVIN_BATCH_MIN = 100;
export const NEOVIN_BATCH_MAX = 3000;
export const NEOVIN_BATCH_PATHS = {
  submit: "/v2/batch/neovin/decode/jobs",
  status: (id: string) => `/v2/batch/neovin/decode/jobs/${encodeURIComponent(id)}`,
  download: (id: string) => `/v2/batch/neovin/decode/jobs/${encodeURIComponent(id)}/download`,
};

export interface BatchTransport { request(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: unknown }> }

export type BatchJobState = "planned" | "refused" | "submitted" | "submission_uncertain" | "polling" | "ready" | "failed" | "ingested";
export interface BatchJob {
  jobKey: string;
  vins: string[];
  state: BatchJobState;
  providerJobId: string | null;
  polls: number;
  reason: string | null;
  results: { decoded: string[]; failed: { vin: string; reason: string }[] } | null;
}

export interface BatchStore { get(jobKey: string): BatchJob | undefined; put(job: BatchJob): void }
export const memoryBatchStore = (): BatchStore & { all(): BatchJob[] } => {
  const m = new Map<string, BatchJob>();
  return { get: (k) => m.get(k), put: (j) => void m.set(j.jobKey, { ...j }), all: () => [...m.values()] };
};

export interface BatchContext {
  transport: BatchTransport;
  store: BatchStore;
  guard: SpendGuard;
  environment: RuntimeEnvironment;
  caller: string;
  tenantId: string;
  rooftopId: string;
  runId: string;
  at: string;
  category: "startup_enrichment" | "recurring_enrichment";
  /** Certified parser for one result row; anything it cannot verify is a per-VIN failure. */
  parse(row: unknown): EvidenceRecord | null;
  registry: VinRegistry;
  maxPolls: number;
}

export async function runNeovinBatch(vins: readonly string[], ctx: BatchContext): Promise<BatchJob> {
  const list = [...new Set(vins)].filter(isVin).sort();
  const jobKey = `neovin-batch:${stableHash(list.join(","))}`;
  const existing = ctx.store.get(jobKey);
  // An uncertain submission is never resubmitted; it waits for reconciliation.
  if (existing && existing.state !== "planned") {
    if (existing.state === "submitted" || existing.state === "polling" || existing.state === "ready") return resume(existing, ctx);
    return existing;
  }
  const job: BatchJob = { jobKey, vins: list, state: "planned", providerJobId: null, polls: 0, reason: null, results: null };
  if (list.length < NEOVIN_BATCH_MIN || list.length > NEOVIN_BATCH_MAX) return save(ctx, { ...job, state: "refused", reason: "batch_size" });
  const r = ctx.guard.reserve({ requestId: jobKey, caller: ctx.caller, environment: ctx.environment, product: "autospy", tenantId: ctx.tenantId, rooftopId: ctx.rooftopId, endpoint: NEOVIN_BATCH_PATHS.submit, category: ctx.category, runId: ctx.runId, units: list.length, priority: "scheduled", at: ctx.at });
  if (!r.granted) return save(ctx, { ...job, state: "refused", reason: r.reason });
  if (!ctx.guard.dispatch(jobKey)) return save(ctx, { ...job, state: "refused", reason: "dispatch_blocked" });
  save(ctx, job);
  let res;
  try { res = await ctx.transport.request("POST", NEOVIN_BATCH_PATHS.submit, { vins: list, client_reference: jobKey }); }
  catch {
    ctx.guard.settle(jobKey, { kind: "no_answer" }, ctx.at);
    return save(ctx, { ...job, state: "submission_uncertain", reason: "timeout_after_dispatch" });
  }
  const id = res.body && typeof res.body === "object" ? (res.body as Record<string, unknown>).job_id : null;
  if (res.status < 200 || res.status >= 300 || typeof id !== "string" || !id) {
    // An answered refusal is not proof of no charge: keep it reserved until reconciled.
    ctx.guard.settle(jobKey, { kind: "no_answer" }, ctx.at);
    return save(ctx, { ...job, state: "failed", reason: `submit_status_${res.status}` });
  }
  ctx.guard.settle(jobKey, { kind: "answered", chargedMicrousd: r.entry.reservedMicrousd }, ctx.at);
  return resume(save(ctx, { ...job, state: "submitted", providerJobId: id }), ctx);
}

function save(ctx: BatchContext, job: BatchJob) { ctx.store.put(job); return job; }

async function resume(job: BatchJob, ctx: BatchContext): Promise<BatchJob> {
  let j = { ...job };
  while (j.state === "submitted" || j.state === "polling") {
    if (j.polls >= ctx.maxPolls) return save(ctx, { ...j, state: "polling", reason: "poll_budget_exhausted" });
    let s;
    try { s = await ctx.transport.request("GET", NEOVIN_BATCH_PATHS.status(j.providerJobId as string)); }
    catch { return save(ctx, { ...j, state: "polling", polls: j.polls + 1, reason: "status_unreachable" }); }
    j = { ...j, polls: j.polls + 1 };
    const st = s.body && typeof s.body === "object" ? (s.body as Record<string, unknown>).status : null;
    if (st === "completed") j.state = "ready";
    else if (st === "failed") return save(ctx, { ...j, state: "failed", reason: "provider_job_failed" });
    else j.state = "polling";
    save(ctx, j);
  }
  if (j.state !== "ready") return j;
  let d;
  try { d = await ctx.transport.request("POST", NEOVIN_BATCH_PATHS.download(j.providerJobId as string)); }
  catch { return save(ctx, { ...j, reason: "download_unreachable" }); }
  const rows = d.body && typeof d.body === "object" && Array.isArray((d.body as Record<string, unknown>).results) ? ((d.body as Record<string, unknown>).results as unknown[]) : null;
  if (d.status < 200 || d.status >= 300 || !rows) return save(ctx, { ...j, reason: "download_invalid" });
  const decoded: string[] = [];
  const failed: { vin: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const e = ctx.parse(row);
    if (!e || !j.vins.includes(e.vin) || seen.has(e.vin)) continue;
    seen.add(e.vin);
    ctx.registry.admit(e, ctx.at);
    decoded.push(e.vin);
  }
  for (const v of j.vins) if (!seen.has(v)) failed.push({ vin: v, reason: "no_verified_result" });
  return save(ctx, { ...j, state: "ingested", results: { decoded: decoded.sort(), failed } });
}
