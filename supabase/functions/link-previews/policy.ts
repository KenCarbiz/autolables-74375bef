// Homepage link previews: which artwork a fresh crawl of https://autolabels.io/
// sees, and when it changes. Pure decisions only. The link-previews function
// stores and serves them, the Platform Console paints them, and both answer
// "what is live now and what is next" from resolveLinkPreview, so the console
// and the public image cannot disagree.
//
// Rotation needs no cron and no browser timer: a saved anchor plus elapsed whole
// intervals decides the card, so every reader at the same instant gets the same
// answer and a missed tick cannot skip one.

export const HOMEPAGE_URL = "https://autolabels.io/";
export const HOMEPAGE_ORIGIN = "https://autolabels.io";
export const HOMEPAGE_TITLE = "AutoLabels";
export const HOMEPAGE_DOMAIN = "autolabels.io";
export const HOMEPAGE_DESCRIPTION =
  "Window stickers, dealer addenda, Buyers Guides, and MarketPASS vehicle information for your dealership.";
// The one address the homepage's og:image names. autolabels.io is static
// hosting, so its HTML cannot change per request; this function URL answers
// with the bytes of whichever artwork is live.
export const HOMEPAGE_IMAGE_URL = "https://onnbmmdbrsgytfozfozn.supabase.co/functions/v1/link-previews/og/home.jpg";
export const PREVIEW_HEADER = "x-autolabels-preview";

export interface LinkPreviewAsset {
  id: AssetId;
  label: string;
  headline: string;
  /** Immutable, content-hashed 1200 x 630 JPEG under public/link-previews/. Never overwritten in place. */
  path: string;
}

export const ASSET_IDS = ["brand", "marketpass", "campaign", "labels", "buyers-guide", "marketpass-value", "ftc-alignment"] as const;
export type AssetId = (typeof ASSET_IDS)[number];

export const LINK_PREVIEW_ASSETS: readonly LinkPreviewAsset[] = [
  { id: "brand", label: "Brand", headline: "Every detail. Clear.", path: "/link-previews/brand-aa73228774.jpg" },
  { id: "marketpass", label: "MarketPASS", headline: "Meet MarketPASS.", path: "/link-previews/marketpass-0d8e6b970e.jpg" },
  { id: "campaign", label: "Campaign", headline: "Details that matter.", path: "/link-previews/campaign-ff9dbc6215.jpg" },
  { id: "labels", label: "Labels", headline: "Ready for the lot.", path: "/link-previews/labels-04038649c7.jpg" },
  { id: "buyers-guide", label: "Buyers Guide", headline: "Disclosures made clear.", path: "/link-previews/buyers-guide-c5f8f88cb9.jpg" },
  { id: "marketpass-value", label: "MarketPASS Value", headline: "Value in focus.", path: "/link-previews/marketpass-value-3897245c02.jpg" },
  { id: "ftc-alignment", label: "FTC Alignment", headline: "Get FTC-aligned.", path: "/link-previews/ftc-alignment-f5fba3b5c0.jpg" },
];

export const isAssetId = (v: unknown): v is AssetId => typeof v === "string" && (ASSET_IDS as readonly string[]).includes(v);
export const assetById = (id: string): LinkPreviewAsset | null => LINK_PREVIEW_ASSETS.find((a) => a.id === id) ?? null;
export const assetAlt = (a: LinkPreviewAsset) => `AutoLabels — ${a.headline}`;
export const FALLBACK_ID: AssetId = "campaign";

const HOUR = 3600 * 1000;
export type Cadence = "24h" | "3d" | "7d";
export const CADENCES: Record<Cadence, number> = { "24h": 24 * HOUR, "3d": 72 * HOUR, "7d": 168 * HOUR };
export const CADENCE_LABEL: Record<Cadence, string> = { "24h": "24 hours", "3d": "3 days", "7d": "7 days" };
export const isCadence = (v: unknown): v is Cadence => typeof v === "string" && Object.prototype.hasOwnProperty.call(CADENCES, v);
export type Mode = "manual" | "rotate";
export const DEFAULT_TIMEZONE = "America/New_York";

