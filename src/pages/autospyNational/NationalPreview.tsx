import { Navigate, Route, Routes } from "react-router-dom";
import { Dashboard, InventoryList, Lookup, MarketPositionScreen, ModelDrill } from "./DashboardScreens";
import { Consistency, Evidence, History, VinDiscount, VinEquipment, VinPrice } from "./VinScreens";
import { MobileEmail, Reports } from "./ReportScreens";
import { AssignmentDetail, AssignmentQueue, DecisionsHome, Recommendation, Review, Simulator } from "./DecisionScreens";
import { Aging, CollectionSettings, CompetitorConfig, Executive, MonthlyImpact, MoreScreen, Supply } from "./OpsScreens";
import { MarketProofRoutes, MarketProofStaffHome } from "./MarketProof";

// Development-only private preview of the national auto(SPY) design. Every
// screen reads the synthetic fixture; nothing calls a function or provider.
export default function NationalPreview() {
  return (
    <Routes>
      <Route index element={<Navigate to="dashboard" replace />} />
      <Route path="dashboard" element={<Dashboard />} />
      <Route path="inventory" element={<InventoryList />} />
      <Route path="inventory/market-position" element={<MarketPositionScreen />} />
      <Route path="inventory/vehicles" element={<InventoryList />} />
      <Route path="inventory/lookup" element={<Lookup />} />
      <Route path="inventory/aging" element={<Aging />} />
      <Route path="inventory/supply" element={<Supply />} />
      <Route path="inventory/model/:model" element={<ModelDrill />} />
      <Route path="inventory/:id/price" element={<VinPrice />} />
      <Route path="inventory/:id/discount" element={<VinDiscount />} />
      <Route path="inventory/:id/equipment" element={<VinEquipment />} />
      <Route path="inventory/:id/evidence/:obs" element={<Evidence />} />
      <Route path="inventory/:id/history" element={<History />} />
      <Route path="inventory/:id/consistency" element={<Consistency />} />
      <Route path="reports" element={<Reports />} />
      <Route path="reports/:reportId/mobile" element={<MobileEmail />} />
      <Route path="decisions" element={<DecisionsHome />} />
      <Route path="decisions/assignments" element={<AssignmentQueue />} />
      <Route path="decisions/assignments/:assignmentId" element={<AssignmentDetail />} />
      <Route path="decisions/:id" element={<Recommendation />} />
      <Route path="decisions/:id/simulator" element={<Simulator />} />
      <Route path="decisions/:id/review" element={<Review />} />
      <Route path="more" element={<MoreScreen />} />
      <Route path="executive" element={<Executive />} />
      <Route path="executive/impact" element={<MonthlyImpact />} />
      <Route path="admin/competitors" element={<CompetitorConfig />} />
      <Route path="admin/collection" element={<CollectionSettings />} />
      <Route path="marketproof" element={<MarketProofStaffHome />} />
      <Route path="marketproof/:token/*" element={<MarketProofRoutes />} />
      <Route path="*" element={<Navigate to="dashboard" replace />} />
    </Routes>
  );
}
