// @vitest-environment node
// The instant path: one decode per tenant and VIN whatever each caller wants,
// the preview before any PDF, the PDF only when asked, the sister-app binding
// before any spend, the data revision, the optional bundled reference index,
// and the per-stage timings. Real compose and real renderer; fakes only for
// the database and the network.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { runInstantVin, type DecodeOutcome, type InstantVinCore, type InstantVinDeps } from "../../functions/instant-vin/service.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { composeInstantVin, type EpaInput, type NhtsaInput } from "../../functions/instant-vin/contract.ts";
import { stageFactorySticker } from "../../functions/instant-vin/preview.ts";
import { canonicalJson, decodeRevision } from "../../functions/instant-vin/revision.ts";
import { runRenderPipeline } from "../../functions/_shared/factorySticker/lib/render/contract.ts";
import type { PdfLibModule } from "../../functions/_shared/factorySticker/lib/render/toPdf.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaSafetyRecord } from "../../functions/_shared/nhtsaSafety.ts";
import type { EpaRecord } from "../../functions/_shared/epaLookup.ts";
import { INFINITI_QX_REFERENCES, type Stars } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references";

const QX60 = "5N1DL1FS7TC000017";
const NOW = "2026-12-22T00:00:00.000Z";
const LIB = pdfLib as unknown as PdfLibModule;

const EPA: EpaRecord = {
  vehicleId: 49001, matchedOption: "2026 INFINITI QX60 AWD", city: 22, highway: 28, combined: 24, annualFuelCost: 2450,
  co2TailpipeGpm: 368, ghgScore: 5, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
  matchBasis: { matcher_version: "epa-match-v7", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "2.0", candidates: 1 },
  matcherVersion: "epa-match-v7", source: "fueleconomy.gov", checkedAt: NOW,
};
const NHTSA: NhtsaSafetyRecord = {
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
  ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
  safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
};

interface Calls { switches: string[]; inventory: number; decode: number; epa: number; nhtsa: number; refEpa: number; refNhtsa: number; stage: number; pdfCalls: number; pdfBuilt: number; vias: string[] }
const fresh = (): Calls => ({ switches: [], inventory: 0, decode: 0, epa: 0, nhtsa: 0, refEpa: 0, refNhtsa: 0, stage: 0, pdfCalls: 0, pdfBuilt: 0, vias: [] });
const countingLib = (calls: Calls): PdfLibModule => ({
  ...LIB,
  PDFDocument: { create: () => { calls.pdfBuilt++; return LIB.PDFDocument.create(); } },
});
const deps = (over: Partial<InstantVinDeps> = {}, calls: Calls = fresh()): InstantVinDeps => ({
  now: () => NOW,
  authorize: async () => ({ tenantId: "t1", via: "member" }),
  switches: async (tid) => { calls.switches.push(tid); return { master: true, rooftop: true, automaticMiss: true }; },
  inventory: async () => { calls.inventory++; return "confirmed_miss"; },
  decode: async (_t, vin, via): Promise<DecodeOutcome> => {
    calls.decode++;
    calls.vias.push(via);
    await new Promise((r) => setTimeout(r, 5));
    const payload = INSTANT_VIN_FIXTURES[vin];
    return payload ? { ok: true, payload, fixture: true } : { ok: false, reason: "provider_unsupported" };
  },
  epa: async () => { calls.epa++; return EPA; },
  nhtsa: async () => { calls.nhtsa++; return NHTSA; },
  renderStaged: async (data, theme) => {
    calls.stage++;
    const s = stageFactorySticker(data, theme, countingLib(calls));
    return { layout: s.layout, svg: () => s.svg(), pdf: () => { calls.pdfCalls++; return s.pdf(); } };
  },
  inflight: new Map<string, Promise<InstantVinCore>>(),
  log: () => {},
  ...over,
});

