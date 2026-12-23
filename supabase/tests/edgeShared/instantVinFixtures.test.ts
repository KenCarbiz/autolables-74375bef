// The versioned fixtures both apps' clients are tested against. They are the
// real service output on synthetic decodes: UPDATE_INSTANT_VIN_FIXTURES=1
// rewrites them, and without it any drift from the service fails here. Every
// field added after the first release is optional and additive; no v1 field
// is removed or renamed.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { runInstantVin, type DecodeOutcome, type InstantVinDeps, type InstantVinResponse } from "../../functions/instant-vin/service.ts";
import { sessionKey } from "../../functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { decideDecode, vinVerdict, type DecodeAdmissionInput, type InventoryVerdict, type NhtsaInput } from "../../functions/instant-vin/contract.ts";
import { NHTSA_SAFETY_VERSION } from "../../functions/_shared/nhtsaSafety.ts";
import { runRenderPipeline, buildRenderLayout } from "../../../src/lib/factorySticker/render/contract";
import { layoutToSvg } from "../../../src/lib/factorySticker/render/previewSvg";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";

const DIR = resolve(__dirname, "../../../data/instant-vin/v1");
const UPDATE = process.env.UPDATE_INSTANT_VIN_FIXTURES === "1";
const QX60 = "5N1DL1FS7TC000017";
const NOW = "2026-12-22T00:00:00.000Z";

const KEY = await sessionKey("fixture-session-key-0123456789abcdef012345");
const NHTSA: NonNullable<NhtsaInput> = {
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
  ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
  safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
};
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
  nhtsa: async () => NHTSA,
  render: (data, theme) => runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule),
  renderPreview: async (data, theme) => {
    const m = buildRenderLayout(data, theme);
    return { previewSvg: m.fit.ok ? layoutToSvg(m) : "", pages: m.pages.length, fitOk: m.fit.ok };
  },
  sessionKey: KEY,
  sessionTtlMs: 30 * 60 * 1000,
  enrichBudgetMs: 1000,
  enrichFullBudgetMs: 2000,
  inflight: new Map<string, Promise<DecodeOutcome>>(),
  log: () => {},
  ...over,
});

// The drawing is megabytes of SVG; clients are tested on its presence, not its bytes.
const slim = (r: InstantVinResponse) => {
  const body = JSON.parse(JSON.stringify(r.body));
  if (body.sticker) body.sticker.preview_svg = "<svg data-fixture=\"placeholder\"/>";
  // A sealed session has a random IV; clients are tested on its shape, not its bytes.
  if (typeof body.session === "string") body.session = "ivs1.fixture-placeholder.sealed";
  if (body.sticker?.pdf_base64) body.sticker.pdf_base64 = "JVBERi0=";
  delete body.timings_ms;
  return { status: r.status, body };
};

