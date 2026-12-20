// Worklist for the operator-run refresh of settled factory stickers.
//
// The nightly sweep never re-renders a PUBLISHED or APPROVED sticker, so a
// renderer fix reaches the cars already on the lot only through a deliberate
// re-render. This picks those cars: settled records built by an older
// renderer, on a listing that is still in stock, oldest attempt first, in
// batches small enough for the owner to approve one at a time. It is a pure
// function so the selection can be proven without a database.

export interface RefreshRecordRow {
  id?: string;
  vehicle_id: string;
  tenant_id: string | null;
  vin: string | null;
  generation_status: string;
  renderer_version: string | null;
  current_document_id: string | null;
  updated_at: string | null;
}

export interface RefreshListingRow {
  id: string;
  status: string | null;
  archived_at: string | null;
}

export interface RefreshWorklist {
  batch: RefreshRecordRow[];
  total: number;
  byStatus: Record<string, number>;
  byRenderer: Record<string, number>;
}

export const SETTLED_REFRESH_STATUSES = ["PUBLISHED", "APPROVED"] as const;
export const PUBLISHED_REFRESH_DEFAULT_LIMIT = 10;
export const PUBLISHED_REFRESH_MAX_LIMIT = 50;

function parts(v: string): number[] {
  return v.split(".").map((p) => Number.parseInt(p, 10)).map((n) => (Number.isFinite(n) ? n : 0));
}

/** True when `version` is missing or older than `current`. */
export function rendererIsOlder(version: string | null | undefined, current: string): boolean {
  if (!version) return true;
  const a = parts(version), b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

export function clampRefreshLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return PUBLISHED_REFRESH_DEFAULT_LIMIT;
  return Math.min(Math.floor(n), PUBLISHED_REFRESH_MAX_LIMIT);
}

export function selectPublishedRefreshWorklist(
  records: RefreshRecordRow[],
  listings: RefreshListingRow[],
  opts: { currentRenderer: string; limit: number; includeReview?: boolean },
): RefreshWorklist {
  const inStock = new Map(listings.map((l) => [l.id, l]));
  const eligible = records.filter((r) => {
    if (!r.tenant_id || !r.vehicle_id) return false;
    const settled = (SETTLED_REFRESH_STATUSES as readonly string[]).includes(r.generation_status);
    // A review draft that holds a document is a manager's call; it is only
    // included when the operator asks for it.
    const reviewDraft = opts.includeReview === true
      && r.generation_status === "REVIEW_REQUIRED" && !!r.current_document_id;
    if (!settled && !reviewDraft) return false;
    if (!rendererIsOlder(r.renderer_version, opts.currentRenderer)) return false;
    const l = inStock.get(r.vehicle_id);
    return !!l && l.status !== "archived" && !l.archived_at;
  });
  const t = (r: RefreshRecordRow) => {
    const n = Date.parse(r.updated_at || "");
    return Number.isFinite(n) ? n : 0;
  };
  eligible.sort((a, b) => t(a) - t(b) || String(a.vin).localeCompare(String(b.vin)));
  const byStatus: Record<string, number> = {};
  const byRenderer: Record<string, number> = {};
  for (const r of eligible) {
    byStatus[r.generation_status] = (byStatus[r.generation_status] || 0) + 1;
    const k = r.renderer_version || "unknown";
    byRenderer[k] = (byRenderer[k] || 0) + 1;
  }
  return { batch: eligible.slice(0, Math.max(0, opts.limit)), total: eligible.length, byStatus, byRenderer };
}