describe("the preview-first renderer is the full pipeline without the PDF step", () => {
  const payloads = JSON.parse(gunzipSync(readFileSync(resolve("src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;
  const seat = (s: Stars) => (s === null ? "not_rated" as const : s);
  const cases = [
    { name: "the synthetic QX60", vin: QX60, payload: INSTANT_VIN_FIXTURES[QX60], epa: EPA as EpaInput, nhtsa: NHTSA as NhtsaInput },
    // The ten authentic INFINITI decodes already in the repository, with each copy's own printed EPA and NHTSA figures as the answers.
    ...INFINITI_QX_REFERENCES.map((ref) => ({
      name: `${ref.vin} (${ref.titleYear} ${ref.model})`, vin: ref.vin, payload: payloads[ref.vin],
      epa: { ...EPA, city: ref.epa.city, highway: ref.epa.highway, combined: ref.epa.combined, annualFuelCost: ref.epa.annualFuelCost,
        ghgScore: ref.epa.ghg, co2TailpipeGpm: ref.epa.co2, fuelType: "Premium" } as EpaInput,
      nhtsa: { ...NHTSA, ratings: { overall: seat(ref.nhtsa.overall), frontalDriver: seat(ref.nhtsa.frontalDriver), frontalPassenger: seat(ref.nhtsa.frontalPassenger),
        sideFront: seat(ref.nhtsa.sideFront), sideRear: seat(ref.nhtsa.sideRear), rollover: seat(ref.nhtsa.rollover) } } as NhtsaInput,
    })),
  ];
  for (const c of cases) {
    it(`${c.name}: same layout, same SVG, same PDF bytes`, async () => {
      const composed = composeInstantVin({ vin: c.vin, payload: c.payload, epa: c.epa, nhtsa: c.nhtsa, now: NOW, fixture: true });
      expect(composed.render).not.toBeNull();
      const { data, theme } = composed.render!;
      const full = await runRenderPipeline(data, theme, LIB);
      expect(full.layout.fit.ok).toBe(true);
      expect(full.pdfBytes.length).toBeGreaterThan(1000);
      const staged = stageFactorySticker(data, theme, LIB);
      expect(staged.layout).toEqual(full.layout);
      expect(staged.svg()).toBe(full.previewSvg);
      expect(Buffer.from(await staged.pdf()).equals(Buffer.from(full.pdfBytes))).toBe(true);
    });
  }
});

describe("one decode per tenant and VIN, the PDF only when asked", () => {
  it("a data lookup draws the preview and never builds a PDF", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({}, calls));
    expect(out.body.sticker?.preview_svg).toContain(QX60);
    expect(out.body.sticker?.pdf_base64).toBeUndefined();
    expect(calls).toMatchObject({ decode: 1, stage: 1, pdfCalls: 0, pdfBuilt: 0 });
    expect(out.body.timings_ms?.render_pdf).toBeUndefined();
  });

  it("want pdf builds it once, from the same layout as the preview", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, deps({}, calls));
    expect(Buffer.from(out.body.sticker!.pdf_base64!, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    expect(calls).toMatchObject({ decode: 1, stage: 1, pdfBuilt: 1 });
  });

  it("a preview and a PDF scanned together share one decode and one layout", async () => {
    const calls = fresh();
    const d = deps({}, calls);
    const [data, pdf, pdf2] = await Promise.all([
      runInstantVin({ vin: QX60, want: "data" }, d), runInstantVin({ vin: QX60, want: "pdf" }, d), runInstantVin({ vin: QX60, want: "pdf" }, d),
    ]);
    expect(calls).toMatchObject({ inventory: 1, decode: 1, epa: 1, nhtsa: 1, stage: 1, pdfBuilt: 1 });
    expect(data.body.sticker?.pdf_base64).toBeUndefined();
    expect(pdf.body.sticker?.pdf_base64).toBe(pdf2.body.sticker?.pdf_base64);
    expect(pdf.body.sticker?.preview_svg).toBe(data.body.sticker?.preview_svg);
    expect(pdf.body.result).toEqual(data.body.result);
    expect(d.inflight.size).toBe(0);
  });

  it("a scan after the first has finished is a new lookup (the ledger, not the isolate, refuses it)", async () => {
    const calls = fresh();
    const d = deps({}, calls);
    await runInstantVin({ vin: QX60 }, d);
    await runInstantVin({ vin: QX60, want: "pdf" }, d);
    expect(calls.decode).toBe(2);
  });

  it("the legacy full renderer still answers, PDF included", async () => {
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, deps({ renderStaged: undefined, render: (data, theme) => runRenderPipeline(data, theme, LIB) }));
    expect(out.body.sticker?.pdf_base64?.length).toBeGreaterThan(1000);
  });

  it("a PDF that fails to build answers unsupported without a sticker", async () => {
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, deps({
      renderStaged: async (data, theme) => ({ ...stageFactorySticker(data, theme, LIB), pdf: async () => { throw new Error("pdf"); } }),
    }));
    expect(out.body.state).toBe("unsupported");
    expect(out.body.sticker).toBeNull();
  });

  it("reports every stage, rounded to whole milliseconds", async () => {
    const seen: Array<Record<string, number>> = [];
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, deps({ observe: (t) => seen.push(t), reuse: { secret: "x".repeat(32), ttlSeconds: 60 } }));
    const t = out.body.timings_ms!;
    for (const k of ["authorize", "switches", "inventory", "pull_gate", "decode", "epa", "nhtsa", "compose", "render_preview", "render_pdf", "reuse_token", "total", "enrich", "compose_render"]) {
      expect(Number.isInteger(t[k]), k).toBe(true);
      expect(t[k]).toBeGreaterThanOrEqual(0);
    }
    expect(t.total).toBeGreaterThanOrEqual(t.decode);
    expect(seen).toHaveLength(1);
    expect(seen[0].total).toBeGreaterThan(0);
  });

  it("takes pull_gate and decode from the decode's own timings when it reports them", async () => {
    const out = await runInstantVin({ vin: QX60 }, deps({
      decode: async (_t, vin) => ({ ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: false, timings: { pull_gate: 31.4, provider: 812.6 } }),
    }));
    expect(out.body.timings_ms).toMatchObject({ pull_gate: 31, decode: 813 });
  });

  it("waits for the ledger to settle before it answers", async () => {
    let settledAt = 0;
    let step = 0;
    const settle = new Promise((r) => setTimeout(() => { settledAt = ++step; r(null); }, 30));
    const out = await runInstantVin({ vin: QX60 }, deps({ decode: async (_t, vin) => ({ ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: false, settle }) }));
    const answeredAt = ++step;
    expect(out.body.state).toBe("complete");
    expect(settledAt).toBe(1);
    expect(answeredAt).toBe(2);
    let refusedSettled = false;
    const refused = await runInstantVin({ vin: QX60 }, deps({
      decode: async () => ({ ok: false, reason: "provider_error", settle: new Promise((r) => setTimeout(() => { refusedSettled = true; r(null); }, 20)) }),
    }));
    expect(refused.body.state).toBe("unavailable");
    expect(refusedSettled).toBe(true);
  });

  it("a failed inventory read or a thrown decode never buys or answers a sticker", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({ inventory: async () => { throw new Error("db"); } }, calls));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "lookup_failure", reason: "inventory_unconfirmed" });
    expect(calls.decode).toBe(0);
    const thrown = await runInstantVin({ vin: QX60 }, deps({ decode: async () => { throw new Error("x"); } }));
    expect(thrown.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "provider_error" });
  });
});

