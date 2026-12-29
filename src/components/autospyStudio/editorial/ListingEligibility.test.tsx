import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES, SILVERADO_VIN } from "@/lib/autospyStudio/fixture";
import { ListingEligibility, listingState } from "./ListingEligibility";
import { EvidencePanel } from "../EvidencePanel";
import { parseDealerPath } from "@/pages/autospyStudio/DealerPreview";

const s = buildSnapshot({
  dealer: FIXTURE_DEALERS[0],
  competitors: FIXTURE_COMPETITORS.filter(c => DEFAULT_COMPETITOR_IDS.includes(c.id)),
  vehicles: FIXTURE_VEHICLES.filter(v => DEFAULT_VINS.includes(v.vin)),
  offers: FIXTURE_OFFERS,
  outputs: { png: { executive: true, vin: true, morning: true }, site: true },
  createdAt: "2026-12-11T12:00:00Z", sample: true,
});
const cmp = s.comparisons.find(c => c.vin === SILVERADO_VIN)!;
const colonial = cmp.rows.find(r => r.rooftopId === "rv-colonial")!;
const cargill = cmp.rows.find(r => r.rooftopId === "rv-cargill")!;
describe("listing eligibility", () => {
  it("does not treat a required-spec match as a verified offer", () => {
    expect(listingState(s, colonial)).toBe("verify");
    expect(listingState(s, cargill)).toBe("no_match");
    expect(listingState(s, { ...colonial, rank: null })).toBe("no_match");
    expect(listingState(s, { ...colonial, matchTier: "similar_equipment" })).toBe("no_match");
    expect(listingState(s, { ...colonial, evidence: null })).toBe("no_listing");
  });
  it("fails closed for stale, missing and unselected sources", () => {
    expect(listingState({ ...s, competitors: s.competitors.map(c => c.id === colonial.rooftopId ? { ...c, feed: "stale" } : c) }, colonial)).toBe("delayed");
    expect(listingState({ ...s, competitors: [] }, colonial)).toBe("no_feed");
  });
  it("filters actual snapshot comparisons and opens internal listing evidence", () => {
    render(<MemoryRouter><ListingEligibility snapshot={s} linkBase="/fixture" /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Your vehicle"), { target: { value: SILVERADO_VIN } });
    const list = screen.getByRole("list", { name: "Listing eligibility comparisons" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(within(list).getByRole("link", { name: /Colonial Chevrolet/ }).getAttribute("href")).toBe("/fixture/vin/" + SILVERADO_VIN + "/offer/rv-colonial");
    fireEvent.change(screen.getByLabelText("Eligibility state"), { target: { value: "no_match" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Drivetrain differs")).toBeTruthy();
    expect(within(list).getByText("$47,800")).toBeTruthy();
    expect(within(list).queryByRole("link", { name: /Colonial Chevrolet/ })).toBeNull();
  });
  it("retains original evidence and unknown terms without inventing option codes", () => {
    render(<EvidencePanel row={colonial} sample />);
    expect(screen.getByRole("heading", { name: "Original offer" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Vehicle equipment" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Unknown terms" })).toBeTruthy();
    expect(screen.getByText("Not reported")).toBeTruthy();
    expect(screen.getByText("Offer terms")).toBeTruthy();
  });
  it("routes eligibility through the existing snapshot-only dealer page", () => {
    expect(parseDealerPath("eligibility")).toEqual({ page: "eligibility" });
  });
});
