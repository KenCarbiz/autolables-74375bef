import { Link, Navigate, Route, Routes } from "react-router-dom";
import { failureLabel } from "@/lib/autospy/delivery";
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

// Live competitor set and collection status. Editing stays in the existing
// AutoSpy competitor manager; this screen never changes the watchlist itself.
function LiveSources({ title }: { title: string }) {
  const { keep, sources, state } = usePreview();
  const when = (s: string | null) => (s ? new Date(s).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Never");
  return (
    <DealerShell title={title}>
      <PageTitle title={title} crumbs={[{ to: keep("/dashboard"), label: "Dashboard" }]} />
      {state === "error" && <Notice tone="unavailable" icon="alert"><strong>Live snapshot unavailable.</strong> Competitor status could not be read.</Notice>}
      <div className="mt-3 overflow-x-auto rounded-xl border border-[#D0D5DD] bg-white">
        <table className="w-full text-left text-[15px] md:min-w-[640px]">
          <thead className="border-b border-[#D0D5DD] bg-[#F4F6F7] text-[#112535]">
            <tr>{["Approved competitor", "Distance", "Last collection", "Result", "Checked in 36 h"].map((h, i) => <th key={h} scope="col" className={`px-3 py-2 font-semibold ${i === 1 || i === 4 ? "hidden md:table-cell" : ""}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-[#E4E7EC]">
            {sources.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2 font-semibold text-[#112535]">{r.name}</td>
                <td className="hidden px-3 py-2 tabular-nums md:table-cell">{r.distanceMiles === null ? "Unknown" : `${r.distanceMiles} mi`}</td>
                <td className="px-3 py-2">{when(r.completedAt)}</td>
                <td className="px-3 py-2">{r.status ?? "Never run"}{r.status === "failed" && <span className="block text-[13px] text-[#5B6676]">{failureLabel(r.reason)}</span>}</td>
                <td className="hidden px-3 py-2 md:table-cell">{r.checked ? "Yes" : "No"}</td>
              </tr>
            ))}
            {sources.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-[#5B6676]">No approved competitors for this rooftop.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[14px] text-[#5B6676]">Five competitors by default. Change the set in <Link className="font-semibold text-[#006B60] underline" to="/autospy/competitors/manage">AutoSpy competitors</Link>; expansion needs an entitlement and approval.</p>
    </DealerShell>
  );
}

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
      <Route path="inventory/aging" element={<Aging />} />
      <Route path="inventory/supply" element={<Supply />} />
      <Route path="inventory/model/:model" element={<ModelDrill />} />
      <Route path="inventory/:id/price" element={<VinPrice />} />
      <Route path="inventory/:id/discount" element={<VinDiscount />} />
      <Route path="inventory/:id/equipment" element={<VinEquipment />} />
      <Route path="inventory/:id/evidence/:obs" element={<Evidence />} />
      <Route path="inventory/:id/history" element={d(<History />, "Price history")} />
      <Route path="inventory/:id/consistency" element={d(<Consistency />, "Channels")} />
      <Route path="reports" element={<Reports />} />
      <Route path="reports/:reportId/mobile" element={<MobileEmail />} />
      <Route path="decisions" element={d(<DecisionsHome />, "Decisions")} />
      <Route path="decisions/assignments" element={d(<AssignmentQueue />, "Assignments")} />
      <Route path="decisions/assignments/:assignmentId" element={d(<AssignmentDetail />, "Assignment")} />
      <Route path="decisions/:id" element={d(<Recommendation />, "Recommendation")} />
      <Route path="decisions/:id/simulator" element={d(<Simulator />, "Simulator")} />
      <Route path="decisions/:id/review" element={d(<Review />, "Review")} />
      <Route path="more" element={<MoreScreen />} />
      <Route path="executive" element={d(<Executive />, "Executive")} />
      <Route path="executive/impact" element={d(<MonthlyImpact />, "Monthly impact")} />
      <Route path="admin/competitors" element={source === "live" ? <LiveSources title="Competitors" /> : <CompetitorConfig />} />
      <Route path="admin/collection" element={source === "live" ? <LiveSources title="Collection" /> : <CollectionSettings />} />
      <Route path="marketproof" element={d(<MarketProofStaffHome />, "MarketProof")} />
      <Route path="marketproof/:token/*" element={d(<MarketProofRoutes />, "MarketProof")} />
      <Route path="*" element={<Navigate to="dashboard" replace />} />
    </Routes>
    </NationalSourceProvider>
  );
}
