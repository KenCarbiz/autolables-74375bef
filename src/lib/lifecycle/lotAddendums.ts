export type AddendumStatus = "ready" | "waiting_proof" | "price_review" | "replacement_due" | "printed" | "needs_document" | "unknown";

export const ADDENDUM_STATUS_LABEL: Record<AddendumStatus, string> = {
  ready: "Ready to print",
  waiting_proof: "Waiting on install proof",
  price_review: "Needs price review",
  replacement_due: "Replacement due",
  printed: "Printed",
  needs_document: "Addendum not ready",
  unknown: "Status unavailable",
};

export interface AddendumFacts {
  vehicleInstanceId: string;
  /** Installed products the label will carry that have no verified current-episode proof. */
  unverifiedInstalls: number;
  pricePendingApproval: boolean;
  openReplacement: boolean;
  /** null when the print ledger could not be read. */
  hasConfirmedCurrentPrint: boolean | null;
  documentVersion: number | null;
}

/** One plain status per row. Unreadable facts stay unknown rather than defaulting to ready. */
export function addendumStatus(f: AddendumFacts): AddendumStatus {
  if (f.hasConfirmedCurrentPrint === null || f.documentVersion === null) return "unknown";
  if (f.pricePendingApproval) return "price_review";
  if (f.unverifiedInstalls > 0) return "waiting_proof";
  if (f.openReplacement) return "replacement_due";
  return f.hasConfirmedCurrentPrint ? "printed" : "ready";
}

export const RELEASABLE: AddendumStatus[] = ["ready", "replacement_due"];

export const HOLD_OWNER: Partial<Record<AddendumStatus, { owner: string; fix: string }>> = {
  waiting_proof: { owner: "Installer", fix: "Verify the installation proof" },
  price_review: { owner: "Sales manager", fix: "Approve the product price" },
  needs_document: { owner: "Inventory", fix: "Create or approve the addendum in Print Center" },
  unknown: { owner: "Inventory", fix: "Reload the vehicle's label status" },
};

/** Selection survives search, filters and paging. Changing rooftop clears it and says so. */
export interface Selection {
  rooftopId: string;
  ids: string[];
  clearedByRooftopChange: boolean;
}

export const emptySelection = (rooftopId: string): Selection => ({ rooftopId, ids: [], clearedByRooftopChange: false });

export function toggleSelected(s: Selection, id: string): Selection {
  const ids = s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id];
  return { ...s, ids, clearedByRooftopChange: false };
}

export function selectMany(s: Selection, ids: string[]): Selection {
  const merged = [...s.ids];
  for (const id of ids) if (!merged.includes(id)) merged.push(id);
  return { ...s, ids: merged, clearedByRooftopChange: false };
}

export function clearSelection(s: Selection): Selection {
  return { ...s, ids: [], clearedByRooftopChange: false };
}

export function changeRooftop(s: Selection, rooftopId: string): Selection {
  if (rooftopId === s.rooftopId) return s;
  return { rooftopId, ids: [], clearedByRooftopChange: s.ids.length > 0 };
}

export interface BatchCandidate {
  id: string;
  rooftopId: string;
  vehicleInstanceId: string;
  status: AddendumStatus;
  documentId: string | null;
  documentVersion: number | null;
  /** The current version is already printed, so the replacement needs a regenerated version first. */
  needsRegeneration?: boolean;
}

export interface BatchPlan {
  release: BatchCandidate[];
  held: (BatchCandidate & { owner: string; fix: string })[];
  /** Selected ids that are no longer in this rooftop's active inventory. */
  missing: string[];
}

