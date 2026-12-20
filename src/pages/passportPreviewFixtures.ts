import type { VehicleListing } from "@/hooks/useVehicleListing";
import type { PreviewScenario } from "@/lib/passport/previewScenario";
import { MOCK_LISTING, MOCK_NEW_2026, MOCK_NEW_MSRP, MOCK_SPARSE, MOCK_USED_FEE } from "./VehiclePassportV3";

// Preview-only review-state fixture (noindex). Lets the amber "review" layout
// be rendered locally at /v/:slug/verification?preview=1&scenario=review without
// polluting the shared MOCK_LISTING (which is the all-verified happy path).
export const MOCK_REVIEW_LISTING = {
  ...MOCK_LISTING,
  condition: "used",
  mileage: 12480,
  mc_attributes: { ...MOCK_LISTING.mc_attributes, carfax_clean_title: null, title_brand: "", owner_count: 1, accident_count: 0 },
  recall_status: "clear",
  open_recall_count: 1,
  recall_check: {
    checked_at: "2026-07-10T00:00:00Z", has_open: true, do_not_drive: false,
    campaigns: [{ campaignNumber: "25V-118", component: "Rear view camera", summary: "The rearview image may fail to display.", remedy: "Dealers will update the software free of charge." }],
  },
};

export const previewFixtureFor = (scenario: PreviewScenario | null): VehicleListing => (
  scenario === "review" ? MOCK_REVIEW_LISTING
  : scenario === "new2026" ? MOCK_NEW_2026
  : scenario === "sparse" ? MOCK_SPARSE
  : scenario === "newmsrp" ? MOCK_NEW_MSRP
  : scenario === "usedfee" ? MOCK_USED_FEE
  : MOCK_LISTING
) as unknown as VehicleListing;
