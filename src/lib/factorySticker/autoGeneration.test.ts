import { describe, expect, it } from "vitest";
import {
  ATTEMPT_COOLDOWN_MS, REFUSAL_COOLDOWN_MS, TRANSIENT_COOLDOWN_MS,
  autoFetchDecision, classifyDecodeResponse, classifyStickerResponse, decideInventoryScope,
  isUsableBuildSheet, stickerOutcome, AUTOMATIC_REASONS,
} from "./autoGeneration";
import {
  approvedTemplateRoute, buildRenderLayout, templateBlocker, type FactoryStickerRenderData,
} from "./render/contract";
import { infinitiBenchmark, themeFor } from "./render/__fixtures__/renderData";
import { pinCatalogPending } from "./render/__fixtures__/catalogState";

const SHEET = { packages: [{ name: "Essential Package", contents: [] }], options: [], key_features: {}, standard: {}, generic: false, pricing: { base_msrp: 41000, total_msrp: 47000 } };
const ok200 = (data: unknown) => ({ ok: true, status: 200, data });

describe("a usable build sheet is this VIN's own NeoVIN build", () => {
  it("accepts a strict NeoVIN sheet with equipment or pricing", () => {
    expect(isUsableBuildSheet(SHEET)).toBe(true);
    expect(isUsableBuildSheet({ generic: false, pricing: { base_msrp: 30000 } })).toBe(true);
  });
  it("rejects a generic trim match, a basic-decoder answer, an empty sheet and junk", () => {
    expect(isUsableBuildSheet({ ...SHEET, generic: true })).toBe(false);
    expect(isUsableBuildSheet({ ...SHEET, source: "basic_decode" })).toBe(false);
    expect(isUsableBuildSheet({ ...SHEET, request_tier: "basic_decoder" })).toBe(false);
    expect(isUsableBuildSheet({ packages: [], options: [], key_features: {}, standard: {} })).toBe(false);
    for (const junk of [null, undefined, "sheet", [], 1]) expect(isUsableBuildSheet(junk)).toBe(false);
  });
});

describe("vin_decode succeeds only when usable factory data is on the intended listing", () => {
  it("HTTP 200 with ok:false never reads as success, and each refusal keeps its own name", () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [{ ok: false, error: "policy_denied", policy_reason: "kill_switch", retryable: true }, "policy_denied", "parked"],
      [{ ok: false, error: "store_policy_denied", policy_reason: "feed_only", retryable: true }, "policy_denied", "parked"],
      [{ ok: false, error: "budget_denied", retryable: true }, "budget_denied", "parked"],
      [{ ok: false, error: "account_quota", retryable: true }, "budget_denied", "parked"],
      [{ ok: false, error: "provider_rate_limited", provider_status: 429, retryable: true }, "rate_limited", "parked"],
      [{ ok: false, error: "provider_forbidden", provider_status: 403, retryable: true }, "provider_refused", "parked"],
      [{ ok: false, error: "provider_timeout", retryable: true }, "timeout", "parked"],
      [{ ok: false, error: "persist_failed", retryable: true }, "persist_failed", "parked"],
      [{ ok: false, error: "no_endpoint_matched" }, "missing_factory_data", "failed"],
      [{ ok: false, error: "not_primary_inventory", policy_reason: "secondary_store" }, "not_primary_inventory", "skipped"],
    ];
    for (const [body, code, status] of cases) {
      const v = classifyDecodeResponse(ok200(body));
      expect(v, JSON.stringify(body)).toMatchObject({ code, status });
    }
  });
  it("HTTP 200 with ok:true and no usable sheet is missing factory data", () => {
    expect(classifyDecodeResponse(ok200({ ok: true, buildSheet: null }))).toMatchObject({ code: "missing_factory_data", status: "failed" });
    expect(classifyDecodeResponse(ok200({ ok: true, factory_data: { usable: false, saved: false, reason: "generic_trim_match" } })))
      .toMatchObject({ code: "missing_factory_data" });
  });
  it("a usable sheet that is not on the listing is a failed write, retried", () => {
    expect(classifyDecodeResponse(ok200({ ok: true, factory_data: { usable: true, saved: false } }))).toMatchObject({ code: "persist_failed", status: "parked" });
  });
  it("success names where the sheet came from", () => {
    expect(classifyDecodeResponse(ok200({ ok: true, factory_data: { usable: true, saved: true, source: "snapshot", listing_id: "l1" } })))
      .toMatchObject({ status: "succeeded", code: "ok", detail: expect.stringMatching(/without a new purchase.*l1/) });
  });
  it("a platform throttle and a dropped connection are retryable, not failures", () => {
    expect(classifyDecodeResponse({ ok: false, status: 429, data: null, rateLimited: true })).toMatchObject({ code: "rate_limited", status: "parked" });
    expect(classifyDecodeResponse({ ok: false, status: 0, data: null, error: "aborted" })).toMatchObject({ code: "timeout", status: "parked" });
  });
});

