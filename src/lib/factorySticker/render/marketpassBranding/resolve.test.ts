import { describe, expect, it } from "vitest";
import { buildRenderLayout, type FactoryStickerRenderData } from "../contract";
import { themeFor } from "../__fixtures__/renderData";
import { pathfinderReferenceMatchData, qx60ReferenceMatchData } from "../__fixtures__/letterMasters";
import { normalizeForSticker } from "../../../../../supabase/functions/factory-sticker-orchestrate/normalize";
import { planGeneration } from "../../generationPlan";
import { buildListing, loadFixture, NEW_TITLE, passportUrlFor, TEMPLATE_VERSION } from "../../__acceptance__/harness";
import { DEFAULT_MARKETPASS_QR_PROFILE } from "./paint";
import { resolveMarketpassBranding, type MarketpassBrandingRow } from "./resolve";

const GROUP = "3f0f97f5-4151-4e32-88ef-e2d6fc5a3142";
const HARTFORD = "45cdc1e0-7e88-4b44-9d07-27369d74ab21";
const WALLINGFORD = "e400e636-0909-4b36-822e-caa2b5ae7381";
const OTHER = "11111111-1111-1111-1111-111111111111";

const rows: MarketpassBrandingRow[] = [
  { tenant_id: null, store_id: null, variant_id: "s-modern" },
  { tenant_id: GROUP, store_id: null, variant_id: "v-oem-admin" },
  { tenant_id: GROUP, store_id: HARTFORD, variant_id: "w-oem-board" },
  { tenant_id: OTHER, store_id: WALLINGFORD, variant_id: "s-dealer" },
];

describe("MarketPASS Branding inheritance: rooftop, then dealer group, then platform default", () => {
  it("uses the rooftop's own choice", () => {
    expect(resolveMarketpassBranding(rows, GROUP, HARTFORD)).toEqual({ variantId: "w-oem-board", level: "rooftop" });
  });

  it("a sister rooftop with no choice keeps the group's", () => {
    expect(resolveMarketpassBranding(rows, GROUP, WALLINGFORD)).toEqual({ variantId: "v-oem-admin", level: "group" });
  });

  it("a legacy listing keyed by the tenant id reads the group choice", () => {
    expect(resolveMarketpassBranding(rows, GROUP, GROUP)).toEqual({ variantId: "v-oem-admin", level: "group" });
    expect(resolveMarketpassBranding(rows, GROUP, null)).toEqual({ variantId: "v-oem-admin", level: "group" });
  });

  it("falls back to the platform default, then to the template's own panel", () => {
    expect(resolveMarketpassBranding(rows, OTHER, null)).toEqual({ variantId: "s-modern", level: "system" });
    expect(resolveMarketpassBranding([], OTHER, null)).toEqual({ variantId: null, level: "none" });
  });

  it("never reads a rooftop row that belongs to another tenant", () => {
    const foreign: MarketpassBrandingRow[] = [
      { tenant_id: OTHER, store_id: HARTFORD, variant_id: "s-dealer" },
      { tenant_id: GROUP, store_id: null, variant_id: "v-oem-admin" },
    ];
    expect(resolveMarketpassBranding(foreign, GROUP, HARTFORD)).toEqual({ variantId: "v-oem-admin", level: "group" });
  });

  it("a cleared rooftop inherits; an explicit current panel stops inheritance", () => {
    const cleared = rows.map((r) => (r.store_id === HARTFORD ? { ...r, variant_id: null } : r));
    expect(resolveMarketpassBranding(cleared, GROUP, HARTFORD)).toEqual({ variantId: "v-oem-admin", level: "group" });
    const legacy = rows.map((r) => (r.store_id === HARTFORD ? { ...r, variant_id: "legacy-panel" } : r));
    expect(resolveMarketpassBranding(legacy, GROUP, HARTFORD)).toEqual({ variantId: null, level: "rooftop" });
  });

  it("reads rows saved before the rooftop column existed as group and system rows", () => {
    const old = [{ tenant_id: null, variant_id: null }, { tenant_id: GROUP, variant_id: "v-oem-admin" }];
    expect(resolveMarketpassBranding(old, GROUP, HARTFORD)).toEqual({ variantId: "v-oem-admin", level: "group" });
  });
});

