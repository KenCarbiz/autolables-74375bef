// Latency harness: REAL service.ts, REAL composition + preview renderer + PDF pipeline, REAL session sealing,
// REAL live NHTSA (api.nhtsa.gov). SIMULATED: NeoVIN (paid, not called), Supabase auth/DB round trips, EPA
// (fueleconomy.gov answered 503 maintenance during this run, so it is modelled; see notes).
import * as pdfLib from "pdf-lib";
import { runInstantVin, type InstantVinDeps, type DecodeOutcome } from "../../supabase/functions/instant-vin/service.ts";
import { sessionKey } from "../../supabase/functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../supabase/functions/instant-vin/fixtures.ts";
import { lookupNhtsaSafety } from "../../supabase/functions/_shared/nhtsaSafety.ts";
import { runRenderPipeline, buildRenderLayout } from "../../src/lib/factorySticker/render/contract";
import { layoutToSvg } from "../../src/lib/factorySticker/render/previewSvg";

const QX60 = "5N1DL1FS7TC000017";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const normal = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const lognormal = (median: number, sigma: number) => median * Math.exp(sigma * normal());
const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const KEY = await sessionKey("bench-session-key-0123456789abcdef0123456789");
const DB = () => lognormal(45, 0.4); // one Supabase round trip from an edge function (modelled)

function deps(neovinMedian: number, epaMedian: number): InstantVinDeps {
  return {
    now: () => new Date().toISOString(),
    authorize: async () => { await sleep(lognormal(110, 0.35)); return { tenantId: "t1", via: "sister_app" }; },
    switches: async () => { await sleep(DB()); return { master: true, rooftop: true, automaticMiss: true }; },
    inventory: async () => { await sleep(DB()); return "confirmed_miss"; },
    decode: async (): Promise<DecodeOutcome> => {
      await sleep(DB()); await sleep(DB()); // claim + provider admit
      await sleep(Math.min(lognormal(neovinMedian, 0.35), 4500));
      await sleep(DB()); // settle + record
      return { ok: true, payload: INSTANT_VIN_FIXTURES[QX60], fixture: true };
    },
    epa: async () => { await sleep(lognormal(epaMedian, 0.5)); return { error: "no_option_match" }; },
    nhtsa: (car) => lookupNhtsaSafety({ ...car, year: "2025" }), // LIVE
    renderPreview: async (data, theme) => { const m = buildRenderLayout(data, theme); return { previewSvg: layoutToSvg(m), pages: m.pages.length, fitOk: m.fit.ok }; },
    render: (data, theme) => runRenderPipeline(data, theme, pdfLib as never),
    sessionKey: KEY, sessionTtlMs: 1800000, enrichBudgetMs: 1500, enrichFullBudgetMs: 8000,
    inflight: new Map(), log: () => {},
  };
}

const N = Number(process.env.N || 40);
const rows: string[] = [];
for (const neovin of [1500, 2500, 3500]) {
  const first: number[] = [], reuse: number[] = [], deferred = { epa: 0, nhtsa: 0 };
  for (let i = 0; i < N; i++) {
    const d = deps(neovin, 900);
    const t = performance.now();
    const a = await runInstantVin({ vin: QX60 }, d);
    first.push(performance.now() - t);
    if (a.body.enrichment?.epa === "deferred") deferred.epa++;
    if (a.body.enrichment?.nhtsa === "deferred") deferred.nhtsa++;
    const t2 = performance.now();
    const b = await runInstantVin({ vin: QX60, want: "pdf", session: a.body.session }, d);
    reuse.push(performance.now() - t2);
    if (!b.body.sticker?.pdf_base64) throw new Error("no pdf on reuse");
  }
  rows.push(`NeoVIN median ${neovin}ms (simulated) | first-time preview p50 ${q(first,.5).toFixed(0)} p95 ${q(first,.95).toFixed(0)} p99 ${q(first,.99).toFixed(0)} max ${Math.max(...first).toFixed(0)} ms | session PDF p50 ${q(reuse,.5).toFixed(0)} p95 ${q(reuse,.95).toFixed(0)} ms | EPA deferred ${deferred.epa}/${N}, NHTSA deferred ${deferred.nhtsa}/${N}`);
  console.log(rows[rows.length - 1]);
}
