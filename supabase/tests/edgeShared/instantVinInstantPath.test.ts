// @vitest-environment node
// The instant path on the converged service: one decode per tenant and VIN
// whatever each caller wants, the preview before any PDF, the PDF only when
// asked and drawn from the same layout, the sister-app binding before any
// spend (session reuse included), the data revision on every result, the
// optional bundled reference index inside the enrichment budget, and the
// per-stage timings. Real compose and real renderer; fakes only for the
// database and the network.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { claimsProbe, runInstantVin, type DecodeOutcome, type InstantVinDeps, type InstantVinResponse } from "../../functions/instant-vin/service.ts";
import { openSession, sessionKey } from "../../functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { composeInstantVin, INSTANT_VIN_TEMPLATES_REVISION, type EpaInput, type NhtsaInput } from "../../functions/instant-vin/contract.ts";
import { canonicalJson, decodeRevision } from "../../functions/instant-vin/revision.ts";
import { bundledSource, configureReference, referenceDiagnostics, referenceEpa, referenceNhtsa, referenceRevision } from "../../functions/instant-vin/reference/index.ts";
import { BUNDLED_PACK } from "../../functions/instant-vin/reference/bundled.ts";
import { buildRenderLayout, runRenderPipeline } from "../../functions/_shared/factorySticker/lib/render/contract.ts";
import { layoutToSvg } from "../../functions/_shared/factorySticker/lib/render/previewSvg.ts";
import type { PdfLibModule } from "../../functions/_shared/factorySticker/lib/render/toPdf.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaFacts, type NhtsaSafetyRecord } from "../../functions/_shared/nhtsaSafety.ts";
import type { EpaRecord } from "../../functions/_shared/epaLookup.ts";
import { INFINITI_QX_REFERENCES, type Stars } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references";
import { RENDERER_VERSION } from "../../../src/lib/factorySticker/render/contract";

const QX60 = "5N1DL1FS7TC000017";
const NOW = "2026-12-22T00:00:00.000Z";
const LIB = pdfLib as unknown as PdfLibModule;
const KEY = await sessionKey("instant-path-session-key-0123456789abcdef");

const EPA: EpaRecord = {
  vehicleId: 49001, matchedOption: "2026 INFINITI QX60 AWD", city: 22, highway: 28, combined: 24, annualFuelCost: 2450,
  co2TailpipeGpm: 368, ghgScore: 5, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
  matchBasis: { matcher_version: "epa-match-v8", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "2.0", candidates: 1 },
  matcherVersion: "epa-match-v8", source: "fueleconomy.gov", checkedAt: NOW,
};
const NHTSA: NhtsaSafetyRecord = {
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
  ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
  safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
};

interface Calls { switches: string[]; inventory: number; decode: number; epa: number; nhtsa: number; refEpa: number; refNhtsa: number; preview: number; pdf: number; vias: string[] }
const fresh = (): Calls => ({ switches: [], inventory: 0, decode: 0, epa: 0, nhtsa: 0, refEpa: 0, refNhtsa: 0, preview: 0, pdf: 0, vias: [] });
const deps = (over: Partial<InstantVinDeps> = {}, calls: Calls = fresh()): InstantVinDeps => ({
  now: () => NOW,
  authorize: async () => ({ tenantId: "t1", via: "member" }),
  switches: async (tid) => { calls.switches.push(tid); return { master: true, rooftop: true, automaticMiss: true }; },
  inventory: async () => { calls.inventory++; return "confirmed_miss"; },
  decode: async (_t, vin, ctx): Promise<DecodeOutcome> => {
    calls.decode++;
    calls.vias.push(ctx.via);
    await new Promise((r) => setTimeout(r, 5));
    const payload = INSTANT_VIN_FIXTURES[vin];
    return payload ? { ok: true, payload, fixture: true } : { ok: false, reason: "provider_unsupported" };
  },
  epa: async () => { calls.epa++; return EPA; },
  nhtsa: async () => { calls.nhtsa++; return NHTSA; },
  renderPreview: async (data, theme) => {
    calls.preview++;
    const m = buildRenderLayout(data, theme);
    return { previewSvg: m.fit.ok ? layoutToSvg(m) : "", pages: m.pages.length, fitOk: m.fit.ok };
  },
  render: async (data, theme) => { calls.pdf++; return runRenderPipeline(data, theme, LIB); },
  sessionKey: KEY,
  sessionTtlMs: 30 * 60 * 1000,
  enrichBudgetMs: 1500,
  enrichFullBudgetMs: 8000,
  inflight: new Map<string, Promise<DecodeOutcome>>(),
  log: () => {},
  ...over,
});

