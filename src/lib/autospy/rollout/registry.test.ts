import { describe, expect, it } from "vitest";
import { VinRegistry, assessSufficiency, enrichmentDecision, mergeEvidence, type EvidenceRecord } from "./vinRegistry.ts";
import { memoryBatchStore, planEnrichment, runNeovinBatch, NEOVIN_BATCH_PATHS, type BatchTransport } from "./enrichment.ts";
import { mockVin } from "./testTransport.ts";
import { AT, RUN_DAY, guard } from "./testHarness.ts";
import { nationalBackendInputs } from "./nationalFixture.ts";
import type { NormalizedObservation } from "./types.ts";

const NONE = { defectiveDecoderRevisions: new Set<string>(), adminApprovedVins: new Set<string>() };
const base = nationalBackendInputs().competitors[0];
const obs = (vin: string, rooftopId: string, over: Partial<NormalizedObservation> = {}): NormalizedObservation => ({ ...base, vin, rooftopId, model: "QX60", trim: "LUXE", ...over });
const record = (vin: string, over: Partial<EvidenceRecord["fields"]> = {}, source: EvidenceRecord["source"] = "oem_window_sticker"): EvidenceRecord => ({
  vin, source, decoderRevision: source === "neovin_installed" ? "neovin-r1" : null, observedAt: AT,
  fields: { modelYear: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", packageCodes: ["P1"], totalMsrpCents: 6_000_000, ...over },
});
const registry = () => new VinRegistry({ retentionDays: 365, reuseScope: ["autospy", "autolabels", "marketpass", "autofilm"] });

// 125 own + 5 x 125 competitor vehicles; competitor models mirror own models.
const population = () => {
  const list: NormalizedObservation[] = [];
  for (let r = 0; r < 6; r++) for (let i = 1; i <= 125; i++) list.push(obs(mockVin(`R${r}`, i), `RT-${r}`));
  return list;
};
const plan = (reg: VinRegistry, list: NormalizedObservation[], over: Partial<Parameters<typeof planEnrichment>[0]> = {}) => planEnrichment({
  runDay: RUN_DAY, observations: list, ownRooftopIds: new Set(["RT-0"]), registry: reg, purpose: "exact_build", policy: NONE, inFlight: new Set(),
  perVinMicrousd: 80_000, maxVins: 3000, phase: "startup", now: AT, ...over,
});

describe("VIN intelligence registry", () => {
  it("cold start: 750 unique unknown VINs are queued once, own first, $60 estimated", () => {
    const p = plan(registry(), [...population(), ...population()]);
    expect(p.queued).toHaveLength(750);
    expect(p.queued.slice(0, 125).every((q) => q.priority === 1)).toBe(true);
    expect(p.estimatedMicrousd).toBe(60_000_000);
  });

  it("sufficient evidence is reused; a price change, a dealer transfer and a provider change decode nothing", () => {
    const reg = registry();
    const list = population();
    for (const o of list) reg.admit(record(o.vin), AT);
    expect(plan(reg, list).queued).toHaveLength(0);
    const repriced = list.map((o) => ({ ...o, advertisedCents: (o.advertisedCents ?? 0) - 50_000 }));
    const moved = list.map((o, i) => (i < 50 ? { ...o, rooftopId: "RT-3" } : o));
    const otherProvider = list.map((o) => ({ ...o, provider: "mock_secondary" }));
    for (const l of [repriced, moved, otherProvider]) {
      const p = plan(reg, l, { phase: "recurring" });
      expect(p.queued).toHaveLength(0);
      expect(p.reused).toHaveLength(750);
    }
  });

  it("recurring month: only the 300 new arrivals are queued", () => {
    const reg = registry();
    const list = population();
    for (const o of list) reg.admit(record(o.vin), AT);
    const arrivals = Array.from({ length: 300 }, (_, i) => obs(mockVin("NEW", i + 1), `RT-${i % 6}`));
    const p = plan(reg, [...list, ...arrivals], { phase: "recurring" });
    expect(p.queued).toHaveLength(300);
    expect(p.estimatedMicrousd).toBe(24_000_000);
  });

  it("concurrent requests for the same VIN are deduplicated by the in-flight claim", () => {
    const list = population().slice(0, 10);
    const p = plan(registry(), list, { inFlight: new Set([list[0].vin, list[1].vin]) });
    expect(p.queued.map((q) => q.vin)).not.toContain(list[0].vin);
    expect(p.deferred.filter((d) => d.reason === "in_flight")).toHaveLength(2);
  });

  it("competitor VINs in models the dealer does not stock are not decoded", () => {
    const list = [...population().slice(0, 5), obs(mockVin("X", 1), "RT-2", { model: "QX80" })];
    expect(plan(registry(), list).deferred).toEqual([{ vin: mockVin("X", 1), reason: "not_relevant" }]);
  });

  it("missing equipment is unknown, not absent; model comparison and exact build are distinct", () => {
    const c = mergeEvidence([record("JN8AZ2NE0R9000001", { packageCodes: null })], { verifiedAt: AT, retainUntil: null, reuseScope: ["autospy"] })!;
    expect(c.packageCodes).toBeNull();
    expect(c.installedEquipment).toBeNull();
    expect(assessSufficiency(c, "model_comparison")).toEqual({ sufficient: true });
    expect(assessSufficiency(c, "exact_build")).toMatchObject({ sufficient: false, missing: ["installed_codes"] });
  });

  it("field-level provenance follows the OEM evidence order and conflicts are explicit", () => {
    const vin = "JN8AZ2NE0R9000001";
    const c = mergeEvidence([record(vin, { trim: "SPORT", packageCodes: ["X9"] }, "neovin_installed"), record(vin, {}, "oem_window_sticker")], { verifiedAt: AT, retainUntil: null, reuseScope: ["autospy"] })!;
    expect(c.trim).toBe("LUXE");
    expect(c.fieldSources.trim).toBe("oem_window_sticker");
    expect(c.packageCodes).toEqual(["P1"]);
    expect(c.conflicts).toEqual(["trim:oem_window_sticker_vs_neovin_installed"]);
    expect(enrichmentDecision(c, "exact_build", AT, NONE, vin)).toEqual({ action: "enrich", reason: "conflicting_evidence" });
  });

  it("an INFINITI decode cannot supply exact-build codes, so it is not repeated to look for them", () => {
    const vin = "JN8AZ2NE0R9000001";
    const c = mergeEvidence([record(vin, { packageCodes: ["P1"] }, "neovin_installed")], { verifiedAt: AT, retainUntil: null, reuseScope: ["autospy"] })!;
    expect(c.packageCodes).toBeNull();
    expect(enrichmentDecision(c, "exact_build", AT, NONE, vin)).toEqual({ action: "reuse" });
  });

  it("re-enrichment only for a decoder defect, an admin exception or retention", () => {
    const vin = "JN8AZ2NE0R9000001";
    const lexus = mergeEvidence([record(vin, { make: "LEXUS" }, "neovin_installed")], { verifiedAt: AT, retainUntil: null, reuseScope: ["autospy"] })!;
    expect(enrichmentDecision(lexus, "exact_build", AT, NONE, vin)).toEqual({ action: "reuse" });
    expect(enrichmentDecision(lexus, "exact_build", AT, { ...NONE, defectiveDecoderRevisions: new Set(["neovin-r1"]) }, vin)).toEqual({ action: "enrich", reason: "decoder_defect" });
    expect(enrichmentDecision(lexus, "exact_build", AT, { ...NONE, adminApprovedVins: new Set([vin]) }, vin)).toEqual({ action: "enrich", reason: "admin_exception" });
  });

  it("licensed retention is enforced and reuse is scoped per product", () => {
    const reg = new VinRegistry({ retentionDays: 30, reuseScope: ["autospy"] });
    reg.admit(record("JN8AZ2NE0R9000001"), AT);
    expect(reg.get("JN8AZ2NE0R9000001", "autospy", AT)).not.toBeNull();
    expect(reg.get("JN8AZ2NE0R9000001", "marketpass", AT)).toBeNull();
    expect(reg.get("JN8AZ2NE0R9000001", "autospy", "2027-03-01T00:00:00.000Z")).toBeNull();
    expect(reg.purgeExpired("2027-03-01T00:00:00.000Z")).toEqual(["JN8AZ2NE0R9000001"]);
  });
});

describe("NeoVIN batch adapter (mocked; vendor batch access not available in sandbox)", () => {
  const vins = Array.from({ length: 150 }, (_, i) => mockVin("B", i + 1));
  const parse = (row: unknown): EvidenceRecord | null => {
    const r = row as { vin?: string; ok?: boolean };
    return r?.ok && r.vin ? record(r.vin, {}, "oem_inventory_configuration") : null;
  };
  const transport = (behaviour: { submitThrows?: boolean; pollsUntilDone?: number } = {}): BatchTransport & { calls: string[] } => {
    const calls: string[] = [];
    let polls = 0;
    return {
      calls,
      async request(method, path) {
        calls.push(`${method} ${path}`);
        if (path === NEOVIN_BATCH_PATHS.submit) { if (behaviour.submitThrows) throw new Error("timeout"); return { status: 202, body: { job_id: "JOB-1" } }; }
        if (path === NEOVIN_BATCH_PATHS.status("JOB-1")) { polls++; return { status: 200, body: { status: polls >= (behaviour.pollsUntilDone ?? 1) ? "completed" : "running" } }; }
        return { status: 200, body: { results: vins.map((v, i) => ({ vin: v, ok: i % 10 !== 0 })) } };
      },
    };
  };
  const ctx = (t: BatchTransport, store = memoryBatchStore(), g = guard({ ceilings: { maxConcurrentReservedMicrousd: 100_000_000 } }), reg = registry()) =>
    ({ transport: t, store, guard: g, environment: "local" as const, caller: "autospy-enrich", tenantId: "T1", rooftopId: "RT-0", runId: "enrich-1", at: AT, category: "startup_enrichment" as const, parse, registry: reg, maxPolls: 3 });

  it("submits once, polls within bounds, ingests per-VIN success and failure, reserves per VIN", async () => {
    const t = transport({ pollsUntilDone: 2 });
    const c = ctx(t);
    const job = await runNeovinBatch(vins, c);
    expect(job.state).toBe("ingested");
    expect(job.results!.decoded).toHaveLength(135);
    expect(job.results!.failed).toHaveLength(15);
    expect(t.calls.filter((x) => x.startsWith("POST /v2/batch/neovin/decode/jobs") && !x.includes("download"))).toHaveLength(1);
    expect(c.guard.ledger.find((e) => e.requestId === job.jobKey)!.reservedMicrousd).toBe(150 * 80_000);
    expect(c.registry.size()).toBe(135);
    const again = await runNeovinBatch(vins, c);
    expect(again.state).toBe("ingested");
    expect(t.calls).toHaveLength(4);
  });

  it("a timeout after submission is never resubmitted and stays billing-uncertain", async () => {
    const store = memoryBatchStore();
    const c = ctx(transport({ submitThrows: true }), store);
    const first = await runNeovinBatch(vins, c);
    expect(first.state).toBe("submission_uncertain");
    const t2 = transport();
    const second = await runNeovinBatch(vins, { ...c, transport: t2 });
    expect(second.state).toBe("submission_uncertain");
    expect(t2.calls).toHaveLength(0);
    expect(c.guard.usage(AT).uncertainMicrousd).toBe(150 * 80_000);
  });

  it("polling is bounded; batch size bounds and missing rates refuse before dispatch", async () => {
    const t = transport({ pollsUntilDone: 99 });
    expect((await runNeovinBatch(vins, ctx(t))).reason).toBe("poll_budget_exhausted");
    expect((await runNeovinBatch(vins.slice(0, 99), ctx(transport()))).state).toBe("refused");
    const noRate = guard({ controls: { rates: {} } });
    const r = await runNeovinBatch(vins, ctx(transport(), memoryBatchStore(), noRate));
    expect(r).toMatchObject({ state: "refused", reason: "unknown_rate" });
  });
});