describe("the pull ledger's answers reach the caller", () => {
  const cases: Array<[DecodeOutcome, Record<string, unknown>]> = [
    [{ ok: false, reason: "in_flight", retryAfterSeconds: 87 }, { state: "unavailable", reason: "in_flight", retry_after_seconds: 87 }],
    [{ ok: false, reason: "duplicate_recent_pull", retryAfterSeconds: 2999 }, { state: "unavailable", reason: "duplicate_recent_pull", retry_after_seconds: 2999 }],
    [{ ok: false, reason: "in_flight" }, { state: "unavailable", reason: "in_flight" }],
    [{ ok: false, reason: "budget_refused", detail: "pull_emergency_stop" }, { state: "disabled", reason: "budget_refused", detail: "pull_emergency_stop" }],
    [{ ok: false, reason: "budget_refused", detail: "pull_product_disabled" }, { state: "disabled", reason: "budget_refused", detail: "pull_product_disabled" }],
    [{ ok: false, reason: "budget_refused", detail: "pull_daily_cap" }, { state: "disabled", reason: "budget_refused", detail: "pull_daily_cap" }],
    [{ ok: false, reason: "budget_refused", detail: "pull_tenant_daily_cap" }, { state: "disabled", reason: "budget_refused", detail: "pull_tenant_daily_cap" }],
  ];
  for (const [outcome, body] of cases) {
    it(`${outcome.ok ? "" : `${outcome.reason} ${outcome.detail ?? outcome.retryAfterSeconds ?? ""}`}`.trim(), async () => {
      const out = await runInstantVin({ vin: QX60 }, deps({ decode: async () => outcome }));
      expect(out).toEqual({ status: 200, body: { contract: "instant-vin/1", ...body } });
    });
  }
});