/** The eligible subset is named explicitly; held vehicles stay selected with their fix and owner. */
export function planBatch(selection: Selection, candidates: BatchCandidate[]): BatchPlan {
  const byId = new Map(candidates.filter((c) => c.rooftopId === selection.rooftopId).map((c) => [c.id, c]));
  const plan: BatchPlan = { release: [], held: [], missing: [] };
  for (const id of selection.ids) {
    const c = byId.get(id);
    if (!c) { plan.missing.push(id); continue; }
    if (c.needsRegeneration) {
      plan.held.push({ ...c, owner: "Lot / addendum", fix: "Regenerate the addendum, then print the new version" });
    } else if (RELEASABLE.includes(c.status) && c.documentId && c.documentVersion !== null) {
      plan.release.push(c);
    } else {
      const why = HOLD_OWNER[c.status] ?? { owner: "Inventory", fix: c.status === "printed" ? "Already printed; use Print another copy" : "No approved addendum document" };
      plan.held.push({ ...c, ...why });
    }
  }
  return plan;
}

export interface BatchItem {
  vehicleInstanceId: string;
  documentId: string;
  version: number;
}

/** One logical job per request: the same rooftop and versions always produce the same key. */
export function batchJobKey(rooftopId: string, items: BatchItem[]): string {
  const parts = [...items]
    .sort((a, b) => a.documentId.localeCompare(b.documentId))
    .map((i) => `${i.vehicleInstanceId}:${i.documentId}:v${i.version}`);
  return `${rooftopId}|${parts.join(",")}`;
}

export interface PrintConfirmation {
  documentId: string;
  version: number;
  vehicleInstanceId: string;
  operator: string;
  rooftopId: string;
  confirmedAt: string;
}

export interface BatchJobState {
  key: string;
  rooftopId: string;
  items: BatchItem[];
  confirmations: PrintConfirmation[];
}

export interface StaleRow {
  documentId: string;
  releasedVersion: number;
  currentVersion: number | null;
}

/** Re-checked at release: a row whose document moved on during preview is flagged, not printed. */
export function staleRows(items: BatchItem[], currentVersions: Record<string, number | null>): StaleRow[] {
  return items
    .filter((i) => currentVersions[i.documentId] !== i.version)
    .map((i) => ({ documentId: i.documentId, releasedVersion: i.version, currentVersion: currentVersions[i.documentId] ?? null }));
}

/**
 * Records only the pages the operator confirmed came out of the printer.
 * Opening the print dialog confirms nothing. A replayed confirmation is a no-op.
 */
export function confirmBatchPages(
  job: BatchJobState,
  printedDocumentIds: string[],
  operator: string,
  confirmedAt: string,
): BatchJobState {
  const confirmations = [...job.confirmations];
  for (const docId of printedDocumentIds) {
    const item = job.items.find((i) => i.documentId === docId);
    if (!item) continue;
    if (confirmations.some((c) => c.documentId === docId && c.version === item.version)) continue;
    confirmations.push({ documentId: docId, version: item.version, vehicleInstanceId: item.vehicleInstanceId, operator, rooftopId: job.rooftopId, confirmedAt });
  }
  return { ...job, confirmations };
}

export function remainingItems(job: BatchJobState): BatchItem[] {
  return job.items.filter((i) => !job.confirmations.some((c) => c.documentId === i.documentId && c.version === i.version));
}

export interface SearchableVehicle {
  id: string;
  stock: string | null;
  vin: string;
  title: string;
}

/** Exact stock or VIN matches first, then last-six VIN and partial matches. */
export function rankSearch<T extends SearchableVehicle>(rows: T[], query: string): T[] {
  const q = query.trim().toUpperCase();
  if (!q) return rows;
  const score = (r: T) => {
    const stock = (r.stock ?? "").toUpperCase();
    const vin = r.vin.toUpperCase();
    if (stock === q || vin === q) return 0;
    if (vin.endsWith(q)) return 1;
    if (stock.includes(q) || vin.includes(q)) return 2;
    if (r.title.toUpperCase().includes(q)) return 3;
    return 9;
  };
  return rows.map((r) => [score(r), r] as const).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0]).map(([, r]) => r);
}