export interface LinkPreviewConfig {
  mode: Mode;
  startId: AssetId;
  rotationIds: AssetId[];
  cadence: Cadence;
  anchorAt: string | null;
  timezone: string;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface StoredRow {
  mode?: unknown; start_id?: unknown; rotation_ids?: unknown; cadence?: unknown; anchor_at?: unknown;
  timezone?: unknown; revision?: unknown; updated_at?: unknown; updated_by?: unknown;
}

/** A new installation: Campaign, Manual, every design ticked, nothing scheduled. */
export const defaultLinkPreviews = (): LinkPreviewConfig => ({
  mode: "manual",
  startId: FALLBACK_ID,
  rotationIds: [...ASSET_IDS],
  cadence: "24h",
  anchorAt: null,
  timezone: DEFAULT_TIMEZONE,
  revision: 0,
  updatedAt: null,
  updatedBy: null,
});

const uniqueKnown = (v: unknown): v is AssetId[] => Array.isArray(v) && v.every(isAssetId) && new Set(v).size === v.length;

/** A stored row, read defensively: anything unreadable falls back to the safe default for that field. */
export function readLinkPreviews(row: StoredRow | null | undefined): LinkPreviewConfig {
  if (!row) return defaultLinkPreviews();
  const rotationIds = uniqueKnown(row.rotation_ids) ? [...row.rotation_ids] : [...ASSET_IDS];
  const startId = isAssetId(row.start_id) ? row.start_id : FALLBACK_ID;
  const cadence = isCadence(row.cadence) ? row.cadence : "24h";
  const anchorMs = typeof row.anchor_at === "string" ? Date.parse(row.anchor_at) : NaN;
  let mode: Mode = row.mode === "rotate" ? "rotate" : "manual";
  // A rotation the server could not run safely shows the start card, unrotated.
  if (mode === "rotate" && (rotationIds.length < 2 || !rotationIds.includes(startId) || !Number.isFinite(anchorMs))) mode = "manual";
  return {
    mode,
    startId,
    rotationIds,
    cadence,
    anchorAt: Number.isFinite(anchorMs) ? new Date(anchorMs).toISOString() : null,
    timezone: typeof row.timezone === "string" && row.timezone ? row.timezone : DEFAULT_TIMEZONE,
    revision: Number.isInteger(row.revision) && (row.revision as number) >= 1 ? (row.revision as number) : 0,
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
    updatedBy: typeof row.updated_by === "string" ? row.updated_by : null,
  };
}

export interface Resolution { activeId: AssetId; nextId: AssetId | null; nextAt: string | null; step: number }

/**
 * What is live at `nowMs`, and what comes next. Manual: the start card, no next.
 * Rotate: the start card for the first whole interval after the anchor, then each
 * included card in order, wrapping. A boundary belongs to the NEW card (at exactly
 * anchor + n * period the n-th next card is live).
 */
export function resolveLinkPreview(cfg: LinkPreviewConfig, nowMs: number): Resolution {
  if (cfg.mode !== "rotate" || !cfg.anchorAt) return { activeId: cfg.startId, nextId: null, nextAt: null, step: 0 };
  const ids = cfg.rotationIds;
  const period = CADENCES[cfg.cadence];
  const anchor = Date.parse(cfg.anchorAt);
  const i0 = Math.max(0, ids.indexOf(cfg.startId));
  const step = nowMs <= anchor ? 0 : Math.floor((nowMs - anchor) / period);
  return {
    activeId: ids[(i0 + step) % ids.length],
    nextId: ids[(i0 + step + 1) % ids.length],
    nextAt: new Date(anchor + (step + 1) * period).toISOString(),
    step,
  };
}

export interface LinkPreviewPatch { mode: Mode; cadence: Cadence; rotationIds: AssetId[]; activeId: AssetId | null; expectedRevision: number }
export type PatchError =
  | "bad_mode" | "bad_cadence" | "bad_rotation_ids" | "bad_active_id" | "bad_revision"
  | "rotation_needs_two" | "active_not_in_rotation";

/**
 * A save request, validated. `active_id` is the card the Super Admin explicitly
 * chose with Make active, or null for "keep whatever is live at save time".
 */
export function parseLinkPreviewPatch(body: unknown): LinkPreviewPatch | PatchError {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (b.mode !== "manual" && b.mode !== "rotate") return "bad_mode";
  if (!isCadence(b.cadence)) return "bad_cadence";
  if (!uniqueKnown(b.rotation_ids)) return "bad_rotation_ids";
  if (b.active_id !== null && b.active_id !== undefined && !isAssetId(b.active_id)) return "bad_active_id";
  if (!Number.isInteger(b.expected_revision) || (b.expected_revision as number) < 0) return "bad_revision";
  const activeId = (b.active_id ?? null) as AssetId | null;
  const rotationIds = b.rotation_ids as AssetId[];
  if (b.mode === "rotate") {
    if (rotationIds.length < 2) return "rotation_needs_two";
    if (activeId && !rotationIds.includes(activeId)) return "active_not_in_rotation";
  }
  return { mode: b.mode, cadence: b.cadence, rotationIds: [...rotationIds], activeId, expectedRevision: b.expected_revision as number };
}

export interface PlannedRow { mode: Mode; start_id: AssetId; rotation_ids: AssetId[]; cadence: Cadence; anchor_at: string | null; timezone: string }

/**
 * The row a save writes, or null when it changes nothing (a no-op save never
 * restarts the rotation). Anything that changes what is live or when it changes
 * (mode, cadence, order, the starting card) sets a fresh anchor, so the card live
 * after the save stays for one full interval. Turning rotation off with no
 * explicit choice freezes the card live at save time.
 */
export function planLinkPreviewSave(before: LinkPreviewConfig, patch: LinkPreviewPatch, nowMs: number): PlannedRow | null {
  const live = resolveLinkPreview(before, nowMs).activeId;
  let start: AssetId = patch.activeId || live;
  if (patch.mode === "rotate" && !patch.rotationIds.includes(start)) start = patch.rotationIds[0];
  const sameIds = before.rotationIds.length === patch.rotationIds.length && before.rotationIds.every((x, i) => x === patch.rotationIds[i]);
  const scheduleSame = patch.mode === before.mode && start === live
    && (patch.mode === "manual" || (patch.cadence === before.cadence && sameIds));
  if (scheduleSame && sameIds && patch.cadence === before.cadence && before.revision > 0) return null;
  const next: PlannedRow = {
    mode: patch.mode,
    start_id: start,
    rotation_ids: patch.rotationIds,
    cadence: patch.cadence,
    anchor_at: before.anchorAt,
    timezone: before.timezone || DEFAULT_TIMEZONE,
  };
  if (!scheduleSame || !before.anchorAt) {
    next.anchor_at = new Date(nowMs).toISOString();
  } else {
    // The schedule did not change, so the anchor and its start card carry over as stored.
    next.start_id = before.startId;
  }
  return next;
}

/** What anyone may learn: the live card and when it changes. Nothing about who saved it. */
export function publicLinkPreview(cfg: LinkPreviewConfig, nowMs: number) {
  const r = resolveLinkPreview(cfg, nowMs);
  const a = assetById(r.activeId) ?? (assetById(FALLBACK_ID) as LinkPreviewAsset);
  return { id: a.id, image_path: a.path, alt: assetAlt(a), mode: cfg.mode, next_change_at: r.nextAt, revision: cfg.revision };
}

export interface AdminLinkPreview {
  mode: Mode; start_id: AssetId; rotation_ids: AssetId[]; cadence: Cadence; anchor_at: string | null;
  timezone: string; revision: number; updated_at: string | null;
  active_id: AssetId; next_id: AssetId | null; next_change_at: string | null;
}

/** The admin's view: the stored settings plus the same resolution the public answer uses. */
export function adminLinkPreview(cfg: LinkPreviewConfig, nowMs: number): AdminLinkPreview {
  const r = resolveLinkPreview(cfg, nowMs);
  return {
    mode: cfg.mode, start_id: cfg.startId, rotation_ids: cfg.rotationIds, cadence: cfg.cadence,
    anchor_at: cfg.anchorAt, timezone: cfg.timezone, revision: cfg.revision, updated_at: cfg.updatedAt,
    active_id: r.activeId, next_id: r.nextId, next_change_at: r.nextAt,
  };
}

/** Seconds a public answer may be cached: never past the next change, never long. */
export function publicMaxAge(nextAt: string | null, nowMs: number, cap = 300): number {
  if (!nextAt) return cap;
  const left = Math.floor((Date.parse(nextAt) - nowMs) / 1000);
  return Math.max(0, Math.min(cap, left));
}

/** The page's Open Graph / Twitter tags, read from HTML for the live check. */
export function readShareTags(html: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const re = /<meta\s+[^>]*?(?:property|name)=["']((?:og|twitter):[a-z:_]+)["'][^>]*?content=["']([^"']*)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(html || "")))) (out[m[1]] ||= []).push(m[2]);
  return out;
}

// A tenant-level admin role is not platform authority. Only the global
// has_role(uid,'admin') answer, read server-side, admits the caller.
export function authorizeSuperAdmin(input: { userId: string | null; hasPlatformRole: boolean | null }): { ok: true } | { ok: false; status: 401 | 403 } {
  if (!input.userId) return { ok: false, status: 401 };
  if (input.hasPlatformRole !== true) return { ok: false, status: 403 };
  return { ok: true };
}
