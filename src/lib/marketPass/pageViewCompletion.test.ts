import { describe, expect, it } from "vitest";
import { MOCK_USED_FEE } from "@/pages/VehiclePassportV3";
import { derivePassport } from "@/lib/passportV2Data";
import { buildMarketPassPageView, checkNextStep, collectDocumentLinks, marketFactsBesideAssessment, toPublicListing } from "./pageView";
import { NOW, pageViewFixtures } from "./__fixtures__/pageViewRows";

type Row = Record<string, unknown>;
const base = MOCK_USED_FEE as Row;
const attrs = (base.mc_attributes ?? {}) as Row;

/** The live Harte QX50 shape: a CARFAX One-Owner badge copied from the dealer's ad, no provider owner count. */
const badgeOnlyRow = (): Row => ({
  ...base, id: "mock-badge", slug: "sample-badge", vin: "3PCAJ5FB9PF120639", ymm: "2023 INFINITI QX50", mileage: 29989,
  mc_attributes: { ...attrs, owner_count: null, carfax_1_owner: true, one_owner_source: "dealer_vdp" },
  history_report: { provider: "carfax", url: "https://www.carfax.com/VehicleHistory/p/Report.cfx?vin=3PCAJ5FB9PF120639" },
});

describe("ownership has one provenance", () => {
  it("a dealer-attested owner count never reads as reported by a history provider", () => {
    const v = buildMarketPassPageView(badgeOnlyRow(), { nowMs: NOW });
    expect(v.verification?.checks.find((c) => c.key === "ownership")?.status).toBe("dealer_attested");
    const owners = v.history?.facts.find((f) => f.key === "owners");
    expect(owners?.sub).toBe("Dealer attested, not independently verified");
    expect(owners?.verified).toBe(false);
    const text = JSON.stringify({ facts: v.history?.facts, timeline: v.history?.timeline, strengths: v.strengths?.items });
    expect(text).not.toMatch(/Reported by CARFAX|One owner reported \(CARFAX\)/);
    expect(v.strengths?.items).toContain("One owner, as stated by the dealership");
  });

  it.each(Object.entries(pageViewFixtures()))("%s: the owners fact follows the ownership check", (_n, row) => {
    const v = buildMarketPassPageView(row, { nowMs: NOW });
    const status = v.verification?.checks.find((c) => c.key === "ownership")?.status;
    const owners = v.history?.facts.find((f) => f.key === "owners");
    if (!owners) return;
    if (status === "verified") expect(owners.sub).toMatch(/^Verified/);
    else expect(owners.sub).toMatch(/not independently verified/);
  });
});

describe("every check carries its explanation and next step", () => {
  it.each(Object.entries(pageViewFixtures()))("%s", (_n, row) => {
    const v = buildMarketPassPageView(row, { nowMs: NOW });
    for (const c of v.verification?.checks ?? []) {
      expect("finding" in c).toBe(true);
      if (c.status === "verified") expect(c.nextStep).toBeNull();
      else expect(c.nextStep).toBeTruthy();
    }
  });

  it("a pending recall points to a VIN lookup and never says no open recalls", () => {
    expect(checkNextStep({ key: "recall", status: "pending" })).toMatch(/nhtsa\.gov\/recalls/);
    const v = buildMarketPassPageView(badgeOnlyRow(), { nowMs: NOW });
    const recall = v.verification?.checks.find((c) => c.key === "recall");
    if (recall && recall.status !== "verified") {
      expect(recall.finding ?? "").not.toMatch(/No open safety recalls/i);
      expect(v.strengths?.items.join(" ")).not.toMatch(/No open recalls/i);
    }
  });
});

describe("warranty terms are not remaining coverage", () => {
  it("a used car without a confirmed in-service date shows no miles-left bar", () => {
    const row = { ...badgeOnlyRow(), warranty_info: { factory_months: 48, factory_miles: 60000, powertrain_months: 72, powertrain_miles: 70000 } };
    const v = buildMarketPassPageView(row, { nowMs: NOW });
    expect(v.warranty?.bars ?? []).toEqual([]);
    expect(JSON.stringify(v.warranty)).not.toMatch(/mi left/);
    const w = v.verification?.checks.find((c) => c.key === "warranty");
    if (w?.status === "verified") expect(w.finding).toMatch(/Remaining coverage depends on the in-service date/);
  });
});

describe("OEM documents keep their own model year", () => {
  const listing = (doc: Row) => toPublicListing({ ...badgeOnlyRow(), ...doc });
  it("a 2025 brochure on a 2023 car is labelled as a 2025 reference, never as 2023", () => {
    const l = listing({ oem_brochure: { url: "https://example.com/qx50-2025.pdf", year: 2025 }, oem_owners_manual: { url: "https://example.com/qx50-2025-om.pdf", year: 2025 } });
    const links = collectDocumentLinks(l, derivePassport(l as never));
    const brochure = links.find((d) => d.key === "brochure");
    const manual = links.find((d) => d.key === "manual");
    expect(brochure?.title).toBe("Official INFINITI Brochure (2025 model year, reference)");
    expect(brochure?.why).toMatch(/No 2023 brochure is on file/);
    expect(manual?.title).toMatch(/\(2025 model year, reference\)$/);
    expect(JSON.stringify(links)).not.toMatch(/\(2023\)/);
  });
  it("a matching year reads plainly", () => {
    const l = listing({ oem_brochure: { url: "https://example.com/qx50-2023.pdf", year: 2023 } });
    expect(collectDocumentLinks(l, derivePassport(l as never)).find((d) => d.key === "brochure")?.title).toBe("Official INFINITI Brochure (2023)");
  });
});

describe("market facts beside the assessment", () => {
  it("keep the provider range and never a position or above/below figure", () => {
    const d = { ...derivePassport(toPublicListing(base) as never), marketLow: 30000, marketHigh: 36000, marketAvg: 33000, marketBasisWeak: false, marketCheckedAt: new Date(NOW - 3 * 86_400_000).toISOString() };
    const mi = marketFactsBesideAssessment(d, true, "unavailable", NOW);
    expect(mi.unavailable).toBe(false);
    expect(mi.range?.low.display).toBe("$30,000");
    expect(mi.pricePosition).toBeNull();
    expect(mi.vsMarket).toBeNull();
    expect(mi.estimatedMarketValue).toBeNull();
  });
  it("say why when the claim is not publishable or there is no range", () => {
    const d = derivePassport(toPublicListing(base) as never);
    expect(marketFactsBesideAssessment(d, false, "Market comparison unavailable.")).toMatchObject({ unavailable: true, unavailableMessage: "Market comparison unavailable.", range: null });
  });
});
