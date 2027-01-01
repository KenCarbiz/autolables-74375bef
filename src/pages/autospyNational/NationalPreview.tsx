import { Navigate, Route, Routes } from "react-router-dom";
import { Dashboard, InventoryList, Lookup, MarketPositionScreen, ModelDrill } from "./DashboardScreens";
import { Consistency, Evidence, History, VinDiscount, VinEquipment, VinPrice } from "./VinScreens";
import { MobileEmail, Reports } from "./ReportScreens";
import { AssignmentDetail, AssignmentQueue, DecisionsHome, Recommendation, Review, Simulator } from "./DecisionScreens";
import { Aging, CollectionSettings, CompetitorConfig, Executive, MonthlyImpact, MoreScreen, Supply } from "./OpsScreens";
import { MarketProofRoutes, MarketProofStaffHome } from "./MarketProof";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { Notice } from "@/components/autospyNational/ui";
import { NationalSourceProvider, usePreview, type NationalSource } from "./data";
import type { ReactElement } from "react";

// Screens that still draw on synthetic history, decisions or reports. In live
// mode they say so instead of showing demonstration numbers as market data.
function LiveUnavailable({ title }: { title: string }) {
  const { keep } = usePreview();
  return (
    <DealerShell title={title}>
      <PageTitle title={title} crumbs={[{ to: keep("/dashboard"), label: "Dashboard" }]} />
      <Notice tone="unavailable" icon="alert">
        <strong>Not connected to live data yet.</strong> This screen is available in the demonstration only, so nothing here is shown as your market.
      </Notice>
    </DealerShell>
  );
}

// Private national auto(SPY) screens. "live" reads the authenticated
// national_snapshot (stored data only, never a provider call); "demo" reads
// the synthetic fixture and is labelled as such on every screen.
export default function NationalPreview({ source = "live" }: { source?: NationalSource }) {
  const d = (el: ReactElement, title: string) => (source === "live" ? <LiveUnavailable title={title} /> : el);
  return (
    <NationalSourceProvider source={source}>
    <Routes>
      <Route index element={<Navigate to="dashboard" replace />} />
      <Route path="dashboard" element={<Dashboard />} />
      <Route path="inventory" element={<InventoryList />} />
      <Route path="inventory/market-position" element={<MarketPositionScreen />} />
      <Route path="inventory/vehicles" element={<InventoryList />} />
      <Route path="inventory/lookup" element={<Lookup />} />
      <Route path="inventory/aging" element={d(<Aging />, "Aging")} />
      <Route path="inventory/supply" element={d(<Supply />, "Supply")} />
      <Route path="inventory/model/:model" element={<ModelDrill />} />
      <Route path="inventory/:id/price" element={<VinPrice />} />
      <Route path="inventory/:id/discount" element={<VinDiscount />} />
      <Route path="inventory/:id/equipment" element={<VinEquipment />} />
      <Route path="inventory/:id/evidence/:obs" element={<Evidence />} />
      <Route path="inventory/:id/history" element={d(<History />, "Price history")} />
      <Route path="inventory/:id/consistency" element={d(<Consistency />, "Channels")} />
      <Route path="reports" element={d(<Reports />, "Reports")} />
      <Route path="reports/:reportId/mobile" element={d(<MobileEmail />, "Report")} />
      <Route path="decisions" element={d(<DecisionsHome />, "Decisions")} />
      <Route path="decisions/assignments" element={d(<AssignmentQueue />, "Assignments")} />
      <Route path="decisions/assignments/:assignmentId" element={d(<AssignmentDetail />, "Assignment")} />
      <Route path="decisions/:id" element={d(<Recommendation />, "Recommendation")} />
      <Route path="decisions/:id/simulator" element={d(<Simulator />, "Simulator")} />
      <Route path="decisions/:id/review" element={d(<Review />, "Review")} />
      <Route path="more" element={d(<MoreScreen />, "More")} />
      <Route path="executive" element={d(<Executive />, "Executive")} />
      <Route path="executive/impact" element={d(<MonthlyImpact />, "Monthly impact")} />
      <Route path="admin/competitors" element={d(<CompetitorConfig />, "Competitors")} />
      <Route path="admin/collection" element={d(<CollectionSettings />, "Collection")} />
      <Route path="marketproof" element={d(<MarketProofStaffHome />, "MarketProof")} />
      <Route path="marketproof/:token/*" element={d(<MarketProofRoutes />, "MarketProof")} />
      <Route path="*" element={<Navigate to="dashboard" replace />} />
    </Routes>
    </NationalSourceProvider>
  );
}
