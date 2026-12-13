import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { AutospyGate } from "@/components/autospy/AutospyGate";
import { AutospyOverview, AutospySettings } from "./AutospyOverview";
import AutospySetup from "./AutospySetup";
import { CompetitorProfile, CompetitorsList, ManageCompetitors } from "./AutospyCompetitors";
import { ChangeDetail, ChangesList } from "./AutospyChanges";
import AutospyReports from "./AutospyReports";
import AutospyTerritory from "./AutospyTerritory";
import AutospySubscription from "./AutospySubscription";
import AutospyPlans from "./AutospyPlans";
import AutospyAdmin from "./AutospyAdmin";
import AutospyLiveChevrolet from "./AutospyLiveChevrolet";
import AutospyMorningReportsV2 from "./AutospyMorningReportsV2";
import AutospyMorningNotificationsV2 from "./AutospyMorningNotificationsV2";
import { oemRouteAllowed } from "@/lib/autospy/oemRuntime";

// Every /autospy route sits behind the server's answer. Without live paid
// access, or without the permission a page needs, the ordinary not-found page
// is drawn, the same one an unknown URL gets. The one exception is /plans,
// which its own server answer gates: an operator offer for this store.
export default function AutospyRoutes() {
  return (
    <Routes>
      <Route index element={<AutospyGate>{(c) => <AutospyOverview caps={c} />}</AutospyGate>} />
      <Route path="chevrolet/current-pricing" element={<AutospyGate allow={(c) => c.liveChevroletReadEnabled === true && c.canViewReports && c.canViewComparisons && c.oems.includes("CHEVROLET")}>{() => <AutospyLiveChevrolet />}</AutospyGate>} />
      <Route path="chevrolet/morning-reports" element={<AutospyGate allow={(c) => c.morningReportsV2Enabled === true && c.canViewReports && c.canViewComparisons && c.oems.includes("CHEVROLET")}>{() => <AutospyMorningReportsV2 />}</AutospyGate>} />
      <Route path="chevrolet/notifications" element={<AutospyGate allow={(c) => c.morningNotificationsV2Enabled === true && c.canViewReports && c.canViewComparisons && c.oems.includes("CHEVROLET")}>{() => <AutospyMorningNotificationsV2 />}</AutospyGate>} />
      <Route path="infiniti/current-pricing" element={<AutospyGate allow={(c) => oemRouteAllowed(c, "INFINITI", "live")}>{() => <AutospyLiveChevrolet oem="INFINITI" />}</AutospyGate>} />
      <Route path="infiniti/morning-reports" element={<AutospyGate allow={(c) => oemRouteAllowed(c, "INFINITI", "reports")}>{() => <AutospyMorningReportsV2 oem="INFINITI" />}</AutospyGate>} />
      <Route path="infiniti/notifications" element={<AutospyGate allow={(c) => oemRouteAllowed(c, "INFINITI", "notifications")}>{() => <AutospyMorningNotificationsV2 oem="INFINITI" />}</AutospyGate>} />
      <Route path="setup" element={<AutospyGate allow={(c) => c.canManageCompetitors}>{(c) => <AutospySetup caps={c} />}</AutospyGate>} />
      <Route path="competitors" element={<AutospyGate allow={(c) => c.canManageCompetitors || c.canViewReports}>{(c) => <CompetitorsList caps={c} />}</AutospyGate>} />
      <Route path="competitors/manage" element={<AutospyGate allow={(c) => c.canManageCompetitors}>{(c) => <ManageCompetitors caps={c} />}</AutospyGate>} />
      <Route path="competitors/:dealerId" element={<AutospyGate allow={(c) => c.canManageCompetitors || c.canViewReports}>{(c) => <CompetitorProfile caps={c} />}</AutospyGate>} />
      <Route path="changes" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <ChangesList caps={c} />}</AutospyGate>} />
      <Route path="changes/:eventId" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <ChangeDetail caps={c} />}</AutospyGate>} />
      <Route path="reports" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <AutospyReports caps={c} />}</AutospyGate>} />
      <Route path="reports/:reportId" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <AutospyReports caps={c} />}</AutospyGate>} />
      <Route path="settings/admin" element={<AutospyGate allow={(c) => c.canManageCompetitors || c.canManageSubscription}>{(c) => <AutospyAdmin caps={c} />}</AutospyGate>} />
      <Route path="settings/admin/:section" element={<AutospyGate allow={(c) => c.canManageCompetitors || c.canManageSubscription}>{(c) => <AutospyAdmin caps={c} />}</AutospyGate>} />
      <Route path="settings" element={<AutospyGate allow={(c) => c.canManageRecipients}>{(c) => <AutospySettings caps={c} />}</AutospyGate>} />
      <Route path="territory" element={<AutospyGate allow={(c) => c.canManageTerritory}>{(c) => <AutospyTerritory caps={c} />}</AutospyGate>} />
      <Route path="subscription" element={<AutospyGate allow={(c) => c.canManageSubscription}>{(c) => <AutospySubscription caps={c} />}</AutospyGate>} />
      <Route path="plans" element={<AutospyPlans />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
