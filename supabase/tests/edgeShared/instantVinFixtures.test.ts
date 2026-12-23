// The versioned fixtures both apps' clients are tested against. They are the
// real service output on synthetic decodes: UPDATE_INSTANT_VIN_FIXTURES=1
// rewrites them, and without it any drift from the service fails here. The
// v1 files predate the optional Phase 2 fields and are never rewritten for
// them (AutoFilm copies them byte for byte); phase2/ carries those fields.
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { runInstantVin, type DecodeOutcome, type InstantVinCore, type InstantVinDeps, type InstantVinResponse } from "../../functions/instant-vin/service.ts";
import { stageFactorySticker } from "../../functions/instant-vin/preview.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { decideDecode, vinVerdict, type DecodeAdmissionInput, type InventoryVerdict } from "../../functions/instant-vin/contract.ts";
import { NHTSA_SAFETY_VERSION } from "../../functions/_shared/nhtsaSafety.ts";
import { runRenderPipeline } from "../../../src/lib/factorySticker/render/contract";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";

const DIR = resolve(__dirname, "../../../data/instant-vin/v1");
const UPDATE = process.env.UPDATE_INSTANT_VIN_FIXTURES === "1";
const QX60 = "5N1DL1FS7TC000017";
const NOW = "2026-12-22T00:00:00.000Z";

const deps = (over: Partial<InstantVinDeps> = {}): InstantVinDeps => ({
  now: () => NOW,
  authorize: async () => ({ tenantId: "t1", via: "member" }),
  switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
  inventory: async () => "confirmed_miss",
  decode: async (_t, vin) => INSTANT_VIN_FIXTURES[vin] ? { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true } : { ok: false, reason: "provider_unsupported" },
  epa: async () => ({
    vehicleId: 49001, matchedOption: "2026 INFINITI QX60 AWD", city: 22, highway: 28, combined: 24, annualFuelCost: 2450,
    co2TailpipeGpm: 368, ghgScore: 5, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
    matchBasis: { matcher_version: "epa-match-v7", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "2.0", candidates: 1 },
    matcherVersion: "epa-match-v7", source: "fueleconomy.gov", checkedAt: NOW,
  }),
  nhtsa: async () => ({
    source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
    ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
    safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
  }),
  render: (data, theme) => runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule),
  inflight: new Map<string, Promise<InstantVinCore>>(),
  log: () => {},
  ...over,
});

// The drawing is megabytes of SVG; clients are tested on its presence, not its bytes.
const PHASE2_FIELDS = ["data_revision", "reuse_token", "reuse_expires_at", "retry_after_seconds"];
const slim = (r: InstantVinResponse) => {
  const body = JSON.parse(JSON.stringify(r.body));
  if (body.sticker) body.sticker.preview_svg = "<svg data-fixture=\"placeholder\"/>";
  delete body.timings_ms;
  for (const k of PHASE2_FIELDS) delete body[k];
  return { status: r.status, body };
};

const inv = (v: InventoryVerdict) => ({ inventory: async () => v });
const RESPONSES: Record<string, () => Promise<InstantVinResponse>> = {
  "ready": () => runInstantVin({ vin: QX60 }, deps()),
  "partial-epa-ambiguous": () => runInstantVin({ vin: QX60 }, deps({ epa: async () => ({ error: "ambiguous_option" }) })),
  "unsupported-no-build": () => runInstantVin({ vin: "JN1BJ1CW0LW000029" }, deps()),
  "match": () => runInstantVin({ vin: QX60 }, deps(inv("match"))),
  "ambiguous-match": () => runInstantVin({ vin: QX60 }, deps(inv("ambiguous_match"))),
  "lookup-failure": () => runInstantVin({ vin: QX60 }, deps(inv("lookup_failure"))),
  "unauthorized": () => runInstantVin({ vin: QX60 }, deps({ authorize: async () => null })),
  "disabled": () => runInstantVin({ vin: QX60 }, deps({ switches: async () => ({ master: false, rooftop: false, automaticMiss: false }) })),
  "invalid-vin": () => runInstantVin({ vin: "5N1DL1FS5TC000017" }, deps()),
  "provider-timeout": () => runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "provider_timeout" }) })),
  "provider-rate-limited": () => runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "provider_rate_limited" }) })),
  "budget-refused": () => runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "budget_refused" }) })),
};

