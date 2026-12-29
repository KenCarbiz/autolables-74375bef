import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useDealerSettings } from "@/contexts/DealerSettingsContext";
import { useAuth } from "@/contexts/AuthContext";
import { useEntitlements } from "@/hooks/useEntitlements";
import { hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";
import { useLotAddendums } from "@/hooks/useLotAddendums";
import { ShowroomHeaderScreen, type DeskInteraction } from "@/components/lifecycle/InventoryScreens";
import { Card, PageTitle } from "@/components/lifecycle/primitives";
import { changeRooftop, clearSelection, emptySelection, selectMany, toggleSelected, type Selection } from "@/lib/lifecycle/lotAddendums";
import {
  deskCounts,
  deskRow,
  filterDesk,
  selectionSummary,
  showroomMetrics,
  type DeskCondition,
  type DeskStatusFilter,
} from "@/lib/lifecycle/readModels/inventoryDesk";
import { journeyPath, LIFECYCLE_PILOT_FLAG } from "./VehicleJourney";

const PAGE = 25;
const FONT = { fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif' };
const KEY = "lifecycle.desk.selection";

function loadSelection(): Selection | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Selection) : null;
    return v && typeof v.rooftopId === "string" && Array.isArray(v.ids) ? { ...v, clearedByRooftopChange: false } : null;
  } catch {
    return null;
  }
}

/**
 * Showroom header over the same read model as the Lot Addendums desk: the same
 * rows, the same selection rules and the same batch plan, so the counts here and
 * the desk's ready count cannot disagree. Printing stays on the Lot Addendums desk.
 */
export default function ShowroomDesk() {
  const { settings } = useDealerSettings();
  const enabled = (settings as unknown as Record<string, unknown>)[LIFECYCLE_PILOT_FLAG] === true;
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const { member } = useEntitlements();
  const canView = hasDealerCapability(member?.role, "can_view_print_queue", isAdmin);
  const { rows, rooftopId, rooftopName, loading, error } = useLotAddendums();
  const [query, setQuery] = useState("");
  const [condition, setCondition] = useState<DeskCondition>("all");
  const [status, setStatus] = useState<DeskStatusFilter>("all");
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<Selection>(() => loadSelection() ?? emptySelection(""));

  useEffect(() => {
    if (!rooftopId) return;
    setSelection((s) => {
      const next = s.rooftopId ? changeRooftop(s, rooftopId) : { ...s, rooftopId };
      if (next.clearedByRooftopChange) toast.info("Selection cleared because the rooftop changed.");
      return next;
    });
  }, [rooftopId]);
  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(selection)); } catch { /* storage unavailable */ }
  }, [selection]);
  useEffect(() => setPage(0), [query, condition, status]);

  const all = useMemo(() => rows ?? [], [rows]);
  const filtered = useMemo(() => filterDesk(all, query, condition, status), [all, query, condition, status]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pageRows = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const counts = deskCounts(all, selection);

  if (!enabled || !canView) {
    return (
      <div className="min-h-full bg-[#f6f6f3] px-7 py-6" style={FONT}>
        <PageTitle title="Inventory" subtitle="Showroom" glyph="car" />
        <Card className="p-5 text-[15px]" role="status">
          {!enabled ? "The showroom desk is not turned on for this dealership." : "Your role cannot view the print queue, so this desk is not shown."}
        </Card>
      </div>
    );
  }

  const byId = new Map(all.map((r) => [r.candidate.id, r]));
  const placeholder: DeskInteraction["placeholder"] = error
    ? { tone: "alert", title: error.title, detail: error.detail }
    : loading && !rows
      ? { tone: "info", title: "Loading active inventory" }
      : pageRows.length === 0
        ? { tone: "info", title: all.length ? "No active vehicles match this search." : "This rooftop has no active vehicles." }
        : null;

  const live: DeskInteraction = {
    query,
    onQuery: setQuery,
    condition: { value: condition, onChange: (v) => setCondition(v as DeskCondition), options: [{ value: "all", label: "All conditions" }, { value: "new", label: "New" }, { value: "used", label: "Used and CPO" }] },
    status: {
      value: status,
      onChange: (v) => setStatus(v as DeskStatusFilter),
      options: [
        { value: "all", label: "All statuses" },
        { value: "ready", label: "Ready to print" },
        { value: "replacement_due", label: "Replacement due" },
        { value: "printed", label: "Printed" },
        { value: "attention", label: "Needs attention" },
      ],
    },
    isSelected: (id) => selection.ids.includes(id),
    onToggle: (id) => setSelection(toggleSelected(selection, id)),
    pageAllSelected: pageRows.length > 0 && pageRows.every((r) => selection.ids.includes(r.candidate.id)),
    onTogglePage: (next) =>
      setSelection(next ? selectMany(selection, pageRows.map((r) => r.candidate.id)) : { ...selection, ids: selection.ids.filter((id) => !pageRows.some((r) => r.candidate.id === id)) }),
    onRowAction: (id) => {
      const r = byId.get(id);
      const s = r?.candidate.status;
      navigate(journeyPath(id, s === "waiting_proof" ? "verify_install" : s === "ready" || s === "replacement_due" || s === "needs_document" ? "print_replace" : s === "price_review" ? "retail_clearance" : undefined));
    },
    onClear: () => setSelection(clearSelection(selection)),
    onReview: () => navigate("/lot-addendums"),
    placeholder,
  };

  return (
    <div className="min-h-full bg-[#f6f6f3] text-[15px] leading-[1.42] text-[#1b2b3b]" style={FONT}>
      <ShowroomHeaderScreen
        live={live}
        view={{
          title: "Inventory",
          subtitle: `${rooftopName || "Rooftop"} \u00B7 Lot addendums`,
          filters: { searchPlaceholder: "Search stock, VIN, or vehicle", conditionLabel: "All conditions", statusLabel: "All statuses" },
          selection: selectionSummary(counts),
          rows: pageRows.map((r) => deskRow(r)),
          metrics: showroomMetrics(counts),
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 px-[28px] pb-6 text-[12px] text-[#596a80]">
        <span>
          Showing {pageRows.length} of {filtered.length} matching
          {filtered.length > pageRows.length && (
            <button type="button" className="ml-3 font-bold text-[#1d46ae]" onClick={() => setSelection(selectMany(selection, filtered.map((r) => r.candidate.id)))}>
              Select all {filtered.length} matching
            </button>
          )}
        </span>
        {pages > 1 && (
          <span className="flex items-center gap-3">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="font-bold text-[#1d46ae] disabled:text-[#9aa6b6]">Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="font-bold text-[#1d46ae] disabled:text-[#9aa6b6]">Next</button>
          </span>
        )}
      </div>
    </div>
  );
}