describe("factory_sticker succeeds only when a usable document exists", () => {
  it("a generated or reused document is success, including one held for review", () => {
    expect(stickerOutcome({ document_id: "d1", status: "PUBLISHED" })).toMatchObject({ status: "succeeded", code: "ok" });
    expect(stickerOutcome({ document_id: "d1", reused: true })).toMatchObject({ status: "succeeded", detail: expect.stringMatching(/reused/) });
    expect(stickerOutcome({ document_id: "d1", status: "REVIEW_REQUIRED" }).detail).toMatch(/held for the existing document review/);
  });
  it("every blocker keeps its code", () => {
    expect(stickerOutcome({ status: "PENDING_DATA", skipped: "no_build_sheet", blocker_code: "budget_denied", blocker_detail: "cap" })).toMatchObject({ code: "budget_denied", status: "parked" });
    expect(stickerOutcome({ status: "REVIEW_REQUIRED", blocker_code: "template_unavailable", blocker_detail: "x" })).toMatchObject({ code: "template_unavailable", status: "failed" });
    expect(stickerOutcome({ error: "render_failed: boom", retryable: true })).toMatchObject({ code: "render_failed", status: "parked" });
    expect(stickerOutcome({ skipped: "no_build_sheet" })).toMatchObject({ code: "missing_factory_data" });
    expect(stickerOutcome({ blocker_code: "not_primary_inventory", blocker_detail: "secondary" })).toMatchObject({ status: "skipped" });
  });
  it("HTTP 200 without a document is not a sticker", () => {
    expect(classifyStickerResponse(ok200({ success: true, status: "PENDING_DATA", skipped: "no_build_sheet" }))).toMatchObject({ status: "parked", code: "missing_factory_data" });
    expect(classifyStickerResponse(ok200({ success: true, document_id: "d9" }))).toMatchObject({ status: "succeeded" });
    expect(classifyStickerResponse(ok200({ outcome: { status: "failed", code: "template_unavailable", detail: "x" } }))).toMatchObject({ code: "template_unavailable" });
  });
});

describe("automatic decodes respect cooldowns and the attempt cap", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it("reuses a saved sheet and never buys over it", () => {
    expect(autoFetchDecision({ build_sheet: SHEET }, now)).toEqual({ fetch: false, reason: "usable_sheet_saved" });
  });
  it("buys a decode for a VIN with no usable sheet, including a generic one", () => {
    expect(autoFetchDecision({}, now).fetch).toBe(true);
    expect(autoFetchDecision({ build_sheet: { ...SHEET, generic: true } }, now).fetch).toBe(true);
  });
  it("stops at the attempt cap and waits a day after a fruitless attempt", () => {
    expect(autoFetchDecision({ specs_attempts: 3 }, now)).toMatchObject({ fetch: false, reason: "attempt_cap_reached" });
    expect(autoFetchDecision({ specs_attempts: 1, specs_attempted_at: ago(ATTEMPT_COOLDOWN_MS - 1000) }, now)).toMatchObject({ fetch: false, reason: "attempt_cooldown" });
    expect(autoFetchDecision({ specs_attempts: 1, specs_attempted_at: ago(ATTEMPT_COOLDOWN_MS + 1000) }, now).fetch).toBe(true);
  });
  it("a refusal stays retryable but is not re-asked on every pass", () => {
    const refused = (code: string, ms: number) => ({ specs_last_outcome: { code, at: ago(ms) } });
    expect(autoFetchDecision(refused("store_policy_denied", REFUSAL_COOLDOWN_MS - 1000), now).fetch).toBe(false);
    expect(autoFetchDecision(refused("store_policy_denied", REFUSAL_COOLDOWN_MS + 1000), now).fetch).toBe(true);
    expect(autoFetchDecision(refused("budget_denied", REFUSAL_COOLDOWN_MS + 1000), now).fetch).toBe(true);
    expect(autoFetchDecision(refused("provider_rate_limited", TRANSIENT_COOLDOWN_MS - 1000), now).fetch).toBe(false);
    expect(autoFetchDecision(refused("provider_rate_limited", TRANSIENT_COOLDOWN_MS + 1000), now).fetch).toBe(true);
  });
  it("only the paced sweep buys decodes; hourly resync and reconcile never do", () => {
    expect(AUTOMATIC_REASONS.has("nightly_sweep")).toBe(true);
    expect(AUTOMATIC_REASONS.has("feed_apply")).toBe(true);
    for (const r of ["ingest", "resync", "ingest_reconcile", "manual_regenerate:other"]) expect(AUTOMATIC_REASONS.has(r)).toBe(false);
  });
});