const check = (name: string, value: unknown, lines = false) => {
  const file = resolve(DIR, `${name}.json`);
  const text = lines ? `[\n${(value as unknown[]).map((v) => JSON.stringify(v)).join(",\n")}\n]\n` : `${JSON.stringify(value, null, 2)}\n`;
  if (UPDATE) writeFileSync(file, text);
  expect(existsSync(file), `${name}.json is missing; run with UPDATE_INSTANT_VIN_FIXTURES=1`).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(text);
};

describe("instant-vin/1 shared fixtures", () => {
  for (const [name, run] of Object.entries(RESPONSES)) {
    it(`response-${name}.json is the service's own answer`, async () => check(`response-${name}`, slim(await run())));
  }

  it("sticker-preview-ready.svg is the renderer's own drawing of the ready fixture", async () => {
    const svg = (await RESPONSES.ready()).body.sticker?.preview_svg ?? "";
    const file = resolve(DIR, "sticker-preview-ready.svg");
    if (UPDATE) writeFileSync(file, svg);
    expect(svg.length).toBeGreaterThan(1000);
    expect(readFileSync(file, "utf8")).toBe(svg);
  });

  it("gate-cases.json is the decode gate's own truth table", () => {
    const vins = { valid: "1HGCM82633A004352", bad_check_digit: "1HGCM82643A004352", ambiguous_character: "1HGCM82633AO04352", short: "1HGCM82633A00435", non_na: "JN8AZ3BEXV9730011" };
    const cases: Array<Record<string, unknown>> = [];
    for (const [vinName, vin] of Object.entries(vins)) {
      for (const entryKind of ["vin", "stock"] as const) {
        for (const inventory of ["match", "ambiguous_match", "confirmed_miss", "lookup_failure", "not_checked"] as const) {
          for (const flags of [[true, true, true, true], [false, true, true, true], [true, false, true, true], [true, true, false, true], [true, true, true, false]]) {
            for (const cancelled of flags.every(Boolean) ? [false, true] : [false]) {
              const input: DecodeAdmissionInput = {
                entryKind, vin: vinVerdict(vin), inventory, authorized: flags[0],
                masterEnabled: flags[1], rooftopEnabled: flags[2], automaticMissEnabled: flags[3], cancelled,
              };
              cases.push({ ...input, vin_case: vinName, vin, verdict: vinVerdict(vin), expect: decideDecode(input) });
            }
          }
        }
      }
    }
    const admitted = cases.filter((c) => (c.expect as { admit: boolean }).admit);
    expect(admitted.length).toBe(2);
    for (const c of admitted) expect(c).toMatchObject({ entryKind: "vin", inventory: "confirmed_miss", authorized: true, cancelled: false });
    check("gate-cases", cases.map(({ vin: v, vin_case, verdict, entryKind, inventory, authorized, masterEnabled, rooftopEnabled, automaticMissEnabled, cancelled, expect: e }) =>
      ({ vin_case, vin: v, verdict, entryKind, inventory, authorized, masterEnabled, rooftopEnabled, automaticMissEnabled, cancelled, expect: e })), true);
  });
});