describe("the preview is the full pipeline without the PDF step", () => {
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
    it(`${c.name}: the preview's layout and SVG are the PDF pipeline's`, async () => {
      const composed = composeInstantVin({ vin: c.vin, payload: c.payload, epa: c.epa, nhtsa: c.nhtsa, now: NOW, fixture: true });
      expect(composed.render).not.toBeNull();
      const { data, theme } = composed.render!;
      const full = await runRenderPipeline(data, theme, LIB);
      expect(full.layout.fit.ok).toBe(true);
      expect(full.pdfBytes.length).toBeGreaterThan(1000);
      const model = buildRenderLayout(data, theme);
      expect(model.pages.length).toBe(full.layout.pages);
      expect(model.fit).toEqual(full.layout.fit);
      expect(model.drawnStrings).toEqual(full.layout.drawnStrings);
      expect(layoutToSvg(model)).toBe(full.previewSvg);
    });
  }

  it("the session's PDF is byte for byte the PDF a fresh want=pdf draws, beside the same preview", async () => {
    const preview = await runInstantVin({ vin: QX60 }, deps());
    const fromSession = await runInstantVin({ vin: QX60, want: "pdf", session: preview.body.session }, deps());
    const direct = await runInstantVin({ vin: QX60, want: "pdf" }, deps());
    expect(fromSession.body.sticker?.pdf_base64).toBe(direct.body.sticker?.pdf_base64);
    expect(fromSession.body.sticker?.preview_svg).toBe(preview.body.sticker?.preview_svg);
    expect(fromSession.body.result).toEqual(preview.body.result);
  });
});

