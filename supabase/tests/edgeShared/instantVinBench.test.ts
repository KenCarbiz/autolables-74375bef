// @vitest-environment node
// Stage timings of the instant path on this machine, through runInstantVin
// with the real compose and the real renderer. The decode is answered from
// memory (the synthetic fixtures, and the ten authentic INFINITI decodes
// already in the repository) and the database, EPA and NHTSA are fakes that
// answer at once, so provider and network latency are NOT included.
// Skipped unless INSTANT_VIN_BENCH=1; writes INSTANT_VIN_BENCH_OUT.
//   INSTANT_VIN_BENCH=1 INSTANT_VIN_BENCH_OUT=/path/bench.json bunx vitest run supabase/tests/edgeShared/instantVinBench.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import os from "node:os";
import * as pdfLib from "pdf-lib";
import { runInstantVin, type DecodeOutcome, type InstantVinDeps } from "../../functions/instant-vin/service.ts";
import { sessionKey } from "../../functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import type { EpaInput, NhtsaInput } from "../../functions/instant-vin/contract.ts";
import { buildRenderLayout, runRenderPipeline } from "../../functions/_shared/factorySticker/lib/render/contract.ts";
import { layoutToSvg } from "../../functions/_shared/factorySticker/lib/render/previewSvg.ts";
import type { PdfLibModule } from "../../functions/_shared/factorySticker/lib/render/toPdf.ts";
import { NHTSA_SAFETY_VERSION } from "../../functions/_shared/nhtsaSafety.ts";
import { INFINITI_QX_REFERENCES, type Stars } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references";

const RUN = process.env.INSTANT_VIN_BENCH === "1";
const OUT = process.env.INSTANT_VIN_BENCH_OUT ?? "";
const ITERATIONS = Number(process.env.INSTANT_VIN_BENCH_ITERATIONS ?? 50);
const WARMUP = 3;
const LIB = pdfLib as unknown as PdfLibModule;
const NOW = "2026-12-22T00:00:00.000Z";
const KEY = await sessionKey("bench-session-key-0123456789abcdef0123456789");

interface Subject { vin: string; label: string; payload: Record<string, unknown>; epa: EpaInput; nhtsa: NhtsaInput }
const seat = (s: Stars) => (s === null ? "not_rated" as const : s);
const epaRecord = (o: { city: number; highway: number; combined: number; annualFuelCost: number; ghg: number; co2: number }): EpaInput => ({
  vehicleId: 1, matchedOption: "bench", city: o.city, highway: o.highway, combined: o.combined, annualFuelCost: o.annualFuelCost,
  co2TailpipeGpm: o.co2, ghgScore: o.ghg, rangeMiles: null, fuelType: "Premium", atvType: null,
  matchBasis: { matcher_version: "epa-match-v8", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: null, candidates: 1 },
  matcherVersion: "epa-match-v8", source: "fueleconomy.gov", checkedAt: NOW,
} as EpaInput);
const nhtsaRecord = (r: Record<string, Stars | number>): NhtsaInput => ({
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
  ratings: { overall: seat(r.overall as Stars), frontalDriver: seat(r.frontalDriver as Stars), frontalPassenger: seat(r.frontalPassenger as Stars),
    sideFront: seat(r.sideFront as Stars), sideRear: seat(r.sideRear as Stars), rollover: seat(r.rollover as Stars) },
  safetyConcerns: [], vehicleIds: [1], vehicleDescriptions: ["bench"], matchEvidence: "single_variant",
});