// Phase 2 additions, all optional and all still contract instant-vin/1: the
// data revision, the session reuse token, render mode, the pull ledger's
// retry hints and the sister-app binding. The token and the drawings are
// placeholders; data_revision and retry_after_seconds are the service's own.
const PHASE2_DIR = resolve(DIR, "phase2");
const SECRET = "phase2-fixture-secret-0123456789abcdef";
const slim2 = (r: InstantVinResponse) => {
  const body = JSON.parse(JSON.stringify(r.body));
  if (body.sticker?.preview_svg) body.sticker.preview_svg = "<svg data-fixture=\"placeholder\"/>";
  if (body.sticker?.pdf_base64) body.sticker.pdf_base64 = "JVBERi0=";
  if (body.reuse_token) body.reuse_token = "<reuse_token>";
  delete body.timings_ms;
  return { status: r.status, body };
};
const staged = (): Partial<InstantVinDeps> => ({ renderStaged: async (data, theme) => stageFactorySticker(data, theme, pdfLib as unknown as PdfLibModule) });
const withReuse = (over: Partial<InstantVinDeps> = {}) => deps({ ...staged(), reuse: { secret: SECRET, ttlSeconds: 1800 }, ...over });
const refusedDecode = (o: DecodeOutcome) => deps({ decode: async () => o });
const tokenFor = async () => (await runInstantVin({ vin: QX60 }, withReuse())).body.reuse_token!;
const render = async (over: Partial<InstantVinDeps>, want: "svg" | "pdf", token?: string) =>
  runInstantVin({ vin: undefined, mode: "render", want, reuseToken: token ?? await tokenFor() }, withReuse(over));
const PHASE2: Record<string, () => Promise<InstantVinResponse>> = {
  "lookup-ready-with-reuse": () => runInstantVin({ vin: QX60 }, withReuse()),
  "lookup-ready-want-pdf-with-reuse": () => runInstantVin({ vin: QX60, want: "pdf" }, withReuse()),
  "lookup-in-flight": () => runInstantVin({ vin: QX60 }, refusedDecode({ ok: false, reason: "in_flight", retryAfterSeconds: 87 })),
  "lookup-duplicate-recent-pull": () => runInstantVin({ vin: QX60 }, refusedDecode({ ok: false, reason: "duplicate_recent_pull", retryAfterSeconds: 2999 })),
  "lookup-emergency-stop": () => runInstantVin({ vin: QX60 }, refusedDecode({ ok: false, reason: "budget_refused", detail: "pull_emergency_stop" })),
  "lookup-sister-app-not-enabled": () => runInstantVin({ vin: QX60 }, deps({
    authorize: async () => ({ tenantId: "t1", via: "sister_app" }),
    switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: false }),
  })),
  "lookup-invalid-mode": () => runInstantVin({ vin: QX60, mode: "preview" }, deps()),
  "render-svg": () => render({}, "svg"),
  "render-pdf": () => render({}, "pdf"),
  "render-reuse-unavailable": async () => runInstantVin({ vin: undefined, mode: "render", want: "svg", reuseToken: await tokenFor() }, deps(staged())),
  "render-reuse-invalid": () => render({}, "svg", "e30.c2lnbmF0dXJl"),
  "render-reuse-expired": () => render({ now: () => "2026-12-22T00:30:00.000Z" }, "svg"),
  "render-reuse-tenant-mismatch": () => render({ authorize: async () => ({ tenantId: "t2", via: "member" }) }, "svg"),
};

describe("the deployed preview-first renderer gives the same v1 answers", () => {
  const same = (name: string, value: unknown) => expect(`${JSON.stringify(value, null, 2)}\n`).toBe(readFileSync(resolve(DIR, `${name}.json`), "utf8"));
  it("ready, partial and unsupported match their v1 files", async () => {
    same("response-ready", slim(await runInstantVin({ vin: QX60 }, deps(staged()))));
    same("response-partial-epa-ambiguous", slim(await runInstantVin({ vin: QX60 }, deps({ ...staged(), epa: async () => ({ error: "ambiguous_option" }) }))));
    same("response-unsupported-no-build", slim(await runInstantVin({ vin: "JN1BJ1CW0LW000029" }, deps(staged()))));
    const svg = (await runInstantVin({ vin: QX60 }, deps(staged()))).body.sticker?.preview_svg;
    expect(svg).toBe(readFileSync(resolve(DIR, "sticker-preview-ready.svg"), "utf8"));
  });
});

describe("instant-vin/1 phase 2 fixtures", () => {
  if (UPDATE) mkdirSync(PHASE2_DIR, { recursive: true });
  for (const [name, run] of Object.entries(PHASE2)) {
    it(`phase2/response-${name}.json is the service's own answer`, async () => check(`phase2/response-${name}`, slim2(await run())));
  }
});