describe("a sister app reaches only a rooftop that bound it", () => {
  const sister = { authorize: async () => ({ tenantId: "harte", via: "sister_app" as const }) };
  for (const autofilm of [undefined, false]) {
    it(`sister_apps.autofilm ${String(autofilm)}: refused before inventory, the pull ledger or the provider`, async () => {
      const calls = fresh();
      const out = await runInstantVin({ vin: QX60 }, deps({ ...sister, switches: async (tid) => { calls.switches.push(tid); return { master: true, rooftop: true, automaticMiss: true, autofilm }; } }, calls));
      expect(out).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "unauthorized", reason: "sister_app_not_enabled" } });
      expect(calls).toMatchObject({ inventory: 0, decode: 0, epa: 0, nhtsa: 0, stage: 0 });
    });
  }

  it("a forged tenant_id is checked against that tenant's own binding", async () => {
    const calls = fresh();
    const bound: Record<string, boolean> = { harte: true, other: false };
    const out = await runInstantVin({ vin: QX60 }, deps({
      authorize: async () => ({ tenantId: "other", via: "sister_app" }),
      switches: async (tid) => { calls.switches.push(tid); return { master: true, rooftop: true, automaticMiss: true, autofilm: bound[tid] === true }; },
    }, calls));
    expect(out.body.reason).toBe("sister_app_not_enabled");
    expect(calls.switches).toEqual(["other"]);
    expect(calls).toMatchObject({ inventory: 0, decode: 0 });
  });

  it("answers unauthorized, not disabled, for an unbound rooftop that has Instant VIN off", async () => {
    const out = await runInstantVin({ vin: QX60 }, deps({ ...sister, switches: async () => ({ master: false, rooftop: false, automaticMiss: false, autofilm: false }) }));
    expect(out.body.state).toBe("unauthorized");
  });

  it("a bound rooftop decodes once, attributed to the sister app", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({ ...sister, switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: true }) }, calls));
    expect(out.body.state).toBe("complete");
    expect(calls.vias).toEqual(["sister_app"]);
  });

  it("the binding does not apply to a signed-in member", async () => {
    const out = await runInstantVin({ vin: QX60 }, deps({ switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: false }) }));
    expect(out.body.state).toBe("complete");
  });

  it("the edge function reads the binding from the rooftop's own settings, nothing else", () => {
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/autofilm: sister\.autofilm === true/);
    expect(index).toMatch(/const off = \{ master: MASTER_ON, rooftop: false, automaticMiss: false, autofilm: false \}/);
  });
});

describe("data_revision", () => {
  it("names the decode by the first 12 hex of SHA-256 over its canonical JSON", async () => {
    const payload = INSTANT_VIN_FIXTURES[QX60];
    const expected = createHash("sha256").update(canonicalJson(payload)).digest("hex").slice(0, 12);
    expect(await decodeRevision(payload)).toBe(`neovin:${expected}`);
    const out = await runInstantVin({ vin: QX60 }, deps());
    expect(out.body.data_revision).toEqual({ decode: `neovin:${expected}`, epa: "live:fueleconomy.gov", nhtsa: "live:api.nhtsa.gov", templates: "1.0.0" });
  });

  it("canonical JSON ignores key order and nothing else", () => {
    expect(canonicalJson({ b: 1, a: [{ d: null, c: "x" }], e: undefined })).toBe('{"a":[{"c":"x","d":null}],"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(canonicalJson([undefined, 1])).toBe("[null,1]");
    expect(canonicalJson("é")).toBe('"é"');
  });

  it("is none for a source that did not answer or was not asked", async () => {
    const down = await runInstantVin({ vin: QX60 }, deps({
      epa: async () => { throw new Error("503"); },
      nhtsa: async () => ({ ...NHTSA, status: "unavailable", ratings: null, matchEvidence: "request_failed" }),
    }));
    expect(down.body.data_revision).toMatchObject({ epa: "none", nhtsa: "none" });
    const timeout = await runInstantVin({ vin: QX60 }, deps({ epa: async () => ({ error: "timeout_or_network" }) }));
    expect(timeout.body.data_revision?.epa).toBe("none");
    const miss = await runInstantVin({ vin: QX60 }, deps({ epa: async () => ({ error: "no_option_match" }) }));
    expect(miss.body.data_revision?.epa).toBe("live:fueleconomy.gov");
    const calls = fresh();
    const unnamed = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: true, payload: { ...INSTANT_VIN_FIXTURES[QX60], make: "" }, fixture: true }) }, calls));
    expect(unnamed.body.data_revision).toMatchObject({ epa: "none", nhtsa: "none" });
    expect(calls).toMatchObject({ epa: 0, nhtsa: 0 });
  });
});

