import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useDealerSettings } from "@/contexts/DealerSettingsContext";
import { useAuth } from "@/contexts/AuthContext";
import { useEntitlements } from "@/hooks/useEntitlements";
import { hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";
import { useLotAddendums, useLotBatchPrint, type BatchPrintResult } from "@/hooks/useLotAddendums";
import {
  ADDENDUM_STATUS_LABEL,
  changeRooftop,
  clearSelection,
  emptySelection,
  planBatch,
  rankSearch,
  selectMany,
  toggleSelected,
  type AddendumStatus,
  type Selection,
} from "@/lib/lifecycle/lotAddendums";
import type { LotRow } from "@/lib/lifecycle/lotAddendumRows";
import { ActionButton, Card, PageTitle, RowAction, SearchField, SelectCheck, StatusPill } from "@/components/lifecycle/primitives";
import type { GlyphName, StatusView } from "@/components/lifecycle/types";
import { cn } from "@/lib/utils";

export const LOT_ADDENDUMS_FLAG = "lot_addendums_pilot";
const PAGE = 25;
const FONT = { fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif' };

const STATUS_VIEW: Record<AddendumStatus, StatusView> = {
  ready: { tone: "ready", label: ADDENDUM_STATUS_LABEL.ready, glyph: "check" },
  waiting_proof: { tone: "hold", label: ADDENDUM_STATUS_LABEL.waiting_proof, glyph: "cameraCheck" },
  price_review: { tone: "hold", label: ADDENDUM_STATUS_LABEL.price_review, glyph: "dollar" },
  replacement_due: { tone: "info", label: ADDENDUM_STATUS_LABEL.replacement_due, glyph: "labelSign" },
  printed: { tone: "info", label: ADDENDUM_STATUS_LABEL.printed, glyph: "printer" },
  needs_document: { tone: "hold", label: ADDENDUM_STATUS_LABEL.needs_document, glyph: "warning" },
  unknown: { tone: "hold", label: ADDENDUM_STATUS_LABEL.unknown, glyph: "warning" },
};

const nextAction = (r: LotRow): { label: string; glyph: GlyphName; to: string | "review" } => {
  const id = r.candidate.id;
  switch (r.candidate.status) {
    case "ready": return { label: "Preview", glyph: "tag", to: "review" };
    case "replacement_due":
      return r.candidate.needsRegeneration
        ? { label: "Regenerate", glyph: "labelSign", to: `/print-center/${id}` }
        : { label: "Preview", glyph: "tag", to: "review" };
    case "waiting_proof": return { label: "View proof", glyph: "cameraCheck", to: `/vehicle-file/${id}` };
    case "price_review": return { label: "Review price", glyph: "dollar", to: `/vehicle-file/${id}` };
    case "printed": return { label: "Print another copy", glyph: "printer", to: `/print-center/${id}` };
    default: return { label: "Open Print Center", glyph: "printer", to: `/print-center/${id}` };
  }
};

type Condition = "all" | "new" | "used";
type StatusFilter = "all" | "ready" | "never_printed" | "attention" | "replacement_due";

export default function LotAddendums() {
  const { settings } = useDealerSettings();
  const enabled = (settings as unknown as Record<string, unknown>)[LOT_ADDENDUMS_FLAG] === true;
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const { member } = useEntitlements();
  const canPrint = hasDealerCapability(member?.role, "can_print", isAdmin);
  const { rows, rooftopId, rooftopName, loading, error, reload } = useLotAddendums();
  const printer = useLotBatchPrint();
  const [query, setQuery] = useState("");
  const [condition, setCondition] = useState<Condition>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<Selection>(() => emptySelection(""));
  const [reviewIds, setReviewIds] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState<null | { onSheet: string[]; checked: string[]; finish(ids: string[]): Promise<BatchPrintResult> }>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!rooftopId) return;
    setSelection((s) => {
      const next = s.rooftopId ? changeRooftop(s, rooftopId) : emptySelection(rooftopId);
      if (next.clearedByRooftopChange) toast.info("Selection cleared because the rooftop changed.");
      return next;
    });
  }, [rooftopId]);

  const byId = useMemo(() => new Map((rows || []).map((r) => [r.candidate.id, r])), [rows]);

  const [params, setParams] = useSearchParams();
  const handoff = params.get("review");
  useEffect(() => {
    if (!handoff || !rows || !rooftopId) return;
    const asked = [...new Set(handoff.split(",").map((s) => s.trim()).filter(Boolean))];
    const inScope = asked.filter((id) => byId.has(id));
    const dropped = asked.length - inScope.length;
    if (dropped) toast.warning(`${dropped} selected vehicle${dropped === 1 ? " is" : "s are"} not in this rooftop's active inventory and ${dropped === 1 ? "was" : "were"} left out.`);
    if (inScope.length) {
      setSelection((s) => selectMany(s.rooftopId === rooftopId ? s : emptySelection(rooftopId), inScope));
      setReviewIds(inScope);
    }
    setParams((p) => { const n = new URLSearchParams(p); n.delete("review"); return n; }, { replace: true });
  }, [handoff, rows, rooftopId, byId, setParams]);
  const filtered = useMemo(() => {
    const base = (rows || []).filter((r) => {
      const used = /used|certified/i.test(r.detail);
      if (condition === "new" && used) return false;
      if (condition === "used" && !used) return false;
      const s = r.candidate.status;
      if (statusFilter === "ready") return s === "ready" || (s === "replacement_due" && !r.candidate.needsRegeneration);
      if (statusFilter === "never_printed") return s === "ready";
      if (statusFilter === "replacement_due") return s === "replacement_due";
      if (statusFilter === "attention") return ["waiting_proof", "price_review", "needs_document", "unknown"].includes(s);
      return true;
    });
    return rankSearch(base.map((r) => ({ ...r, id: r.candidate.id })), query);
  }, [rows, condition, statusFilter, query]);
  useEffect(() => setPage(0), [query, condition, statusFilter]);
  const pageRows = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));

  const selectedRows = selection.ids.map((id) => byId.get(id)).filter((r): r is LotRow => !!r);
  const readyCount = planBatch(selection, selectedRows.map((r) => r.candidate)).release.length;

  const review = reviewIds ? planBatch({ ...selection, ids: reviewIds }, (rows || []).map((r) => r.candidate)) : null;

  const runPrint = async () => {
    if (!review || review.release.length === 0 || !canPrint) return;
    setPrinting(true);
    const release = review.release.map((c) => {
      const r = byId.get(c.id) as LotRow;
      return { ...c, title: r.title, stock: r.stock, vin: r.vin };
    });
    const res = await printer.openSheet(release);
    setPrinting(false);
    if (!res.ok) { toast.error(res.error); return; }
    if (res.stale.length) toast.warning(`${res.stale.length} addendum changed during preview and was left out. Review it again.`);
    if (res.outcome !== "printed") {
      printer.abandon();
      toast.info("The print was not confirmed, so nothing was recorded as printed.");
      return;
    }
    setConfirming({
      onSheet: res.onSheet,
      checked: res.onSheet,
      finish: (ids) => printer.recordConfirmed(ids, res.onSheet, res.fresh, res.jobKey, rooftopId ?? ""),
    });
  };

  const finishConfirm = async () => {
    if (!confirming) return;
    const result = await confirming.finish(confirming.checked);
    setConfirming(null);
    if (result.ok) toast.success(result.message); else toast.error(result.message);
    setReviewIds(result.remaining.length ? reviewIds : null);
    await reload();
  };

  if (!enabled) {
    return (
      <div className="min-h-full bg-[#f6f6f3] px-7 py-6" style={FONT}>
        <PageTitle title="Lot addendums" subtitle="Pilot workspace" glyph="tag" />
        <Card className="p-5 text-[15px] text-[#1b2b3b]">
          Lot addendums is not turned on for this dealership. Print Queue and Print Center keep working as they do today.
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-[#f6f6f3] px-4 pb-6 pt-6 lg:px-7" style={FONT}>
      <PageTitle title="Inventory" subtitle={`${rooftopName || "Rooftop"} · Lot addendums`} glyph="car" />

      {review && (
        <Card aria-label="Batch review" className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e9e3] px-4 py-3">
            <div>
              <strong className="text-[17px]">Review {reviewIds?.length} addendum{reviewIds?.length === 1 ? "" : "s"}</strong>
              <small className="block text-[12px] text-[#596a80]">{review.release.length} ready to print · {review.held.length} held · uses the approved addendum and stock defaults</small>
            </div>
            <div className="flex gap-2">
              <ActionButton onClick={() => setReviewIds(null)}>Back to inventory</ActionButton>
              <ActionButton variant="primary" glyph="printer" disabled={printing || review.release.length === 0 || !canPrint} title={canPrint ? undefined : "Your role cannot print addendums."} onClick={runPrint}>
                {printing ? "Opening print sheet" : `Print ${review.release.length} addendum${review.release.length === 1 ? "" : "s"}`}
              </ActionButton>
            </div>
          </div>
          {review.held.length > 0 && (
            <ul className="border-b border-[#e4e9e3] bg-[#fff4d8] px-4 py-3 text-[14px]" aria-label="Held vehicles">
              {review.held.map((h) => {
                const r = byId.get(h.id);
                return (
                  <li key={h.id} className="flex flex-wrap justify-between gap-2 py-1">
                    <span><strong>{r?.stock}</strong> {r?.title}: {ADDENDUM_STATUS_LABEL[h.status]}</span>
                    <span className="text-[#946000]">{h.fix} · {h.owner}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {review.missing.length > 0 && (
            <p className="border-b border-[#e4e9e3] px-4 py-2 text-[13px] text-[#946000]">
              {review.missing.length} selected vehicle{review.missing.length === 1 ? " is" : "s are"} no longer in this rooftop's active inventory and will not print.
            </p>
          )}
          <ul className="px-4 py-2 text-[14px]" aria-label="Ready to print">
            {review.release.map((c) => {
              const r = byId.get(c.id);
              return <li key={c.id} className="py-1"><strong>{r?.stock}</strong> {r?.title} · version {c.documentVersion}</li>;
            })}
          </ul>
          <p className="border-t border-[#e4e9e3] px-4 py-2 text-[12px] text-[#596a80]">
            Load addendum stock in the printer before you print. Nothing is recorded as printed until you confirm which labels came out.
          </p>
        </Card>
      )}

      {confirming && (
        <Card aria-label="Confirm printed labels" className="mb-4 p-4">
          <strong className="block text-[16px]">Which labels came out of the printer?</strong>
          <small className="mb-2 block text-[12px] text-[#596a80]">Untick any label that jammed or did not print. Those stay ready to retry.</small>
          <ul>
            {confirming.onSheet.map((docId) => {
              const c = (rows || []).find((r) => r.candidate.documentId === docId);
              const on = confirming.checked.includes(docId);
              return (
                <li key={docId} className="flex items-center gap-3 py-1 text-[14px]">
                  <SelectCheck
                    width={12}
                    height={12}
                    checked={on}
                    label={`${c?.stock ?? docId} printed`}
                    onChange={(next) => setConfirming({ ...confirming, checked: next ? [...confirming.checked, docId] : confirming.checked.filter((x) => x !== docId) })}
                  />
                  <span><strong>{c?.stock}</strong> {c?.title}</span>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex gap-2">
            <ActionButton variant="primary" onClick={finishConfirm}>Record {confirming.checked.length} as printed</ActionButton>
            <ActionButton onClick={() => { printer.abandon(); setConfirming(null); toast.info("Nothing was recorded as printed."); }}>None printed</ActionButton>
          </div>
        </Card>
      )}

      <Card aria-label="Inventory desk">
        <div className="flex flex-wrap gap-[9px] border-b border-[#e4e9e3] px-[13px] py-[12px]">
          <SearchField placeholder="Search stock, VIN, or vehicle" value={query} onChange={setQuery} />
          <label className="sr-only" htmlFor="lot-condition">Condition</label>
          <select id="lot-condition" value={condition} onChange={(e) => setCondition(e.target.value as Condition)}
            className="rounded-[8px] border border-[#d3dad4] bg-white px-[13px] py-[8px] text-[15px] font-bold max-lg:min-h-11">
            <option value="all">All conditions</option>
            <option value="new">New</option>
            <option value="used">Used and CPO</option>
          </select>
          <label className="sr-only" htmlFor="lot-status">Status</label>
          <select id="lot-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="rounded-[8px] border border-[#d3dad4] bg-white px-[13px] py-[8px] text-[15px] font-bold max-lg:min-h-11">
            <option value="all">All statuses</option>
            <option value="ready">Ready to print</option>
            <option value="never_printed">Never printed</option>
            <option value="replacement_due">Needs new addendum</option>
            <option value="attention">Needs attention</option>
          </select>
        </div>

        {selection.ids.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d6dfeb] bg-[#eaf0ff] px-[13px] py-[10px]">
            <div>
              <strong>{selection.ids.length} selected</strong>
              <small className="mt-[1px] block text-[12px] text-[#596a80]">{readyCount} ready · {selection.ids.length - readyCount} need attention</small>
            </div>
            <div className="flex gap-[8px]">
              <ActionButton onClick={() => setSelection(clearSelection(selection))}>Clear selection</ActionButton>
              <ActionButton variant="primary" glyph="tag" onClick={() => setReviewIds(selection.ids)}>Review {selection.ids.length} addendum{selection.ids.length === 1 ? "" : "s"}</ActionButton>
            </div>
          </div>
        )}

        {error ? (
          <div role="alert" className="px-4 py-6 text-[15px]">
            <strong className="block">{error.title}</strong>
            <span className="text-[#596a80]">{error.detail}</span>
          </div>
        ) : loading && !rows ? (
          <p className="px-4 py-6 text-[15px] text-[#596a80]" aria-live="polite">Loading active inventory</p>
        ) : (
          <div className="overflow-x-auto">
            <table aria-label="Active inventory" className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f6f6f3] text-[11px] font-bold uppercase tracking-[0.5px] text-[#596a80]">
                  <th scope="col" className="w-[48px] px-[12px] py-[10px] pl-[15px]">
                    <SelectCheck width={13} height={12} label="Select this page"
                      checked={pageRows.length > 0 && pageRows.every((r) => selection.ids.includes(r.candidate.id))}
                      onChange={(next) => setSelection(next ? selectMany(selection, pageRows.map((r) => r.candidate.id)) : { ...selection, ids: selection.ids.filter((id) => !pageRows.some((r) => r.candidate.id === id)) })} />
                  </th>
                  <th scope="col" className="px-[12px] py-[10px]">Vehicle</th>
                  <th scope="col" className="px-[12px] py-[10px]">Stock / VIN</th>
                  <th scope="col" className="px-[12px] py-[10px]">Addendum status</th>
                  <th scope="col" className="px-[12px] py-[10px]">Next action</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => {
                  const on = selection.ids.includes(r.candidate.id);
                  const act = nextAction(r);
                  return (
                    <tr key={r.candidate.id} className={cn(on && "bg-[#f3f6ff]")}>
                      <td className="border-b border-[#e4e9e3] px-[12px] py-[10px] pl-[15px]">
                        <SelectCheck width={12} height={12} checked={on} label={`Select ${r.stock} ${r.title}`} onChange={() => setSelection(toggleSelected(selection, r.candidate.id))} />
                      </td>
                      <td className="border-b border-[#e4e9e3] px-[12px] py-[10px]">
                        <strong className="font-[650]">{r.title}</strong>
                        <small className="mt-[1px] block text-[12px] text-[#596a80]">{r.detail}</small>
                      </td>
                      <td className="border-b border-[#e4e9e3] px-[12px] py-[10px]">
                        <strong className="font-[650]">{r.stock}</strong>
                        <small className="mt-[1px] block text-[12px] text-[#596a80]" title={r.vin}>{r.vinTail}</small>
                      </td>
                      <td className="border-b border-[#e4e9e3] px-[12px] py-[10px]"><StatusPill status={STATUS_VIEW[r.candidate.status]} /></td>
                      <td className="border-b border-[#e4e9e3] px-[12px] py-[10px]">
                        <RowAction glyph={act.glyph} onClick={() => (act.to === "review" ? setReviewIds([r.candidate.id]) : navigate(act.to))}>{act.label}</RowAction>
                      </td>
                    </tr>
                  );
                })}
                {pageRows.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-6 text-[15px] text-[#596a80]">No active vehicles match this search.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-[14px] py-[11px] text-[12px] text-[#596a80]">
          <span>
            Showing {pageRows.length} of {filtered.length} matching
            {filtered.length > pageRows.length && (
              <button type="button" className="ml-3 font-bold text-[#1d46ae]" onClick={() => setSelection(selectMany(selection, filtered.map((r) => r.candidate.id)))}>
                Select all {filtered.length} matching
              </button>
            )}
          </span>
          <span className="flex items-center gap-3">
            {pages > 1 && (
              <>
                <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="font-bold text-[#1d46ae] disabled:text-[#9aa6b6]">Previous</button>
                <span>Page {page + 1} of {pages}</span>
                <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="font-bold text-[#1d46ae] disabled:text-[#9aa6b6]">Next</button>
              </>
            )}
            <span>{rooftopName}</span>
          </span>
        </div>
      </Card>
    </div>
  );
}