const inv = (v: InventoryVerdict) => ({ inventory: async () => v });
const STORE_A = "5a000000-0000-4000-8000-0000000000a1";
const STORE_B = "5a000000-0000-4000-8000-0000000000b2";
const OTHER_STORE = "5a000000-0000-4000-8000-0000000000c3";
// Two active stores; list: settings.instant_vin.stores (absent when not given).
const group = (list?: string[]): Partial<InstantVinDeps> => ({
  stores: async () => [STORE_A, STORE_B],
  switches: async () => ({ master: true, rooftop: true, automaticMiss: true, ...(list ? { stores: list } : {}) }),
});
const refused = (o: DecodeOutcome) => deps({ decode: async () => o });
// NHTSA tested the seats but publishes no overall score: status stays rated, overall is "not_rated".
const overallNotRated: Partial<InstantVinDeps> = { nhtsa: async () => ({ ...NHTSA, ratings: { ...NHTSA.ratings!, overall: "not_rated" } }) };
const sessionOf = async () => (await runInstantVin({ vin: QX60 }, deps())).body.session!;
const later = (ms: number, v: unknown) => new Promise<never>((r) => setTimeout(() => r(v as never), ms));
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
  "ready-want-pdf": () => runInstantVin({ vin: QX60, want: "pdf" }, deps()),
  "budget-refused-live-cap": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "budget_refused", detail: "pull_tenant_monthly_cap" })),
  "budget-refused-claim-cap": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "budget_refused", detail: "claim_employee_daily_cap" })),
  "decode-in-flight": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "decode_in_flight", detail: "claim_in_flight", retryAfterMs: 1500 })),
  "recently-decoded": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "recently_decoded", detail: "claim_recently_decoded" })),
  "charge-uncertain": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "charge_uncertain", detail: "claim_charge_uncertain" })),
  "sister-app-not-enabled": () => runInstantVin({ vin: QX60 }, deps({
    authorize: async () => ({ tenantId: "t1", via: "sister_app" }),
    switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: false }),
  })),
  "invalid-mode": () => runInstantVin({ vin: QX60, mode: "preview", want: "pdf" }, deps()),
  "render-without-session": () => runInstantVin({ vin: QX60, mode: "render", want: "pdf" }, deps()),
  "render-with-session": async () => runInstantVin({ vin: QX60, mode: "render", want: "pdf", session: await sessionOf() }, deps()),
  "preview-epa-deferred": () => runInstantVin({ vin: QX60 }, deps({ enrichBudgetMs: 5, epa: () => later(200, { error: "no_option_match" }) })),
  "session-pdf": async () => runInstantVin({ vin: QX60, want: "pdf", session: await sessionOf() }, deps()),
  "session-preview": async () => runInstantVin({ vin: QX60, session: await sessionOf() }, deps()),
  "session-enrich": async () => {
    const first = await runInstantVin({ vin: QX60 }, deps({ enrichBudgetMs: 5, epa: () => later(200, { error: "no_option_match" }) }));
    return runInstantVin({ vin: QX60, want: "enrich", session: first.body.session }, deps());
  },
  "session-invalid": async () => runInstantVin({ vin: QX60, want: "pdf", session: await sessionOf() }, deps({ authorize: async () => ({ tenantId: "t2", via: "member" }) })),
  "session-expired": async () => runInstantVin({ vin: QX60, want: "pdf", session: await sessionOf() }, deps({ now: () => "2026-12-22T01:00:00.000Z" })),
  "session-wrong-vin": async () => runInstantVin({ vin: "1HGCM82633A004352", want: "pdf", session: await sessionOf() }, deps()),
  "session-unconfigured": async () => runInstantVin({ vin: QX60, want: "pdf", session: await sessionOf() }, deps({ sessionKey: null })),
  "enrich-without-session": () => runInstantVin({ vin: QX60, want: "enrich" }, deps()),
  // Phase 2b: every one additive.
  "role-not-permitted": () => runInstantVin({ vin: QX60 }, deps({ authorize: async () => ({ refused: "role_not_permitted" }) })),
  "repurchase-not-permitted": () => runInstantVin({ vin: QX60, confirmRepurchase: true }, deps({ authorize: async () => ({ tenantId: "t1", via: "member", mayRepurchase: false }) })),
  "gate-unavailable": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" })),
  "provider-gate-unavailable": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "gate_unavailable", detail: "provider_gate_unavailable" })),
  "duplicate-request": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "duplicate_request", detail: "claim_duplicate_request" })),
  // The provider policy's repeat window: bought already, and bought again only on confirm_repurchase.
  "already-decoded": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "already_decoded" })),
  "deadline-exceeded": () => runInstantVin({ vin: QX60 }, deps({ deadlineMs: 3000 })),
  "provider-error": () => runInstantVin({ vin: QX60 }, refused({ ok: false, reason: "provider_error", detail: "network" })),
  "internal-error": () => runInstantVin({ vin: QX60 }, deps({ switches: async () => { throw new Error("x"); } })),
  "ready-sessions-unconfigured": () => runInstantVin({ vin: QX60 }, deps({ sessionKey: null })),
  // Store-level activation: every one additive. A synthetic two-store group; store A is on.
  "store-required": () => runInstantVin({ vin: QX60 }, deps(group())),
  "store-not-in-tenant": () => runInstantVin({ vin: QX60, storeId: OTHER_STORE }, deps(group())),
  "store-not-enabled": () => runInstantVin({ vin: QX60, storeId: STORE_B }, deps(group([STORE_A]))),
  "store-gate-unavailable": () => runInstantVin({ vin: QX60, storeId: STORE_A }, deps({ stores: async () => null })),
  "ready-store": () => runInstantVin({ vin: QX60, storeId: STORE_A }, deps(group([STORE_A]))),
  "session-wrong-store": async () => {
    const first = await runInstantVin({ vin: QX60, storeId: STORE_A }, deps(group()));
    return runInstantVin({ vin: QX60, want: "pdf", session: first.body.session, storeId: STORE_B }, deps(group()));
  },
  "budget-refused-store-cap": () => runInstantVin({ vin: QX60, storeId: STORE_A },
    deps({ ...group([STORE_A]), decode: async () => ({ ok: false, reason: "budget_refused", detail: "claim_store_monthly_cap" }) })),
  "store-not-enabled-claim": () => runInstantVin({ vin: QX60, storeId: STORE_A },
    deps({ ...group([STORE_A]), decode: async () => ({ ok: false, reason: "store_not_enabled", detail: "claim_store_not_enabled" }) })),
  // AF2-04: a member is sent the rating as NHTSA lists it; a sister app is sent null for an overall that is not a number.
  "ready-nhtsa-overall-not-rated": () => runInstantVin({ vin: QX60 }, deps(overallNotRated)),
  "ready-nhtsa-overall-not-rated-sister": () => runInstantVin({ vin: QX60 }, deps({
    ...overallNotRated, authorize: async () => ({ tenantId: "t1", via: "sister_app" }),
    switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: true }),
  })),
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
