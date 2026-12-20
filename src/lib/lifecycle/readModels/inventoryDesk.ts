import type { InventoryRow, MetricView, StatusView, GlyphName } from "@/components/lifecycle/types";
import { ADDENDUM_STATUS_LABEL, planBatch, rankSearch, type AddendumStatus, type Selection } from "../lotAddendums";
import type { LotRow } from "../lotAddendumRows";

export type DeskCondition = "all" | "new" | "used";
export type DeskStatusFilter = "all" | "ready" | "attention" | "replacement_due" | "printed";

export const STATUS_VIEW: Record<AddendumStatus, StatusView> = {
  ready: { tone: "ready", label: ADDENDUM_STATUS_LABEL.ready, glyph: "check" },
  waiting_proof: { tone: "hold", label: ADDENDUM_STATUS_LABEL.waiting_proof, glyph: "cameraCheck" },
  price_review: { tone: "hold", label: ADDENDUM_STATUS_LABEL.price_review, glyph: "dollar" },
  replacement_due: { tone: "info", label: ADDENDUM_STATUS_LABEL.replacement_due, glyph: "labelSign" },
  printed: { tone: "info", label: ADDENDUM_STATUS_LABEL.printed, glyph: "printer" },
  needs_document: { tone: "hold", label: ADDENDUM_STATUS_LABEL.needs_document, glyph: "warning" },
  unknown: { tone: "hold", label: ADDENDUM_STATUS_LABEL.unknown, glyph: "warning" },
};

const ACTION: Record<AddendumStatus, { label: string; glyph: GlyphName }> = {
  ready: { label: "Preview", glyph: "tag" },
  replacement_due: { label: "Open label task", glyph: "labelSign" },
  waiting_proof: { label: "View proof", glyph: "cameraCheck" },
  price_review: { label: "Review price", glyph: "dollar" },
  printed: { label: "Open journey", glyph: "car" },
  needs_document: { label: "Open Print Center", glyph: "printer" },
  unknown: { label: "Open journey", glyph: "car" },
};

const isUsed = (r: LotRow) => /used|certified/i.test(r.detail);

export function filterDesk(rows: LotRow[], query: string, condition: DeskCondition, status: DeskStatusFilter): LotRow[] {
  const base = rows.filter((r) => {
    if (condition === "new" && isUsed(r)) return false;
    if (condition === "used" && !isUsed(r)) return false;
    const s = r.candidate.status;
    if (status === "ready") return s === "ready";
    if (status === "replacement_due") return s === "replacement_due";
    if (status === "printed") return s === "printed";
    if (status === "attention") return s === "waiting_proof" || s === "price_review" || s === "needs_document" || s === "unknown";
    return true;
  });
  return rankSearch(base.map((r) => ({ ...r, id: r.candidate.id })), query);
}

export function deskRow(r: LotRow, currentId?: string | null): InventoryRow {
  return {
    id: r.candidate.id,
    vehicle: r.title,
    detail: r.detail,
    stock: r.stock,
    vinTail: r.vinTail,
    status: STATUS_VIEW[r.candidate.status],
    action: ACTION[r.candidate.status],
    current: currentId ? r.candidate.id === currentId : undefined,
  };
}

export interface DeskCounts {
  selected: number;
  ready: number;
  waitingProof: number;
  priceReview: number;
  /** Selected but neither printable nor one of the named holds: unknown, no document, printed, regeneration. */
  otherHeld: number;
  missing: number;
}

/**
 * One count for every desk. Ready is exactly the subset the batch would print,
 * so a held or unknown vehicle can never inflate it, and two views of the same
 * rows and selection always agree.
 */
export function deskCounts(rows: LotRow[], selection: Selection): DeskCounts {
  const plan = planBatch(selection, rows.map((r) => r.candidate));
  const waitingProof = plan.held.filter((h) => h.status === "waiting_proof").length;
  const priceReview = plan.held.filter((h) => h.status === "price_review").length;
  return {
    selected: selection.ids.length,
    ready: plan.release.length,
    waitingProof,
    priceReview,
    otherHeld: plan.held.length - waitingProof - priceReview,
    missing: plan.missing.length,
  };
}

export function showroomMetrics(c: DeskCounts): MetricView[] {
  return [
    { glyph: "printer", label: "Ready to print", caption: "In this selection", value: String(c.ready) },
    { glyph: "cameraCheck", label: "Waiting on proof", caption: "Installation evidence", value: String(c.waitingProof) },
    { glyph: "dollar", label: "Price review", caption: "Advertised price", value: String(c.priceReview) },
  ];
}

export function selectionSummary(c: DeskCounts) {
  const held = c.selected - c.ready;
  return {
    selectedLabel: `${c.selected} selected`,
    breakdown: `${c.ready} ready \u00B7 ${held} need attention`,
    clearLabel: "Clear selection",
    reviewLabel: `Review ${c.selected} addendum${c.selected === 1 ? "" : "s"}`,
  };
}
