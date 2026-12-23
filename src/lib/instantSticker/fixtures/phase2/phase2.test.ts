// Artifacts the Instant Sticker fixture backend serves beside data/instant-vin/v1:
// the server's PDF for the shared ready fixture, and a partial (EPA ambiguous)
// answer for a second synthetic VIN with its own drawing and PDF. They are the
// real service output on synthetic decodes. UPDATE_INSTANT_STICKER_FIXTURES=1
// rewrites them; without it only their integrity is checked, so a change to
// the service's own interface never blocks this suite.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFERRED_VIN, LEDGER_VIN, PARTIAL_VIN, READY_VIN } from "./vins";

const DIR = __dirname;
const V1 = resolve(__dirname, "../../../../../data/instant-vin/v1");
const UPDATE = process.env.UPDATE_INSTANT_STICKER_FIXTURES === "1";
/** Only the scanner-flow artifacts (deferred enrichment, claim ledger), leaving the others as they are. */
const UPDATE_FLOW = UPDATE || process.env.UPDATE_INSTANT_STICKER_FLOW_FIXTURES === "1";
const NOW = "2026-12-22T00:00:00.000Z";

const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object" ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
      : JSON.stringify(v);

interface ServiceBody { contract: string; state: string; result?: Record<string, unknown>; sticker?: { preview_svg: string; pages: number; pdf_base64?: string } | null; timings_ms?: unknown }