describe("only primary inventory starts the paid workflow", () => {
  const store = (isPrimary: boolean, active = true) => ({ id: isPrimary ? "p" : "s", isPrimary, active });
  it("a primary store's listing, and a legacy tenant listing no store claims, are primary", () => {
    expect(decideInventoryScope({ listingArchived: false, owningStore: store(true), feedStore: null })).toMatchObject({ primary: true, scope: "primary_store" });
    expect(decideInventoryScope({ listingArchived: false, owningStore: null, feedStore: null })).toMatchObject({ primary: true, scope: "tenant_inventory" });
  });
  it("secondary and shared stores, inactive stores and archived listings are not", () => {
    expect(decideInventoryScope({ listingArchived: false, owningStore: store(false), feedStore: null })).toMatchObject({ primary: false, scope: "secondary_store" });
    expect(decideInventoryScope({ listingArchived: false, owningStore: null, feedStore: store(false) })).toMatchObject({ primary: false, scope: "secondary_store" });
    expect(decideInventoryScope({ listingArchived: false, owningStore: store(true, false), feedStore: null })).toMatchObject({ primary: false, scope: "inactive_store" });
    expect(decideInventoryScope({ listingArchived: true, owningStore: store(true), feedStore: null })).toMatchObject({ primary: false, scope: "archived" });
  });
});

describe("approved manufacturer templates only; the generic layout is never success", () => {
  const theme = themeFor(null);
  const rec = (make: string, year: number, model: string, body: string, fuelType: string | null, extra: Partial<FactoryStickerRenderData> = {}): FactoryStickerRenderData => {
    const base = infinitiBenchmark();
    return {
      ...base, identity: { year: String(year), make, model, trim: null }, bodyClass: body,
      mechanical: { engine: null, transmission: null, drivetrain: "AWD" },
      epa: fuelType === null ? null : { ...base.epa!, fuelType }, ...extra,
    };
  };

  it("a 2018 INFINITI Q50 gasoline sedan routes to the approved INFINITI master and renders on it", () => {
    const q50 = rec("INFINITI", 2018, "Q50", "Sedan", "Premium Gasoline");
    expect(approvedTemplateRoute(q50, theme)).toEqual({ key: "infiniti-2026-qx60-sport-awd", kind: "make_master", masterRouted: true });
    const layout = buildRenderLayout(q50, theme);
    expect(layout.fit.ok && layout.fit.figmaMaster).toBe(true);
  });
  it("a Hyundai hybrid routes to the approved Santa Fe Hybrid master", () => {
    const hev = rec("Hyundai", 2026, "Santa Fe Hybrid", "SUV", "Hybrid", { neovin: { ratingMetadata: [], madeIn: null, hybridDecode: true } });
    expect(approvedTemplateRoute(hev, theme)).toMatchObject({ key: "hyundai-2026-santa-fe-hybrid-se-awd", kind: "make_master" });
  });
  it("a gasoline Hyundai, which the hybrid master cannot serve, takes the approved Tucson brand template", () => {
    expect(approvedTemplateRoute(rec("Hyundai", 2024, "Tucson", "SUV", "Regular Gasoline"), theme))
      .toMatchObject({ key: "hyundai_2026_tucson_se_awd", kind: expect.stringMatching(/^catalog_/) });
  });
  it("an approved catalog template serves its own make", () => {
    expect(approvedTemplateRoute(rec("Lexus", 2026, "RX 350", "SUV", "Premium Gasoline"), theme)?.key).toBe("lexus_2026_rx_350_awd");
  });
  it("an INFINITI hybrid is blocked: the master is approved for gasoline only", () => {
    const d = rec("INFINITI", 2018, "Q50 Hybrid", "Sedan", "Hybrid");
    expect(approvedTemplateRoute(d, theme)).toBeNull();
    expect(templateBlocker(d).detail).toMatch(/infiniti-2026-qx60-sport-awd is approved for gasoline only; no approved INFINITI hybrid template/);
  });
  describe("a template pending owner approval is named as the missing approval", () => {
    pinCatalogPending(["buick_2026_envista_avenir"]);
    it("Buick Envista while pending", () => {
    const d = rec("Buick", 2026, "Envista", "SUV", "Regular Gasoline");
    expect(approvedTemplateRoute(d, theme)).toBeNull();
    expect(templateBlocker(d).missing.join(" ")).toMatch(/buick_2026_envista_avenir matches this vehicle but is pending_owner_approval/);
  });
  });
  it("a make with no approved template, a missing fuel type and a generic build are each blocked by name", () => {
    expect(approvedTemplateRoute(rec("Polestar", 2025, "2", "Sedan", "Electricity"), theme)).toBeNull();
    expect(templateBlocker(rec("Polestar", 2025, "2", "Sedan", "Electricity")).detail).toMatch(/no approved POLESTAR template/);
    const noFuel = rec("INFINITI", 2018, "Q50", "Sedan", null);
    expect(approvedTemplateRoute(noFuel, theme)).toBeNull();
    expect(templateBlocker(noFuel).detail).toMatch(/no fuel type/);
    const generic = { ...rec("INFINITI", 2018, "Q50", "Sedan", "Premium Gasoline"), generic: true };
    expect(approvedTemplateRoute(generic, theme)).toBeNull();
    expect(templateBlocker(generic).detail).toMatch(/generic trim match/);
  });
  it("a manual override never makes the automatic route generic", () => {
    const q50 = rec("INFINITI", 2018, "Q50", "Sedan", "Premium Gasoline");
    expect(approvedTemplateRoute(q50, { ...theme, templateOverrideKey: "luxury-factory-technical" })?.kind).toBe("make_master");
  });
});
