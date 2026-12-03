import { applyPriceProof } from "../../../supabase/functions/_shared/priceProof";
import { describe, expect, it } from "vitest";
import { buildMarketPassAssessment } from "../intelligence/marketPass/assessment";
import { asPublicMarketPass, toPublicContract } from "../intelligence/marketPass/publicContract";
import { NOW, TENANT, settings, usedRow } from "../intelligence/marketPass/__fixtures__/rows";
import { decidePageViewResponse } from "./pageViewHandler";
import MarketPassIndicators from "../../components/passport/next/MarketPassIndicators";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const row = usedRow();
const contract = toPublicContract(buildMarketPassAssessment({ row, settings: settings(), nowMs: NOW }));
const req = { row, settings: settings(true), caller: { userId: null, memberTenantIds: [] }, nowMs: NOW, expectedTenantId: TENANT };

describe("the customer page and AutoFilm use the same server assessment", () => {
  it("forwards the price-proof governed public envelope into the page's presentation block", () => {
    const r = decidePageViewResponse({ ...req, publicAssessment: contract });
    const body = r.body as any;
    expect(body.marketpass).toEqual(contract);
    // One market judgment: the assessment's. Facts may stay; no position or above/below figure.
    const mi = body.page.marketIntelligence;
    if (mi) { expect(mi.pricePosition).toBeNull(); expect(mi.vsMarket).toBeNull(); expect(mi.estimatedMarketValue).toBeNull(); }
    expect(body.page.marketComparison).toBeNull();
    expect(body.page.assessment.priceFairness.explanation).toBe(contract.priceFairness.explanation);
    expect(body.page.assessment.vehicleConfidence.label).toBe(contract.vehicleConfidence.label);
    expect(JSON.stringify(body.page.assessment)).not.toMatch(/dataConfidence|marketDesirability|tenant_id/);
  });
  it("keeps the subject's advertised-price observations separate from the assessment", () => {
    const publicRow = { ...row, value_history: [
      { captured_at: "2026-06-01T00:00:00Z", listing_price: 26000, market_value: 34000 },
      { captured_at: "2026-06-05T00:00:00Z", listing_price: 25000, market_value: 35000 },
    ] };
    const result = decidePageViewResponse({ ...req, publicRow, publicAssessment: contract });
    expect(result.body).toMatchObject({ page: { marketComparison: {
      listingSeries: [{ at: "2026-06-01", value: 26000 }, { at: "2026-06-05", value: 25000 }],
      marketSeries: [], marketValue: null, diffText: null, staticPosition: null,
    } } });
  });
  it("never forwards a withheld asking price through the assessment", () => {
    const hidden = applyPriceProof({ ...row, price_parse_status: "warning" }, "withhold");
    const safe = toPublicContract(buildMarketPassAssessment({ row: hidden as never, settings: settings(), nowMs: NOW }));
    const body = decidePageViewResponse({ ...req, publicRow: hidden, publicAssessment: safe }).body as any;
    expect(body.marketpass.priceFairness.state).toBe("unavailable");
    expect(body.marketpass.priceFairness.deltaDollars).toBeNull();
    expect(body.marketpass.priceFairness.explanation).not.toMatch(/\$[\d,]+/);
    expect(body.marketpass.priceFairness.label).toBe("Price being confirmed");
    expect(body.marketpass.priceFairness.explanation).toMatch(/dealer confirms/);
    expect(JSON.stringify(body.marketpass)).not.toMatch(/\$[\d,]{3,}/);
  });
  it("does not rebuild an absent envelope from raw prices", () => {
    const body = decidePageViewResponse({ ...req, publicAssessment: null }).body as any;
    expect(body.marketpass).toBeNull();
    expect(body.page.assessment).toBeNull();
  });
  it("still respects the tenant flag and VIN binding", () => {
    expect((decidePageViewResponse({ ...req, settings: settings(false), publicAssessment: contract }).body as any).marketpass).toBeNull();
    expect(asPublicMarketPass(contract, "DIFFERENTVIN")).toBeNull();
    expect(asPublicMarketPass({ ...contract, audience: "dealer" })).toBeNull();
    expect(asPublicMarketPass({ ...contract, dataConfidence: {} })).toBeNull();
  });
  it("refuses a public row for a different VIN", () => {
    expect(decidePageViewResponse({ ...req, publicRow: { ...row, vin: "DIFFERENTVIN" }, publicAssessment: contract }).status).toBe(404);
  });
  it("labels approved rules correctly in the renderer", () => {
    const html = renderToStaticMarkup(createElement(MarketPassIndicators, { contract }));
    expect(html).toContain("Approved assessment rules");
    expect(html).not.toContain("not yet approved");
  });
});