// Factory Split (w-oem-board) on the INFINITI/Nissan Letter master, against the
// 0.5 in QR floor Ken approved on Dec 7: the full tile including the quiet zone
// is at least 36 pt and each module at least 0.96 pt.
describe("Factory Split clears the 0.5 in QR floor on the Letter master", () => {
  const withSplit = (d: FactoryStickerRenderData): FactoryStickerRenderData =>
    ({ ...d, marketpassBranding: { variantId: "w-oem-board", dealerName: "Harte INFINITI" } });
  const minTile = DEFAULT_MARKETPASS_QR_PROFILE.minTilePt;
  const minModuleMm = (DEFAULT_MARKETPASS_QR_PROFILE.minModulePt * 25.4) / 72;

  const reference: Array<[string, FactoryStickerRenderData, ReturnType<typeof themeFor>]> = [
    ["QX60 reference", qx60ReferenceMatchData(), themeFor("infiniti")],
    ["QX60 reference without origin facts", { ...qx60ReferenceMatchData(), assembly: { plant: null, city: null, country: null }, partsContent: null }, themeFor("infiniti")],
    ["Pathfinder reference", pathfinderReferenceMatchData(), themeFor("nissan")],
  ];

  it.each(reference)("%s prints Factory Split with a QR at or above the floor", (_n, data, theme) => {
    const m = buildRenderLayout(withSplit(data), theme);
    expect(m.fit.ok).toBe(true);
    expect(m.marketpassBranding).toMatchObject({ requested: "w-oem-board", applied: true });
    expect(m.marketpassBranding!.qrTileMm!).toBeGreaterThanOrEqual(12.7);
    expect(m.marketpassBranding!.qrModuleMm!).toBeGreaterThanOrEqual(minModuleMm - 1e-3);
    const qr = m.pages[0].primitives.find((p) => p.kind === "qr" && p.payload === data.passportUrl);
    expect(qr && qr.kind === "qr" ? qr.size : 0).toBeGreaterThanOrEqual(minTile);
  });

  it("prints on every saved Harte INFINITI vehicle with a build sheet, never below the floor", { timeout: 120_000 }, () => {
    const fx = loadFixture();
    const outcomes: Array<{ vin: string; applied: boolean; reason?: string; tile?: number }> = [];
    for (const v of fx.vehicles) {
      const listing = buildListing(fx, v);
      const mc = listing.mc_attributes;
      const sheet = (mc.build_sheet ?? null) as Record<string, unknown> | null;
      if (!sheet) continue;
      const normalized = normalizeForSticker(listing, {}, passportUrlFor(listing), NEW_TITLE);
      const plan = planGeneration({
        vin: listing.vin, condition: String(listing.condition || "used").toLowerCase(),
        corroboratingCondition: typeof mc.condition === "string" ? mc.condition : null,
        corroboratingMake: typeof mc.make === "string" ? mc.make : null,
        manufacturer: typeof sheet.manufacturer === "string" ? sheet.manufacturer : null,
        stickerSettings: {}, dealerSettings: {}, normalized, templateVersion: TEMPLATE_VERSION, storedOverride: null,
      });
      if (plan.kind === "ineligible" || plan.kind === "selection_blocked") continue;
      const m = buildRenderLayout(withSplit(normalized.data), plan.theme);
      if (!m.fit.ok) continue;
      const o = m.marketpassBranding;
      outcomes.push({ vin: listing.vin, applied: !!o?.applied, reason: o?.reason, tile: o?.qrTileMm });
      if (o?.applied) expect(o.qrTileMm!, listing.vin).toBeGreaterThanOrEqual(12.7);
      else expect(o?.reason, listing.vin).not.toBe("qr_below_print_profile");
    }
    if (process.env.MPB_REPORT) console.log(JSON.stringify(outcomes));
    expect(outcomes.length).toBeGreaterThan(0);
    expect(outcomes.filter((o) => o.applied).length).toBeGreaterThan(0);
  });
});
