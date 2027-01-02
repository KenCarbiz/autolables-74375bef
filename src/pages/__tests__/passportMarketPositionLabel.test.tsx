// The market-position caption under the price scale keyed its "above" branch on
// belowMarket being negative. belowMarket is never negative: above market it is
// null and the amount lives in aboveMarket. So a car priced above its estimate
// drew its dot toward the red end of the scale over the caption "Near Est.
// Market". These tests render the served page on both breakpoints.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import fx from "@/lib/passport/__fixtures__/livePassports.2026-11-07.json";
import type { VehicleListing } from "@/hooks/useVehicleListing";

let current: VehicleListing;
vi.mock("@/hooks/usePublicListing", async () => {
  const { governPublicListing } = await vi.importActual<typeof import("@/lib/passport/publicSurface")>("@/lib/passport/publicSurface");
  return { usePublicListing: () => ({ listing: governPublicListing(current).listing, loading: false, notFound: false, rateLimited: false }) };
});
vi.mock("@/hooks/usePublishedWindowSticker", () => ({ usePublishedWindowSticker: () => ({ data: null, isLoading: false }) }));
vi.mock("@/lib/engagement/customerEngagement", () => ({
  trackCustomerEngagement: vi.fn(), trackPassportOpened: vi.fn(), trackWindowStickerScanned: vi.fn(), trackCustomerCtaClicked: vi.fn(), trackLeadSubmitted: vi.fn(),
}));

import VehiclePassportGoverned from "../VehiclePassportGoverned";

const PRICE = 29981;
// The fixture's own price against an estimate `offset` dollars away from it,
// on a provider range wide enough to hold both.
const qx55At = (offset: number): VehicleListing => {
  const l = JSON.parse(JSON.stringify((fx as unknown as Record<string, VehicleListing>).activeQX55)) as VehicleListing;
  const now = new Date().toISOString();
  const value = PRICE - offset;
  Object.assign(l as object, {
    market_value: value, market_checked_at: now,
    market_payload: { marketValue: value, low: value - 4000, high: value + 4000, checked_at: now },
  });
  return l;
};

const setDesktop = (desktop: boolean) => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true, writable: true,
    value: (q: string) => ({ matches: desktop, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }),
  });
};
// The Market Intelligence module only, so a caption elsewhere cannot satisfy these.
const textOf = (listing: VehicleListing): string => {
  current = listing;
  const { container } = render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/v/${listing.slug}`]}>
        <Routes><Route path="/v/:slug" element={<VehiclePassportGoverned />} /></Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );
  const market = container.querySelectorAll('[data-module="market"]');
  expect(market.length).toBe(1);
  return market[0].textContent ?? "";
};

describe("served Passport: the market-position caption says which side of the estimate the price is on", () => {
  beforeEach(() => { if (!("IntersectionObserver" in window)) (window as unknown as Record<string, unknown>).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }; });
  afterEach(cleanup);

  it("the fixture carries the price these offsets are measured from", () => {
    expect(qx55At(0).price).toBe(PRICE);
  });

  for (const desktop of [false, true]) {
    const bp = desktop ? "desktop" : "mobile";

    it(`${bp}: $1,500 over the estimate reads Above Est. Market, with the amount captioned as above`, () => {
      setDesktop(desktop);
      const text = textOf(qx55At(1500));
      expect(text).toContain("Above Est. Market");
      expect(text).not.toContain("Near Est. Market");
      expect(text).toContain("$1,500");
      expect(text).toContain("above est. value");
      expect(text).not.toContain("vs est. value");
    });

    it(`${bp}: $1,500 under the estimate reads Below Est. Market`, () => {
      setDesktop(desktop);
      const text = textOf(qx55At(-1500));
      expect(text).toContain("Below Est. Market");
      expect(text).not.toContain("Above Est. Market");
      expect(text).toContain("below est. value");
    });

    it(`${bp}: within $250 either way reads Near Est. Market`, () => {
      setDesktop(desktop);
      for (const offset of [250, -250, 0]) {
        const text = textOf(qx55At(offset));
        expect(text, String(offset)).toContain("Near Est. Market");
        expect(text, String(offset)).not.toContain("Above Est. Market");
        expect(text, String(offset)).not.toContain("Below Est. Market");
        cleanup();
      }
    });
  }
});