describe("one decode per tenant and VIN, the PDF only when asked", () => {
  it("a preview lookup draws the preview and never builds a PDF", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({}, calls));
    expect(out.body.sticker?.preview_svg).toContain(QX60);
    expect(out.body.sticker?.pdf_base64).toBeUndefined();
    expect(calls).toMatchObject({ decode: 1, preview: 1, pdf: 0 });
  });

  it("want pdf builds it once, from the same pipeline as the preview SVG it carries", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, deps({}, calls));
    expect(Buffer.from(out.body.sticker!.pdf_base64!, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    expect(calls).toMatchObject({ decode: 1, preview: 0, pdf: 1 });
  });

  it("a preview and two PDFs scanned together share one decode and one inventory read", async () => {
    const calls = fresh();
    const d = deps({}, calls);
    const [data, pdf, pdf2] = await Promise.all([
      runInstantVin({ vin: QX60, want: "data" }, d), runInstantVin({ vin: QX60, want: "pdf" }, d), runInstantVin({ vin: QX60, want: "pdf" }, d),
    ]);
    expect(calls).toMatchObject({ decode: 1 });
    expect(data.body.sticker?.pdf_base64).toBeUndefined();
    expect(pdf.body.sticker?.pdf_base64).toBe(pdf2.body.sticker?.pdf_base64);
    expect(pdf.body.sticker?.preview_svg).toBe(data.body.sticker?.preview_svg);
    expect(pdf.body.result).toEqual(data.body.result);
    expect(pdf.body.data_revision).toEqual(data.body.data_revision);
    expect(d.inflight.size).toBe(0);
  });

  it("preview, PDF, print and share from one session: one decode, no second inventory read, no enrichment", async () => {
    const calls = fresh();
    const d = deps({}, calls);
    const first = await runInstantVin({ vin: QX60 }, d);
    for (let i = 0; i < 3; i++) await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, d);
    await runInstantVin({ vin: QX60, session: first.body.session }, d);
    expect(calls).toMatchObject({ decode: 1, inventory: 1, epa: 1, nhtsa: 1, pdf: 3, preview: 2 });
  });

  it("a PDF that fails to build answers unsupported without a sticker", async () => {
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, deps({ render: async () => { throw new Error("pdf"); } }));
    expect(out.body.state).toBe("unsupported");
    expect(out.body.sticker).toBeNull();
  });

  it("reports every stage, rounded to whole milliseconds, on fresh and session answers", async () => {
    const seen: Array<Record<string, number>> = [];
    const d = deps({ observe: (t) => seen.push(t) });
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, d);
    const t = out.body.timings_ms!;
    for (const k of ["authorize", "switches", "inventory", "decode", "epa", "nhtsa", "enrich", "compose", "render", "compose_render", "seal", "total"]) {
      expect(Number.isInteger(t[k]), k).toBe(true);
      expect(t[k]).toBeGreaterThanOrEqual(0);
    }
    expect(t.total).toBeGreaterThanOrEqual(t.decode);
    const again = await runInstantVin({ vin: QX60, want: "pdf", session: out.body.session }, d);
    expect(Object.keys(again.body.timings_ms!).sort()).toEqual(["authorize", "compose", "compose_render", "open", "render", "switches", "total"]);
    expect(seen).toHaveLength(2);
    expect(seen[0].total).toBeGreaterThan(0);
  });

  it("a failed inventory read or a thrown decode never buys or answers a sticker", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({ inventory: async () => { throw new Error("db"); } }, calls));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "lookup_failure", reason: "inventory_unconfirmed" });
    expect(calls.decode).toBe(0);
    const d = deps({ decode: async () => { throw new Error("x"); } });
    const thrown = await runInstantVin({ vin: QX60 }, d);
    expect(thrown.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "provider_error" });
    expect(d.inflight.size).toBe(0);
  });
});

describe("a sister app reaches only a rooftop that bound it", () => {
  const sister = { authorize: async () => ({ tenantId: "harte", via: "sister_app" as const }) };
  for (const autofilm of [undefined, false]) {
    it(`sister_apps.autofilm ${String(autofilm)}: refused before inventory, the ledger or the provider`, async () => {
      const calls = fresh();
      const out = await runInstantVin({ vin: QX60 }, deps({ ...sister, switches: async (tid) => { calls.switches.push(tid); return { master: true, rooftop: true, automaticMiss: true, autofilm }; } }, calls));
      expect(out).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "unauthorized", reason: "sister_app_not_enabled" } });
      expect(calls).toMatchObject({ inventory: 0, decode: 0, epa: 0, nhtsa: 0, preview: 0, pdf: 0 });
    });
  }

  it("an unbound rooftop cannot reuse a session either, even one its own decode issued", async () => {
    const bound = { ...sister, switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: true }) };
    const first = await runInstantVin({ vin: QX60 }, deps(bound));
    expect(first.body.session).toMatch(/^ivs1\./);
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, deps({ ...sister, switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: false }) }, calls));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "unauthorized", reason: "sister_app_not_enabled" });
    expect(calls).toMatchObject({ preview: 0, pdf: 0, decode: 0 });
    const reused = await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, deps(bound));
    expect(reused.body).toMatchObject({ session_reuse: "reused", state: "complete" });
  });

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