describe("INSTANT_VIN_REFERENCE=local", () => {
  const local = (calls: Calls, over: Partial<InstantVinDeps> = {}): Partial<InstantVinDeps> => ({
    referenceLocal: true,
    referenceRevision: () => ({ epa: "epa-2026-12-22", nhtsa: "ncap-2026-12-22" }),
    referenceEpa: async () => { calls.refEpa++; return { ...EPA, vehicleId: 7 }; },
    referenceNhtsa: async (car) => { calls.refNhtsa++; expect(car.payload).toBe(INSTANT_VIN_FIXTURES[QX60]); return { ...NHTSA, vehicleIds: [9] }; },
    ...over,
  });

  it("answers from the bundled index and records its revision", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps(local(calls), calls));
    expect(calls).toMatchObject({ refEpa: 1, refNhtsa: 1, epa: 0, nhtsa: 0 });
    expect(out.body.data_revision).toMatchObject({ epa: "local:epa-2026-12-22", nhtsa: "local:ncap-2026-12-22" });
    expect(out.body.result?.epa).toMatchObject({ status: "matched", record: { vehicleId: 7 } });
    expect(out.body.result?.nhtsa).toMatchObject({ status: "rated", vehicle_ids: [9] });
  });

  it("falls back to the live source per dataset when the index does not cover the vehicle", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps(local(calls, { referenceEpa: async () => { calls.refEpa++; return null; } }), calls));
    expect(calls).toMatchObject({ refEpa: 1, epa: 1, refNhtsa: 1, nhtsa: 0 });
    expect(out.body.data_revision).toMatchObject({ epa: "live:fueleconomy.gov", nhtsa: "local:ncap-2026-12-22" });
  });

  it("falls back when the index throws", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps(local(calls, { referenceNhtsa: async () => { calls.refNhtsa++; throw new Error("x"); } }), calls));
    expect(calls).toMatchObject({ nhtsa: 1 });
    expect(out.body.data_revision?.nhtsa).toBe("live:api.nhtsa.gov");
  });

  it("an index refusal is the index's answer, not a reason to ask live", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps(local(calls, { referenceEpa: async () => ({ error: "ambiguous_option" }) }), calls));
    expect(calls.epa).toBe(0);
    expect(out.body.result?.epa).toEqual({ status: "ambiguous", reason: "ambiguous_option" });
    expect(out.body.data_revision?.epa).toBe("local:epa-2026-12-22");
  });

  it("is not asked unless the flag is local, or for a dataset with no active revision", async () => {
    const off = fresh();
    await runInstantVin({ vin: QX60 }, deps({ ...local(off), referenceLocal: false }, off));
    expect(off).toMatchObject({ refEpa: 0, refNhtsa: 0, epa: 1, nhtsa: 1 });
    const half = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps(local(half, { referenceRevision: () => ({ epa: null, nhtsa: "ncap-2026-12-22" }) }), half));
    expect(half).toMatchObject({ refEpa: 0, epa: 1, refNhtsa: 1, nhtsa: 0 });
    expect(out.body.data_revision?.epa).toBe("live:fueleconomy.gov");
  });
});
