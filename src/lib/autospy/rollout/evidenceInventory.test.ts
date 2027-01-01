import { describe, expect, it } from "vitest";
import { evidenceFromDecode, evidenceTier, inventoryVinEvidence, type FeedVehicle } from "./evidenceInventory";

const now = "2026-12-31T12:00:00.000Z";
const policy = { defectiveDecoderRevisions: new Set<string>(), adminApprovedVins: new Set<string>() };
const feed = (vin: string, over: Partial<FeedVehicle> = {}): FeedVehicle => ({
  vin, year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", body: "SUV", engine: null, transmission: null,
  exteriorColor: null, interiorColor: null, msrp: null, observedAt: "2026-12-30T00:00:00.000Z", ...over,
});
const decode = (vin: string, over: Record<string, unknown> = {}) => ({
  vin, fetchedAt: "2026-12-01T00:00:00.000Z",
  payload: { vin, year: 2027, make: "INFINITI", model: "QX60", trim: "LUXE", version: "LUXE", drivetrain: "4WD", decode_version: "2",
    msrp: "56000", combined_msrp: "58995", delivery_charges: "1995", installed_options_msrp: "1000",
    installed_options_details: [{ code: "P10" }], options_packages: ["P10"], ...over },
});
const A = "5N1DL1FS0RC000001", B = "5N1DL1FS0RC000002", C = "5N1DL1FS0RC000003";

describe("VIN evidence inventory (dry run)", () => {
  it("maps a stored decode without inventing fields", () => {
    const r = evidenceFromDecode(decode(A))!;
    expect(r.source).toBe("neovin_installed");
    expect(r.fields.totalMsrpCents).toBe(5_899_500);
    expect(r.fields.optionCodes).toEqual(["P10"]);
    expect(evidenceFromDecode(decode(A, { vin: B }))).toBeNull();
  });

  it("reuses stored decodes and queues only VINs with no usable evidence", () => {
    const out = inventoryVinEvidence({
      vehicles: [feed(A), feed(B), feed(C, { trim: null })],
      decodes: [decode(A)],
      oem: [],
      policy,
      perVinMicrousd: 80_000,
      now,
    });
    expect(out.sources).toMatchObject({ decode: 1, dealerFeed: 3, none: 2 });
    expect(out.modelComparison).toMatchObject({ sufficient: 2, enrich: 1, enrichVins: [C], estimatedMicrousd: 80_000 });
    expect(out.modelComparison.byReason).toEqual({ incomplete_for_purpose: 1 });
  });

  it("never re-decodes INFINITI for option codes the decoder is not trusted to supply", () => {
    const out = inventoryVinEvidence({ vehicles: [feed(A)], decodes: [decode(A)], oem: [], policy, perVinMicrousd: 80_000, now });
    expect(out.exactBuild).toMatchObject({ sufficient: 0, needsOemEvidence: 1, enrich: 0 });
  });

  it("counts an OEM window sticker as exact-build evidence", () => {
    const out = inventoryVinEvidence({
      vehicles: [feed(A)], decodes: [decode(A)],
      oem: [{ vin: A, source: "oem_window_sticker", observedAt: now, fields: { optionCodes: ["P10"], totalMsrpCents: 5_899_500 } }],
      policy, perVinMicrousd: 80_000, now,
    });
    expect(out.sources.oemWindowSticker).toBe(1);
    expect(out.exactBuild).toMatchObject({ sufficient: 1, enrich: 0 });
  });

  it("ignores decodes for VINs outside the inventory", () => {
    const out = inventoryVinEvidence({ vehicles: [feed(A)], decodes: [decode(B)], oem: [], policy, perVinMicrousd: null, now });
    expect(out.sources.decode).toBe(0);
  });
});

describe("registry import (dry run)", () => {
  it("inserts new VINs, keeps identical rows and sends differing rows to review", async () => {
    const { planRegistryImport, toRegistryRow } = await import("./evidenceInventory");
    const out = inventoryVinEvidence({ vehicles: [feed(A), feed(B)], decodes: [decode(A)], oem: [], policy, perVinMicrousd: null, now });
    expect(out.configurations.every((c) => c.reuseScope.join() === "autospy")).toBe(true);
    const [a, b] = out.configurations;
    const existingB = { ...toRegistryRow(b) };
    const existingA = { ...toRegistryRow(a), trim_name: "PURE" };
    const plan = planRegistryImport(out.configurations, [existingA, existingB]);
    expect(plan.insert).toEqual([]);
    expect(plan.unchanged).toEqual([B]);
    expect(plan.review).toEqual([{ vin: A, fields: ["trim_name"] }]);
    expect(planRegistryImport(out.configurations, []).insert.map((r) => [r.vin, r.completeness])).toEqual([[A, "model_comparison"], [B, "model_comparison"]]);
  });
});

describe("evidence tiers", () => {
  it("never calls a decoder-only INFINITI build exact", () => {
    const out = inventoryVinEvidence({ vehicles: [feed(A), feed(B, { trim: null }), feed(C)], decodes: [decode(A)], oem: [{ vin: C, source: "oem_window_sticker", observedAt: now, fields: { optionCodes: ["P10"], totalMsrpCents: 5_899_500 } }], policy, perVinMicrousd: null, now });
    expect(out.byTier).toMatchObject({ trim_level: 1, model_level: 1, exact_build: 1, verified_equipment: 0 });
  });
  it("flags conflicting identity and missing records", () => {
    expect(evidenceTier(null)).toBe("unknown");
    const out = inventoryVinEvidence({ vehicles: [feed(A, { trim: "PURE" })], decodes: [decode(A)], oem: [{ vin: A, source: "oem_window_sticker", observedAt: now, fields: { trim: "LUXE" } }], policy, perVinMicrousd: null, now });
    expect(out.byTier.conflicting).toBe(1);
  });
});