// AF2-04: AutoFilm's iPhone client decodes ratings.overall as an optional number and drops the whole
// paid result on the string "not_rated". Both AutoFilm clients read "not rated" from nhtsa.status.
describe("a sister app is sent a number or null for the NHTSA overall rating", () => {
  const unrated: NhtsaSafetyRecord = { ...NHTSA, ratings: { ...NHTSA.ratings!, overall: "not_rated" } };
  const bound: Partial<InstantVinDeps> = {
    authorize: async () => ({ tenantId: "harte", via: "sister_app" }),
    switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: true }),
  };
  const rated = (overall: unknown) => ({ status: "rated", ratings: { ...NHTSA.ratings!, overall }, vehicle_ids: [20417], evidence: "single_variant" });
  // Everything but the sealed token (a random IV), the timings and result.nhtsa.
  const rest = (r: InstantVinResponse) => {
    const { session: _s, timings_ms: _t, result, ...body } = r.body;
    const { nhtsa: _n, ...others } = result!;
    return { status: r.status, body, result: others };
  };

  it("preview, pdf and enrich carry overall null with status rated; the drawing, the PDF and the session are unchanged", async () => {
    const d = (over: Partial<InstantVinDeps> = {}) => deps({ nhtsa: async () => unrated, ...over });
    for (const want of ["preview", "pdf"] as const) {
      const member = await runInstantVin({ vin: QX60, want }, d());
      const sister = await runInstantVin({ vin: QX60, want }, d(bound));
      expect(member.body.result?.nhtsa, want).toEqual(rated("not_rated"));
      expect(sister.body.result?.nhtsa, want).toEqual(rated(null));
      expect(JSON.stringify(sister.body.result?.nhtsa)).toContain('"overall":null');
      expect(rest(sister), want).toEqual(rest(member));
      expect(sister.body.sticker?.preview_svg.length).toBeGreaterThan(1000);
      const opened = await openSession(KEY, sister.body.session, { tenantId: "harte", vin: QX60, now: NOW });
      expect(opened.ok && opened.session.nhtsa?.ratings).toEqual(unrated.ratings);
      for (const again of ["preview", "pdf", "enrich"] as const) {
        const fromSession = await runInstantVin({ vin: QX60, want: again, session: sister.body.session }, d(bound));
        expect(fromSession.body.result?.nhtsa, again).toEqual(rated(null));
        expect(fromSession.body.sticker?.preview_svg, again).toBe(member.body.sticker?.preview_svg);
        if (again === "pdf" && want === "pdf") expect(fromSession.body.sticker?.pdf_base64).toBe(member.body.sticker?.pdf_base64);
      }
    }
    expect(unrated.ratings?.overall).toBe("not_rated");
  });

  it("a signed-in member's answer for the same vehicle is unchanged, fresh and from its session", async () => {
    const member = await runInstantVin({ vin: QX60 }, deps({ nhtsa: async () => unrated }));
    expect(JSON.stringify(member.body.result?.nhtsa)).toBe(
      '{"status":"rated","ratings":{"overall":"not_rated","frontalDriver":4,"frontalPassenger":5,"sideFront":5,"sideRear":5,"rollover":4},"vehicle_ids":[20417],"evidence":"single_variant"}',
    );
    for (const want of ["preview", "pdf", "enrich"] as const) {
      const again = await runInstantVin({ vin: QX60, want, session: member.body.session }, deps());
      expect(again.body.result?.nhtsa, want).toEqual(rated("not_rated"));
    }
  });

  it("a numeric overall, a seat that is not rated and every other NHTSA status reach the sister app as they are", async () => {
    const numeric = await runInstantVin({ vin: QX60 }, deps(bound));
    expect(numeric.body.result?.nhtsa).toEqual(rated(5));
    const seat: NhtsaSafetyRecord = { ...NHTSA, ratings: { ...NHTSA.ratings!, rollover: "not_rated" } };
    expect((await runInstantVin({ vin: QX60 }, deps({ ...bound, nhtsa: async () => seat }))).body.result?.nhtsa)
      .toMatchObject({ status: "rated", ratings: { overall: 5, rollover: "not_rated" } });
    const none: NhtsaSafetyRecord = { ...NHTSA, status: "not_rated", ratings: { overall: "not_rated", frontalDriver: "not_rated", frontalPassenger: "not_rated", sideFront: "not_rated", sideRear: "not_rated", rollover: "not_rated" } };
    expect((await runInstantVin({ vin: QX60 }, deps({ ...bound, nhtsa: async () => none }))).body.result?.nhtsa)
      .toEqual({ status: "not_rated", reason: "nhtsa_lists_variant_unrated" });
    const missing: NhtsaSafetyRecord = { ...NHTSA, ratings: { ...NHTSA.ratings!, overall: null } };
    expect((await runInstantVin({ vin: QX60 }, deps({ ...bound, nhtsa: async () => missing }))).body.result?.nhtsa).toEqual(rated(null));
    const refused = await runInstantVin({ vin: QX60 }, deps({ ...bound, decode: async () => ({ ok: false, reason: "provider_timeout" }) }));
    expect(refused.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "provider_timeout" });
  });
});

