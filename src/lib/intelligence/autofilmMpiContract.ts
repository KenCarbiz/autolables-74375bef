// Inbound contract for AutoFilm service-inspection (MPI) video chapters that
// AutoLabels may show on a vehicle's public MarketPASS. AutoFilm owns the video,
// the inspection and the approval; AutoLabels only displays what AutoFilm
// released for public view on this VIN, and nothing else.

export const AUTOFILM_MPI_CONTRACT_VERSION = "autofilm-mpi-chapters-1.0.0";

export type MpiChapterKind = "inspection_finding" | "recommended_work" | "completed_repair";

export interface MpiChapter {
  id: string;
  title: string;
  /** Seconds from the start of the original recording, exactly as AutoFilm sent it. */
  startSeconds: number;
  kind: MpiChapterKind;
  /** When the repair was completed; required for a completed_repair chapter. */
  completedAt: string | null;
}

export interface AutofilmMpiPayload {
  contractVersion: string;
  vin: string;
  inspectionId: string;
  recordedAt: string;
  /** AutoFilm's own public watch page for the video; never a raw playback id. */
  watchUrl: string;
  publicApproval: { approved: boolean; approvedAt: string | null; approverRole: string | null };
  captions: { available: boolean; reviewed: boolean };
  chapters: MpiChapter[];
}

const KINDS: MpiChapterKind[] = ["inspection_finding", "recommended_work", "completed_repair"];

// Private or playback material that must never reach a public profile.
const PRIVATE_KEYS = [
  "playback_id", "playbackid", "mux_playback_id", "signed_token", "token", "customer", "customer_name",
  "customer_phone", "phone", "email", "ro_number", "repair_order", "advisor_notes", "price", "quote", "decline_reason",
];
const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
const PRIVATE = new Set(PRIVATE_KEYS.map(norm));

function privateKey(value: unknown, depth = 0): string | null {
  if (depth > 8 || value == null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const v of value) { const hit = privateKey(v, depth + 1); if (hit) return hit; }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (PRIVATE.has(norm(k))) return k;
    const hit = privateKey(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

const isIso = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));

export function validateAutofilmMpi(p: AutofilmMpiPayload, expectedVin: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (p.contractVersion !== AUTOFILM_MPI_CONTRACT_VERSION) problems.push(`contract_version_${p.contractVersion}`);
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(p.vin)) problems.push("vin_invalid");
  if (p.vin !== expectedVin) problems.push("vin_mismatch");
  if (!p.inspectionId) problems.push("inspection_id_missing");
  if (!isIso(p.recordedAt)) problems.push("recorded_at_invalid");
  let url: URL | null = null;
  try { url = new URL(p.watchUrl); } catch { /* reported below */ }
  if (!url || url.protocol !== "https:") problems.push("watch_url_not_https");
  if (!p.publicApproval?.approved || !isIso(p.publicApproval.approvedAt) || !p.publicApproval.approverRole) problems.push("not_publicly_approved");
  const hit = privateKey(p);
  if (hit) problems.push(`private_key_${hit}`);
  const seen = new Set<string>();
  for (const c of p.chapters || []) {
    if (!c.id || seen.has(c.id)) problems.push("chapter_id_invalid");
    seen.add(c.id);
    if (!c.title?.trim()) problems.push(`chapter_title_missing_${c.id}`);
    if (typeof c.startSeconds !== "number" || !Number.isFinite(c.startSeconds) || c.startSeconds < 0) problems.push(`chapter_start_invalid_${c.id}`);
    if (!KINDS.includes(c.kind)) problems.push(`chapter_kind_invalid_${c.id}`);
    if (c.kind === "completed_repair" && !isIso(c.completedAt)) problems.push(`completed_repair_without_completion_${c.id}`);
    if (c.kind !== "completed_repair" && c.completedAt) problems.push(`completion_on_unrepaired_chapter_${c.id}`);
  }
  return { ok: problems.length === 0, problems };
}

export const MPI_KIND_LABEL: Record<MpiChapterKind, string> = {
  inspection_finding: "Inspection finding",
  recommended_work: "Recommended work",
  completed_repair: "Completed repair",
};

export interface PublicMpiView {
  watchUrl: string;
  recordedAt: string;
  showCaptions: boolean;
  chapters: { id: string; title: string; startSeconds: number; kind: MpiChapterKind; label: string; completedAt: string | null }[];
}

/** What a public profile may show: nothing unless the payload validates for
 *  this VIN; chapters in video order with their original timestamps; captions
 *  only after review. */
export function publicMpiView(p: AutofilmMpiPayload | null | undefined, expectedVin: string): PublicMpiView | null {
  if (!p || !validateAutofilmMpi(p, expectedVin).ok) return null;
  return {
    watchUrl: p.watchUrl,
    recordedAt: p.recordedAt,
    showCaptions: p.captions.available && p.captions.reviewed,
    chapters: [...p.chapters]
      .sort((a, b) => a.startSeconds - b.startSeconds)
      .map((c) => ({ id: c.id, title: c.title, startSeconds: c.startSeconds, kind: c.kind, label: MPI_KIND_LABEL[c.kind], completedAt: c.completedAt })),
  };
}
