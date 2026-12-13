// The Demo Studio build acceptance: 15 admin views and 14 dealer views, each
// with the fixture route that draws it and a phrase that proves it rendered.
// scripts/autospy-studio-matrix.mjs opens every row in Chromium.

const D = "/autospy-studio-fixture/demos/demo-scranton-norwich";
const G = "state=generated";
const SIL = "3GCUDDED4TG102187";

export interface StudioView {
  id: string;
  group: "admin" | "dealer";
  name: string;
  path: string;
  expect: string;
  viewport?: "mobile";
  /** Clicks before capture, in order, by exact accessible name of a button, tab or checkbox. */
  clicks?: string[];
}

export const STUDIO_VIEWS: StudioView[] = [
  { id: "A01", group: "admin", name: "Demo library", path: "/autospy-studio-fixture", expect: "Demo library" },
  { id: "A02", group: "admin", name: "Dealer search", path: `${D}/dealer`, expect: "Find the prospect dealer" },
  { id: "A03", group: "admin", name: "Rooftop, OEM and contact confirmation", path: `${D}/dealer`, expect: "Internal prospect contact" },
  { id: "A04", group: "admin", name: "Radius, list and map competitor selection", path: `${D}/competitors?view=map`, expect: "Schematic. Positions" },
  { id: "A05", group: "admin", name: "Competitor detail", path: `${D}/competitors?view=list&rival=rv-colonial`, expect: "Stop watching" },
  { id: "A06", group: "admin", name: "Coverage recovery", path: `${D}/competitors?view=list`, expect: "Coverage recovery", clicks: ["Watch Sample Chevrolet F"] },
  { id: "A07", group: "admin", name: "Vehicle selection", path: `${D}/vehicles?view=select`, expect: "New Chevrolet vehicles" },
  { id: "A08", group: "admin", name: "VIN evidence review", path: `${D}/vehicles?view=evidence&vin=${SIL}&rival=rv-colonial`, expect: "Why it matched" },
  { id: "A09", group: "admin", name: "Output settings", path: `${D}/generate`, expect: "Choose demo outputs" },
  { id: "A10", group: "admin", name: "Generation status", path: `${D}/generate?${G}`, expect: "Freeze the snapshot" },
  { id: "A11", group: "admin", name: "Preview and export", path: `${D}/review?view=preview&${G}`, expect: "Dealer preview" },
  { id: "A12", group: "admin", name: "Publish access", path: `${D}/review?view=publish&${G}`, expect: "Private link created", clicks: ["Create private link"] },
  { id: "A13", group: "admin", name: "VIN by rival coverage matrix", path: `${D}/vehicles?view=matrix`, expect: "Coverage by VIN and rival" },
  { id: "A14", group: "admin", name: "Failed output retry", path: `${D}/generate?fail=1`, expect: "Retry failed output", clicks: ["Generate preview"] },
  { id: "A15", group: "admin", name: "Published link management and revocation", path: `${D}/review?view=publish&${G}`, expect: "Withdrawn", clicks: ["Create private link", "Published links", "Withdraw"] },
  { id: "D01", group: "dealer", name: "Private overview", path: `${D}/preview?${G}`, expect: "Your vehicles" },
  { id: "D02", group: "dealer", name: "Inventory", path: `${D}/preview/inventory?${G}`, expect: "Lowest rival" },
  { id: "D03", group: "dealer", name: "VIN comparison (Silverado)", path: `${D}/preview/vin/${SIL}?${G}`, expect: "Qualified offers, lowest first" },
  { id: "D04", group: "dealer", name: "Offer evidence", path: `${D}/preview/vin/${SIL}/offer/rv-colonial?${G}`, expect: "Offer terms" },
  { id: "D05", group: "dealer", name: "Market map", path: `${D}/preview/map?${G}`, expect: "Market map" },
  { id: "D06", group: "dealer", name: "Morning AutoSpy", path: `${D}/preview/morning?${G}`, expect: "since yesterday" },
  { id: "D07", group: "dealer", name: "Match and source states", path: `${D}/preview/states?${G}`, expect: "No comparable build" },
  { id: "D08", group: "dealer", name: "Expired-link view", path: `/autospy-studio-fixture/site/${"x".repeat(43)}`, expect: "no longer available" },
  { id: "D09", group: "dealer", name: "Executive PNG", path: `${D}/preview/png/executive?${G}`, expect: "Executive summary" },
  { id: "D10", group: "dealer", name: "VIN PNG", path: `${D}/preview/png/vin/${SIL}?${G}`, expect: "#3 of 5" },
  { id: "D11", group: "dealer", name: "Morning report PNG", path: `${D}/preview/png/morning?${G}`, expect: "Morning AutoSpy" },
  { id: "D12", group: "dealer", name: "Mobile view", path: `${D}/preview/vin/${SIL}?${G}`, expect: "Qualified offers, lowest first", viewport: "mobile" },
  { id: "D13", group: "dealer", name: "Listing eligibility", path: `${D}/preview/eligibility?${G}`, expect: "Listing Eligibility" },
  { id: "D14", group: "dealer", name: "Listing eligibility mobile", path: `${D}/preview/eligibility?${G}`, expect: "Listing Eligibility", viewport: "mobile" },
];