// PERF2-3: fueleconomy.gov answering 503 (or timing out) cost every first-time lookup its wait.
describe("an EPA source that failed is not waited on again in this isolate", () => {
  const down: EpaInput = { error: "timeout_or_network", detail: "fueleconomy_503" };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("after one failure a lookup and an enrichment skip EPA; after the window they ask again, and a success closes the breaker", async () => {
    let now = 0;
    const epaBreaker = claimsProbe(120_000, () => now);
    const calls = fresh();
    let answer = async (): Promise<EpaInput> => { await sleep(150); return down; };
    const d = () => deps({ epaBreaker, epa: () => { calls.epa++; return answer(); } }, calls);
    const first = await runInstantVin({ vin: QX60 }, d());
    expect(first.body.enrichment).toEqual({ epa: "unavailable", nhtsa: "complete" });
    expect(first.body.result?.epa).toEqual({ status: "source_unavailable", reason: "timeout_or_network", detail: "fueleconomy_503" });
    expect(first.body.timings_ms!.epa).toBeGreaterThanOrEqual(140);

    const second = await runInstantVin({ vin: QX60 }, d());
    expect(calls.epa).toBe(1);
    expect(second.body.enrichment).toEqual({ epa: "unavailable", nhtsa: "complete" });
    expect(second.body.result?.epa).toEqual({ status: "source_unavailable", reason: "timeout_or_network", detail: "breaker_open" });
    expect(second.body.data_revision?.epa).toBe("none");
    expect(second.body.timings_ms!.enrich).toBeLessThan(100);
    expect(second.body.sticker?.preview_svg).toContain(QX60);

    const held = await runInstantVin({ vin: QX60, want: "enrich", session: second.body.session }, d());
    expect(calls.epa).toBe(1);
    expect(held.body.enrichment).toEqual({ epa: "unavailable", nhtsa: "complete" });

    now = 120_001;
    answer = async () => EPA;
    const later = await runInstantVin({ vin: QX60, want: "enrich", session: held.body.session }, d());
    expect(calls.epa).toBe(2);
    expect(later.body.enrichment).toEqual({ epa: "complete", nhtsa: "complete" });
    expect(later.body.result?.epa).toMatchObject({ status: "matched" });
    expect(later.body.data_revision?.epa).toBe("live:fueleconomy.gov");
    await runInstantVin({ vin: QX60 }, d());
    expect(calls.epa).toBe(3);
  });

  it("a thrown lookup opens it too; a failure during the window's re-check keeps it open", async () => {
    let now = 0;
    const epaBreaker = claimsProbe(120_000, () => now);
    const calls = fresh();
    const d = () => deps({ epaBreaker, epa: async () => { calls.epa++; throw new Error("socket"); } }, calls);
    for (let i = 0; i < 3; i++) expect((await runInstantVin({ vin: QX60 }, d())).body.enrichment?.epa).toBe("unavailable");
    expect(calls.epa).toBe(1);
    now = 120_001;
    await runInstantVin({ vin: QX60 }, d());
    await runInstantVin({ vin: QX60 }, d());
    expect(calls.epa).toBe(2);
  });

  it("a slow answer is not a failure: it is deferred and the next lookup still asks; a failure that arrives late opens the breaker", async () => {
    const epaBreaker = claimsProbe(120_000);
    const calls = fresh();
    const kept: Array<Promise<unknown>> = [];
    const d = (answer: EpaInput) => deps({
      epaBreaker, enrichBudgetMs: 30, defer: (p) => { kept.push(p); },
      epa: async () => { calls.epa++; await sleep(150); return answer; },
    }, calls);
    expect((await runInstantVin({ vin: QX60 }, d(EPA))).body.enrichment).toEqual({ epa: "deferred", nhtsa: "complete" });
    expect(kept).toHaveLength(1);
    await kept[0];
    expect(epaBreaker.skip()).toBe(false);
    expect((await runInstantVin({ vin: QX60 }, d(down))).body.enrichment?.epa).toBe("deferred");
    expect(calls.epa).toBe(2);
    expect(epaBreaker.skip()).toBe(false);
    await kept[1];
    expect(epaBreaker.skip()).toBe(true);
    const skipped = await runInstantVin({ vin: QX60 }, d(EPA));
    expect(skipped.body.enrichment?.epa).toBe("unavailable");
    expect(calls.epa).toBe(2);
  });

  it("one vehicle's unreadable record or a refusal by the matcher is that vehicle's answer and leaves the breaker closed", async () => {
    const epaBreaker = claimsProbe(120_000);
    const calls = fresh();
    for (const answer of [{ error: "timeout_or_network", detail: "record_unavailable" }, { error: "no_option_match" }, { error: "ambiguous_option" }, null] as EpaInput[]) {
      await runInstantVin({ vin: QX60 }, deps({ epaBreaker, epa: async () => { calls.epa++; return answer; } }, calls));
      expect(epaBreaker.skip(), JSON.stringify(answer)).toBe(false);
    }
    expect(calls.epa).toBe(4);
  });

  it("the bundled index answers whatever the breaker says, NHTSA is never skipped, and without a breaker EPA is asked every time", async () => {
    const epaBreaker = claimsProbe(120_000);
    epaBreaker.missing();
    const calls = fresh();
    const local = await runInstantVin({ vin: QX60 }, deps({
      epaBreaker, referenceLocal: true, referenceRevision: () => ({ epa: "epa-2026-12-22", nhtsa: null }),
      referenceEpa: async () => { calls.refEpa++; return EPA; },
    }, calls));
    expect(local.body.enrichment).toEqual({ epa: "complete", nhtsa: "complete" });
    expect(calls).toMatchObject({ refEpa: 1, epa: 0, nhtsa: 1 });
    const plain = fresh();
    for (let i = 0; i < 2; i++) await runInstantVin({ vin: QX60 }, deps({ epa: async () => { plain.epa++; return down; } }, plain));
    expect(plain.epa).toBe(2);
  });

  it("the edge function shares one breaker across requests in the isolate and keeps late work alive", () => {
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/^const epaBreaker = claimsProbe\(120_000\);$/m);
    expect(index).toMatch(/^    epaBreaker,\n    defer: waitUntil,$/m);
    expect(index.indexOf("const epaBreaker")).toBeLessThan(index.indexOf("Deno.serve"));
  });
});