describe("instant sticker phase 2 fixture artifacts", () => {
  it.runIf(UPDATE)("are regenerated from the instant-vin service", async () => {
    const pdfLib = await import("pdf-lib");
    const { runInstantVin } = await import("../../../../../supabase/functions/instant-vin/service.ts") as unknown as {
      runInstantVin: (req: Record<string, unknown>, deps: Record<string, unknown>) => Promise<{ status: number; body: ServiceBody }>;
    };
    const { INSTANT_VIN_FIXTURES } = await import("../../../../../supabase/functions/instant-vin/fixtures.ts");
    const { NHTSA_SAFETY_VERSION } = await import("../../../../../supabase/functions/_shared/nhtsaSafety.ts");
    const { runRenderPipeline } = await import("../../../factorySticker/render/contract");
    const qx60 = INSTANT_VIN_FIXTURES[READY_VIN];
    const payloads: Record<string, unknown> = { [READY_VIN]: qx60, [PARTIAL_VIN]: { ...qx60, vin: PARTIAL_VIN } };
    const epaMatched = {
      vehicleId: 49001, matchedOption: "2026 INFINITI QX60 AWD", city: 22, highway: 28, combined: 24, annualFuelCost: 2450,
      co2TailpipeGpm: 368, ghgScore: 5, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
      matchBasis: { matcher_version: "epa-match-v8", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "2.0", candidates: 1 },
      matcherVersion: "epa-match-v8", source: "fueleconomy.gov", checkedAt: NOW,
    };
    const deps = (vin: string) => ({
      now: () => NOW,
      authorize: async () => ({ tenantId: "t1", via: "member" }),
      switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
      inventory: async () => "confirmed_miss",
      decode: async () => ({ ok: true, payload: payloads[vin], fixture: true }),
      epa: async () => (vin === READY_VIN ? epaMatched : { error: "ambiguous_option" }),
      nhtsa: async () => ({
        source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
        ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
        safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
      }),
      render: (data: unknown, theme: unknown) => runRenderPipeline(data as never, theme as never, pdfLib as never),
      renderPreview: async (data: unknown, theme: unknown) => {
        const r = await runRenderPipeline(data as never, theme as never, pdfLib as never);
        return { previewSvg: r.previewSvg, pages: r.layout.pages, fitOk: r.layout.fit.ok };
      },
      sessionKey: null, sessionTtlMs: 1_800_000, enrichBudgetMs: 1500, enrichFullBudgetMs: 8000,
      inflight: new Map(),
      log: () => {},
    });

    const ready = await runInstantVin({ vin: READY_VIN, want: "pdf" }, deps(READY_VIN));
    expect(ready.body.sticker?.preview_svg).toBe(readFileSync(resolve(V1, "sticker-preview-ready.svg"), "utf8"));
    writeFileSync(resolve(DIR, "sticker-ready.pdf.b64"), `${ready.body.sticker!.pdf_base64}\n`);

    const partial = await runInstantVin({ vin: PARTIAL_VIN, want: "pdf" }, deps(PARTIAL_VIN));
    expect(partial.body.state).toBe("partial");
    writeFileSync(resolve(DIR, "sticker-preview-partial.svg"), partial.body.sticker!.preview_svg);
    writeFileSync(resolve(DIR, "sticker-partial.pdf.b64"), `${partial.body.sticker!.pdf_base64}\n`);
    const slim = JSON.parse(JSON.stringify(partial.body)) as ServiceBody;
    slim.sticker = { preview_svg: "<svg data-fixture=\"placeholder\"/>", pages: slim.sticker!.pages };
    delete slim.timings_ms;
    writeFileSync(resolve(DIR, "response-partial-lookup.json"), `${JSON.stringify({ status: partial.status, body: slim }, null, 2)}\n`);

    const revision = (vin: string) => `neovin:${createHash("sha256").update(canonical(payloads[vin])).digest("hex").slice(0, 12)}`;
    writeFileSync(resolve(DIR, "meta.json"), `${JSON.stringify({
      note: "Synthetic. decode revisions are sha256 of the sorted-key JSON of the synthetic NeoVIN payload; the server's canonical form may differ.",
      generated_from: "supabase/functions/instant-vin/service.ts with synthetic decodes",
      revisions: { [READY_VIN]: revision(READY_VIN), [PARTIAL_VIN]: revision(PARTIAL_VIN) },
    }, null, 2)}\n`);
  });

  it.runIf(UPDATE_FLOW)("regenerate the scanner-flow artifacts from the instant-vin service", async () => {
    const pdfLib = await import("pdf-lib");
    const { runInstantVin } = await import("../../../../../supabase/functions/instant-vin/service.ts") as unknown as {
      runInstantVin: (req: Record<string, unknown>, deps: Record<string, unknown>) => Promise<{ status: number; body: ServiceBody & { enrichment?: unknown } }>;
    };
    const { INSTANT_VIN_FIXTURES } = await import("../../../../../supabase/functions/instant-vin/fixtures.ts");
    const { NHTSA_SAFETY_VERSION } = await import("../../../../../supabase/functions/_shared/nhtsaSafety.ts");
    const { runRenderPipeline } = await import("../../../factorySticker/render/contract");
    const qx60 = INSTANT_VIN_FIXTURES[READY_VIN];
    const payloads: Record<string, unknown> = { [DEFERRED_VIN]: { ...qx60, vin: DEFERRED_VIN }, [LEDGER_VIN]: { ...qx60, vin: LEDGER_VIN } };
    const epaMatched = {
      vehicleId: 49001, matchedOption: "2026 INFINITI QX60 AWD", city: 22, highway: 28, combined: 24, annualFuelCost: 2450,
      co2TailpipeGpm: 368, ghgScore: 5, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
      matchBasis: { matcher_version: "epa-match-v8", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "2.0", candidates: 1 },
      matcherVersion: "epa-match-v8", source: "fueleconomy.gov", checkedAt: NOW,
    };
    // epaLate: fueleconomy.gov answers only after the first answer's budget, so the preview reports EPA deferred.
    const deps = (vin: string, epaLate: boolean) => ({
      now: () => NOW,
      authorize: async () => ({ tenantId: "t1", via: "member" }),
      switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
      inventory: async () => "confirmed_miss",
      decode: async () => ({ ok: true, payload: payloads[vin], fixture: true }),
      epa: async () => (epaLate ? new Promise((r) => setTimeout(() => r(epaMatched), 40)) : epaMatched),
      nhtsa: async () => ({
        source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
        ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
        safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
      }),
      render: (data: unknown, theme: unknown) => runRenderPipeline(data as never, theme as never, pdfLib as never),
      renderPreview: async (data: unknown, theme: unknown) => {
        const r = await runRenderPipeline(data as never, theme as never, pdfLib as never);
        return { previewSvg: r.previewSvg, pages: r.layout.pages, fitOk: r.layout.fit.ok };
      },
      sessionKey: null, sessionTtlMs: 1_800_000, enrichBudgetMs: epaLate ? 5 : 1500, enrichFullBudgetMs: 8000,
      inflight: new Map(),
      log: () => {},
    });
    const slim = (body: ServiceBody) => {
      const out = JSON.parse(JSON.stringify(body)) as ServiceBody;
      if (out.sticker) out.sticker = { preview_svg: "<svg data-fixture=\"placeholder\"/>", pages: out.sticker.pages };
      delete out.timings_ms;
      return out;
    };

    const deferred = await runInstantVin({ vin: DEFERRED_VIN, want: "preview" }, deps(DEFERRED_VIN, true));
    expect(deferred.body.enrichment).toEqual({ epa: "deferred", nhtsa: "complete" });
    writeFileSync(resolve(DIR, "sticker-preview-deferred.svg"), deferred.body.sticker!.preview_svg);
    writeFileSync(resolve(DIR, "response-deferred-preview.json"), `${JSON.stringify({ status: deferred.status, body: slim(deferred.body) }, null, 2)}\n`);
    // A session's want="enrich" composes the same decode, as of the same decode time, with EPA now answered.
    const enriched = await runInstantVin({ vin: DEFERRED_VIN, want: "pdf" }, deps(DEFERRED_VIN, false));
    expect(enriched.body.enrichment).toEqual({ epa: "complete", nhtsa: "complete" });
    writeFileSync(resolve(DIR, "sticker-preview-deferred-enriched.svg"), enriched.body.sticker!.preview_svg);
    writeFileSync(resolve(DIR, "sticker-deferred-enriched.pdf.b64"), `${enriched.body.sticker!.pdf_base64}\n`);
    writeFileSync(resolve(DIR, "response-deferred-enriched.json"), `${JSON.stringify({ status: enriched.status, body: slim(enriched.body) }, null, 2)}\n`);

    const ledger = await runInstantVin({ vin: LEDGER_VIN, want: "pdf" }, deps(LEDGER_VIN, false));
    expect(ledger.body.state).toBe("complete");
    writeFileSync(resolve(DIR, "sticker-preview-ledger.svg"), ledger.body.sticker!.preview_svg);
    writeFileSync(resolve(DIR, "sticker-ledger.pdf.b64"), `${ledger.body.sticker!.pdf_base64}\n`);
    writeFileSync(resolve(DIR, "response-ledger.json"), `${JSON.stringify({ status: ledger.status, body: slim(ledger.body) }, null, 2)}\n`);

    const revision = (vin: string) => `neovin:${createHash("sha256").update(canonical(payloads[vin])).digest("hex").slice(0, 12)}`;
    writeFileSync(resolve(DIR, "meta-flow.json"), `${JSON.stringify({
      note: "Synthetic. decode revisions are sha256 of the sorted-key JSON of the synthetic NeoVIN payload; the server's canonical form may differ.",
      generated_from: "supabase/functions/instant-vin/service.ts with synthetic decodes",
      revisions: { [DEFERRED_VIN]: revision(DEFERRED_VIN), [LEDGER_VIN]: revision(LEDGER_VIN) },
    }, null, 2)}\n`);
  });

  it("hold the scanner-flow drawings and PDFs", () => {
    const files = ["sticker-preview-deferred.svg", "sticker-preview-deferred-enriched.svg", "sticker-deferred-enriched.pdf.b64", "response-deferred-preview.json",
      "response-deferred-enriched.json", "sticker-preview-ledger.svg", "sticker-ledger.pdf.b64", "response-ledger.json", "meta-flow.json"];
    for (const name of files) expect(existsSync(resolve(DIR, name)), `${name} is missing; run with UPDATE_INSTANT_STICKER_FLOW_FIXTURES=1`).toBe(true);
    for (const name of ["sticker-deferred-enriched.pdf.b64", "sticker-ledger.pdf.b64"]) {
      const bytes = Buffer.from(readFileSync(resolve(DIR, name), "utf8").trim(), "base64");
      expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    }
    const before = readFileSync(resolve(DIR, "sticker-preview-deferred.svg"), "utf8");
    const after = readFileSync(resolve(DIR, "sticker-preview-deferred-enriched.svg"), "utf8");
    expect(before).toContain(DEFERRED_VIN);
    expect(after).toContain(DEFERRED_VIN);
    expect(before).not.toBe(after);
    expect(readFileSync(resolve(DIR, "sticker-preview-ledger.svg"), "utf8")).toContain(LEDGER_VIN);
    const pre = JSON.parse(readFileSync(resolve(DIR, "response-deferred-preview.json"), "utf8")) as { body: ServiceBody & { enrichment: unknown } };
    expect(pre.body).toMatchObject({ contract: "instant-vin/1", enrichment: { epa: "deferred", nhtsa: "complete" }, result: { vin: DEFERRED_VIN } });
    const meta = JSON.parse(readFileSync(resolve(DIR, "meta-flow.json"), "utf8")) as { revisions: Record<string, string> };
    for (const vin of [DEFERRED_VIN, LEDGER_VIN]) expect(meta.revisions[vin]).toMatch(/^neovin:[0-9a-f]{12}$/);
  });

  it("hold the server's drawings and PDFs for the two synthetic VINs", () => {
    for (const name of ["sticker-ready.pdf.b64", "sticker-partial.pdf.b64", "sticker-preview-partial.svg", "response-partial-lookup.json", "meta.json"]) {
      expect(existsSync(resolve(DIR, name)), `${name} is missing; run with UPDATE_INSTANT_STICKER_FIXTURES=1`).toBe(true);
    }
    for (const name of ["sticker-ready.pdf.b64", "sticker-partial.pdf.b64"]) {
      const bytes = Buffer.from(readFileSync(resolve(DIR, name), "utf8").trim(), "base64");
      expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(bytes.length).toBeGreaterThan(5000);
    }
    const svg = readFileSync(resolve(DIR, "sticker-preview-partial.svg"), "utf8");
    expect(svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\"")).toBe(true);
    expect(svg).toContain(PARTIAL_VIN);
    expect(svg).not.toContain(READY_VIN);
    const partial = JSON.parse(readFileSync(resolve(DIR, "response-partial-lookup.json"), "utf8")) as { body: ServiceBody };
    expect(partial.body).toMatchObject({ contract: "instant-vin/1", state: "partial", result: { vin: PARTIAL_VIN, epa: { status: "ambiguous" } } });
    const meta = JSON.parse(readFileSync(resolve(DIR, "meta.json"), "utf8")) as { revisions: Record<string, string> };
    for (const vin of [READY_VIN, PARTIAL_VIN]) expect(meta.revisions[vin]).toMatch(/^neovin:[0-9a-f]{12}$/);
  });
});
