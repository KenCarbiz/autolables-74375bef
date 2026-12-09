import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { AutospyGate } from "@/components/autospy/AutospyGate";
import { AutospyOverview, AutospySettings } from "./AutospyOverview";
import AutospySetup from "./AutospySetup";
import { CompetitorProfile, CompetitorsList } from "./AutospyCompetitors";
import { ChangeDetail, ChangesList } from "./AutospyChanges";
import AutospyReports from "./AutospyReports";
import AutospyTerritory from "./AutospyTerritory";

// Every /autospy route sits behind the server's answer. Without live paid
// access, or without the permission a page needs, the ordinary not-found page
// is drawn, the same one an unknown URL gets.
export default function AutospyRoutes() {
  return (
    <Routes>
      <Route index element={<AutospyGate>{(c) => <AutospyOverview caps={c} />}</AutospyGate>} />
      <Route path="setup" element={<AutospyGate allow={(c) => c.canManageCompetitors}>{(c) => <AutospySetup caps={c} />}</AutospyGate>} />
      <Route path="competitors" element={<AutospyGate allow={(c) => c.canManageCompetitors || c.canViewReports}>{(c) => <CompetitorsList caps={c} />}</AutospyGate>} />
      <Route path="competitors/:dealerId" element={<AutospyGate allow={(c) => c.canManageCompetitors || c.canViewReports}>{(c) => <CompetitorProfile caps={c} />}</AutospyGate>} />
      <Route path="changes" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <ChangesList caps={c} />}</AutospyGate>} />
      <Route path="changes/:eventId" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <ChangeDetail caps={c} />}</AutospyGate>} />
      <Route path="reports" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <AutospyReports caps={c} />}</AutospyGate>} />
      <Route path="reports/:reportId" element={<AutospyGate allow={(c) => c.canViewReports}>{(c) => <AutospyReports caps={c} />}</AutospyGate>} />
      <Route path="settings" element={<AutospyGate allow={(c) => c.canManageRecipients}>{(c) => <AutospySettings caps={c} />}</AutospyGate>} />
      <Route path="territory" element={<AutospyGate allow={(c) => c.canManageTerritory}>{(c) => <AutospyTerritory caps={c} />}</AutospyGate>} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