describe("data_revision", () => {
  it("names the decode by the first 12 hex of SHA-256 over its canonical JSON", async () => {
    const payload = INSTANT_VIN_FIXTURES[QX60];
    const expected = createHash("sha256").update(canonicalJson(payload)).digest("hex").slice(0, 12);
    expect(await decodeRevision(payload)).toBe(`neovin:${expected}`);
    const out = await runInstantVin({ vin: QX60 }, deps());
    // templates is the renderer's own revision, not a constant written beside it.
    expect(out.body.data_revision).toEqual({ decode: `neovin:${expected}`, epa: "live:fueleconomy.gov", nhtsa: "live:api.nhtsa.gov", templates: INSTANT_VIN_TEMPLATES_REVISION });
  });

  it("is the same on a fresh answer and on every answer drawn from its session", async () => {
    const first = await runInstantVin({ vin: QX60 }, deps());
    for (const want of ["preview", "pdf"]) {
      const again = await runInstantVin({ vin: QX60, want, session: first.body.session }, deps({ epa: async () => { throw new Error("not asked"); } }));
      expect(again.body.data_revision).toEqual(first.body.data_revision);
    }
  });

  it("names a deferred source none, and the source that answered once enrich fills it", async () => {
    let release: (v: EpaInput) => void = () => {};
    const slow = new Promise<EpaInput>((r) => { release = r; });
    const first = await runInstantVin({ vin: QX60 }, deps({ enrichBudgetMs: 20, epa: () => slow }));
    expect(first.body.enrichment).toEqual({ epa: "deferred", nhtsa: "complete" });
    expect(first.body.data_revision).toMatchObject({ epa: "none", nhtsa: "live:api.nhtsa.gov" });
    release(EPA);
    const filled = await runInstantVin({ vin: QX60, want: "enrich", session: first.body.session }, deps());
    expect(filled.body.data_revision).toMatchObject({ epa: "live:fueleconomy.gov", nhtsa: "live:api.nhtsa.gov", decode: first.body.data_revision?.decode });
    const pdf = await runInstantVin({ vin: QX60, want: "pdf", session: filled.body.session }, deps());
    expect(pdf.body.data_revision).toEqual(filled.body.data_revision);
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
    referenceNhtsa: async (car: NhtsaFacts) => {
      calls.refNhtsa++;
      expect(car).toMatchObject({ year: "2026", make: "INFINITI", model: "QX60", body: "SUV", doors: "4" });
      return { ...NHTSA, vehicleIds: [9] };
    },
    ...over,
  });

  it("answers from the bundled index and records its revision, on the session too", async () => {
    const calls = fresh();
    const d = deps(local(calls), calls);
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(calls).toMatchObject({ refEpa: 1, refNhtsa: 1, epa: 0, nhtsa: 0 });
    expect(out.body.data_revision).toMatchObject({ epa: "local:epa-2026-12-22", nhtsa: "local:ncap-2026-12-22" });
    expect(out.body.result?.epa).toMatchObject({ status: "matched", record: { vehicleId: 7 } });
    expect(out.body.result?.nhtsa).toMatchObject({ status: "rated", vehicle_ids: [9] });
    const pdf = await runInstantVin({ vin: QX60, want: "pdf", session: out.body.session }, d);
    expect(pdf.body.data_revision).toEqual(out.body.data_revision);
    expect(calls).toMatchObject({ refEpa: 1, refNhtsa: 1 });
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

  it("the committed NHTSA index answers well inside the enrichment budget, cold, and live is never asked", async () => {
    configureReference();
    try {
      const calls = fresh();
      const out = await runInstantVin({ vin: QX60 }, deps({
        referenceLocal: true, referenceRevision, referenceEpa, referenceNhtsa,
        nhtsa: async () => { calls.nhtsa++; throw new Error("the live source must not be asked"); },
        enrichBudgetMs: 1500,
      }, calls));
      expect(calls).toMatchObject({ nhtsa: 0, epa: 1 });
      expect(out.body.enrichment).toEqual({ epa: "complete", nhtsa: "complete" });
      expect(out.body.data_revision).toMatchObject({ epa: "live:fueleconomy.gov", nhtsa: `local:${referenceRevision().nhtsa}` });
      expect(referenceRevision().nhtsa).toMatch(/^ncap-\d{8}-[0-9a-f]{8}$/);
      expect(out.body.result?.nhtsa).toMatchObject({ status: "rated", ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 4, sideFront: 5, sideRear: 5, rollover: 4 } });
      expect(out.body.timings_ms!.nhtsa).toBeLessThan(500);
    } finally {
      configureReference();
    }
  });

  it("a bundled pack that fails its integrity check leaves NHTSA to the live lookup", async () => {
    configureReference({ sources: { nhtsa_ncap: bundledSource({ ...BUNDLED_PACK, sha256: "0".repeat(64) }) } });
    try {
      const calls = fresh();
      const out = await runInstantVin({ vin: QX60 }, deps({ referenceLocal: true, referenceRevision, referenceEpa, referenceNhtsa }, calls));
      expect(calls).toMatchObject({ nhtsa: 1 });
      expect(out.body.data_revision?.nhtsa).toBe("live:api.nhtsa.gov");
      expect(Object.entries(referenceDiagnostics().failed).filter(([k]) => k.startsWith("nhtsa_ncap/")).map(([, reason]) => reason)).toEqual(["shard_integrity"]);
    } finally {
      configureReference();
    }
  });
});