function subjects(): Subject[] {
  const real = JSON.parse(gunzipSync(readFileSync(resolve("src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;
  return [
    ...Object.entries(INSTANT_VIN_FIXTURES).map(([vin, payload]) => ({
      vin, label: `synthetic ${payload.year} ${payload.make} ${payload.model}`, payload,
      epa: epaRecord({ city: 22, highway: 28, combined: 24, annualFuelCost: 2450, ghg: 5, co2: 368 }),
      nhtsa: nhtsaRecord({ overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 }),
    })),
    ...INFINITI_QX_REFERENCES.map((ref) => ({
      vin: ref.vin, label: `authentic ${ref.titleYear} INFINITI ${ref.model} ${ref.titleTrim}`, payload: real[ref.vin],
      epa: epaRecord({ city: ref.epa.city, highway: ref.epa.highway, combined: ref.epa.combined, annualFuelCost: ref.epa.annualFuelCost, ghg: ref.epa.ghg, co2: ref.epa.co2 }),
      nhtsa: nhtsaRecord(ref.nhtsa as unknown as Record<string, Stars>),
    })),
  ];
}

type Mode = "lookup_preview" | "lookup_want_pdf" | "lookup_preview_unconfigured" | "session_preview" | "session_pdf";
const MODES: Mode[] = ["lookup_preview", "lookup_want_pdf", "lookup_preview_unconfigured", "session_preview", "session_pdf"];

const depsFor = (s: Subject, sink: (t: Record<string, number>) => void, key: CryptoKey | null = KEY): InstantVinDeps => ({
  now: () => NOW,
  authorize: async () => ({ tenantId: "11111111-1111-1111-1111-111111111111", via: "member" }),
  switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
  inventory: async () => "confirmed_miss",
  decode: async () => ({ ok: true, payload: s.payload, fixture: true }),
  epa: async () => s.epa,
  nhtsa: async () => s.nhtsa,
  renderPreview: async (data, theme) => {
    const m = buildRenderLayout(data, theme);
    return { previewSvg: m.fit.ok ? layoutToSvg(m) : "", pages: m.pages.length, fitOk: m.fit.ok };
  },
  render: (data, theme) => runRenderPipeline(data, theme, LIB),
  sessionKey: key,
  sessionTtlMs: 30 * 60 * 1000,
  enrichBudgetMs: 1500,
  enrichFullBudgetMs: 8000,
  inflight: new Map<string, Promise<DecodeOutcome>>(),
  log: () => {},
  clock: () => performance.now(),
  observe: (t) => sink(t),
});

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
const round = (n: number) => Math.round(n * 1000) / 1000;
function summarize(samples: Array<Record<string, number>>) {
  const keys = [...new Set(samples.flatMap((s) => Object.keys(s)))].filter((k) => k !== "compose_render").sort();
  return Object.fromEntries(keys.map((k) => {
    const v = samples.map((s) => s[k]).filter((x) => typeof x === "number").sort((a, b) => a - b);
    return [k, { n: v.length, p50: round(pct(v, 50)), p95: round(pct(v, 95)), min: round(v[0]), max: round(v[v.length - 1]), mean: round(v.reduce((a, b) => a + b, 0) / v.length) }];
  }));
}

describe.skipIf(!RUN)("instant-vin stage timings on this machine", () => {
  it("50 iterations per fixture VIN per mode", async () => {
    expect(OUT, "set INSTANT_VIN_BENCH_OUT").not.toBe("");
    const load0 = os.loadavg();
    const started = new Date().toISOString();
    const perVin: Record<string, unknown> = {};
    const pooled: Record<Mode, Array<Record<string, number>>> = { lookup_preview: [], lookup_want_pdf: [], lookup_preview_unconfigured: [], session_preview: [], session_pdf: [] };
    for (const s of subjects()) {
      const probe = await runInstantVin({ vin: s.vin, want: "pdf" }, depsFor(s, () => {}));
      const token = probe.body.session;
      const sizes = {
        state: probe.body.state, template: probe.body.result?.template,
        preview_svg_bytes: probe.body.sticker?.preview_svg ? Buffer.byteLength(probe.body.sticker.preview_svg) : null,
        pdf_bytes: probe.body.sticker?.pdf_base64 ? Buffer.from(probe.body.sticker.pdf_base64, "base64").length : null,
        session_chars: token ? token.length : null,
      };
      const modes: Record<string, unknown> = {};
      for (const mode of MODES) {
        if (mode.startsWith("session") && !token) { modes[mode] = "not applicable: no session was issued"; continue; }
        const samples: Array<Record<string, number>> = [];
        const one = async (keep: boolean) => {
          const sink = (t: Record<string, number>) => { if (keep) samples.push(t); };
          const d = depsFor(s, sink, mode === "lookup_preview_unconfigured" ? null : KEY);
          const out = mode === "lookup_preview" || mode === "lookup_preview_unconfigured" ? await runInstantVin({ vin: s.vin }, d)
            : mode === "lookup_want_pdf" ? await runInstantVin({ vin: s.vin, want: "pdf" }, d)
            : await runInstantVin({ vin: s.vin, session: token, want: mode === "session_pdf" ? "pdf" : "preview" }, d);
          expect(out.status).toBe(200);
        };
        for (let i = 0; i < WARMUP; i++) await one(false);
        for (let i = 0; i < ITERATIONS; i++) await one(true);
        pooled[mode].push(...samples);
        modes[mode] = summarize(samples);
      }
      perVin[s.vin] = { label: s.label, ...sizes, modes };
    }
    const report = {
      generated_at: new Date().toISOString(), started_at: started,
      what: "runInstantVin per request, unrounded stage timings in milliseconds (performance.now), real composeInstantVin and the real factory-sticker renderer and PDF writer (pdf-lib 1.17.1)",
      not_included: "Provider (NeoVIN) latency, database round trips, EPA and NHTSA network latency, HTTP and edge cold start: every one of those is a fake that answers at once. decode, pull_gate, authorize, switches, inventory, epa and nhtsa therefore measure only in-process overhead.",
      method: { iterations_per_vin_per_mode: ITERATIONS, warmup_per_vin_per_mode: WARMUP, percentile: "nearest rank", sequential: true, fresh_inflight_map_per_request: true, session_sealed_on_lookups: true },
      modes: {
        lookup_preview: "lookup, want preview: decode, enrich, compose, SVG preview, seal the session; no PDF",
        lookup_want_pdf: "lookup, want pdf: as above through runRenderPipeline, SVG and PDF from one layout",
        lookup_preview_unconfigured: "lookup, want preview, INSTANT_VIN_SESSION_KEY not configured: no session can be issued, so the one paid answer carries the PDF (runRenderPipeline) and nothing is sealed",
        session_preview: "the session presented again, want preview: open, compose, SVG; no inventory, decode or enrichment",
        session_pdf: "the session presented again, want pdf (print and share): open, compose, SVG and PDF; no inventory, decode or enrichment",
      },
      machine: {
        platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu_model: os.cpus()[0]?.model ?? null, logical_cpus: os.cpus().length,
        total_memory_gb: round(os.totalmem() / 1024 ** 3), node: process.version, vitest_environment: "node",
        loadavg_start: load0.map(round), loadavg_end: os.loadavg().map(round),
        note: "Shared sandbox; other build agents were running on the same machine, so absolute numbers carry that noise. Not a Supabase edge isolate: Deno on the edge was not measured.",
      },
      pooled_all_vins: Object.fromEntries(MODES.map((m) => [m, summarize(pooled[m])])),
      pdf_inline_added_ms: (() => {
        const a = summarize(pooled.lookup_preview) as Record<string, { p50: number; p95: number }>;
        const b = summarize(pooled.lookup_preview_unconfigured) as Record<string, { p50: number; p95: number }>;
        return {
          what: "lookup_preview_unconfigured minus lookup_preview: the added server time of carrying the PDF in the one paid answer (render grows, seal is skipped)",
          total_p50: round(b.total.p50 - a.total.p50), total_p95: round(b.total.p95 - a.total.p95),
          render_p50: round(b.render.p50 - a.render.p50), render_p95: round(b.render.p95 - a.render.p95),
        };
      })(),
      per_vin: perVin,
    };
    writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  }, 30 * 60 * 1000);
});
