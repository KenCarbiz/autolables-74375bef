import {
  MARKETPASS_BRANDING_SHAPE_ORDER,
  MARKETPASS_BRANDING_STYLE_ORDER,
  MARKETPASS_BRANDING_VARIANTS,
} from "@/lib/factorySticker/render/marketpassBranding/catalog.generated";
import { LEGACY_MARKETPASS_PANEL } from "@/lib/factorySticker/render/marketpassBranding/paint";
import type { MarketpassBrandingShape, MarketpassBrandingVariant } from "@/lib/factorySticker/render/marketpassBranding/types";

// Admin model for MarketPASS Branding (Documents > MarketPASS Branding).
// Pure: grouping, the draft/compare state, the server read shape and the
// words for every refusal, so the view stays presentational and testable.

export type BrandingShape = MarketpassBrandingShape;
export type BrandingSource = "dealership" | "system" | "legacy";

export const SHAPES: readonly BrandingShape[] = MARKETPASS_BRANDING_SHAPE_ORDER;
export const SHAPE_LABEL: Record<BrandingShape, string> = { vertical: "Vertical", square: "Square", wide: "Wide" };
export const MAX_COMPARE = 3;

export const LEGACY_OPTION = {
  id: LEGACY_MARKETPASS_PANEL,
  title: "Current MarketPASS panel",
  description: "Keep the MarketPASS panel each sticker template prints today.",
} as const;

/** Variants in catalog order: shape, then the catalog's style order, then catalog position. */
export function variantsForShape(shape: BrandingShape): MarketpassBrandingVariant[] {
  const styleRank = (s: string) => {
    const i = (MARKETPASS_BRANDING_STYLE_ORDER as readonly string[]).indexOf(s);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return MARKETPASS_BRANDING_VARIANTS
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => v.shape === shape)
    .sort((a, b) => styleRank(a.v.style) - styleRank(b.v.style) || a.i - b.i)
    .map(({ v }) => v);
}

export const shapeCount = (shape: BrandingShape): number => MARKETPASS_BRANDING_VARIANTS.filter((v) => v.shape === shape).length;

export function variantById(id: string | null | undefined): MarketpassBrandingVariant | null {
  return id ? MARKETPASS_BRANDING_VARIANTS.find((v) => v.id === id) ?? null : null;
}

export const isKnownChoice = (id: string | null | undefined): boolean => id === LEGACY_MARKETPASS_PANEL || !!variantById(id);

export function choiceTitle(id: string | null | undefined): string {
  if (!id) return "Not set";
  if (id === LEGACY_MARKETPASS_PANEL) return LEGACY_OPTION.title;
  const v = variantById(id);
  return v ? `${v.title} (${SHAPE_LABEL[v.shape]})` : `Retired design ${id}`;
}

// ── Server read ───────────────────────────────────────────────────────────

export interface BrandingState {
  tenantId: string;
  overrideId: string | null;
  overrideRevision: number;
  systemId: string | null;
  systemRevision: number;
  effectiveId: string;
  source: BrandingSource;
  canEditDealership: boolean;
  canEditSystem: boolean;
}

export function parseBrandingState(raw: unknown): BrandingState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const tenantId = str(r.tenant_id);
  const source = r.source === "dealership" || r.source === "system" ? r.source : "legacy";
  if (!tenantId) return null;
  return {
    tenantId,
    overrideId: str(r.override_id),
    overrideRevision: n(r.override_revision),
    systemId: str(r.system_id),
    systemRevision: n(r.system_revision),
    effectiveId: str(r.effective_id) ?? LEGACY_MARKETPASS_PANEL,
    source,
    canEditDealership: r.can_edit_dealership === true,
    canEditSystem: r.can_edit_system === true,
  };
}

/** A saved id the catalog no longer has is shown as a visible condition, never silently swapped. */
export function retiredChoice(state: BrandingState | null): string | null {
  if (!state) return null;
  for (const id of [state.overrideId, state.systemId]) if (id && !isKnownChoice(id)) return id;
  return null;
}

export type SaveErrorKind = "stale" | "forbidden" | "unknown_design" | "missing_backend" | "other";

export function saveErrorKind(error: { message?: string; code?: string } | null | undefined): SaveErrorKind {
  const msg = String(error?.message ?? "");
  const code = String(error?.code ?? "");
  if (code === "40001" || /stale_revision/.test(msg)) return "stale";
  if (code === "42501" || /not authorized/i.test(msg)) return "forbidden";
  if (/marketpass_branding_variant_known|check constraint/i.test(msg)) return "unknown_design";
  if (code === "PGRST202" || code === "42883" || /could not find the function|does not exist/i.test(msg)) return "missing_backend";
  return "other";
}

export const SAVE_ERROR_TEXT: Record<SaveErrorKind, string> = {
  stale: "Someone else changed MarketPASS Branding for this dealership while you were editing. The saved choice has been reloaded; review it and save again.",
  forbidden: "Your role can view MarketPASS Branding but not change it. Nothing was saved.",
  unknown_design: "That design is not in the approved catalog. Nothing was saved.",
  missing_backend: "MarketPASS Branding settings are not installed on the server yet. Nothing was saved.",
  other: "MarketPASS Branding could not be saved. Nothing was changed.",
};

// ── Draft ─────────────────────────────────────────────────────────────────

export interface BrandingDraft {
  /** Pending override: a choice id, or null = reset to inherited. undefined = no change staged. */
  pending: string | null | undefined;
  shape: BrandingShape;
  compare: string[];
}

export const initialDraft = (state: BrandingState | null): BrandingDraft => {
  const current = variantById(state?.overrideId ?? state?.effectiveId);
  return { pending: undefined, shape: current?.shape ?? "vertical", compare: [] };
};

/** The choice the radio group shows: the staged one, else the saved override, else the inherited one. */
export function shownChoice(state: BrandingState | null, draft: BrandingDraft): string | null {
  if (draft.pending !== undefined) return draft.pending ?? inheritedChoice(state);
  return state?.overrideId ?? inheritedChoice(state);
}

export const inheritedChoice = (state: BrandingState | null): string => state?.systemId ?? LEGACY_MARKETPASS_PANEL;

export const isDirty = (state: BrandingState | null, draft: BrandingDraft): boolean =>
  draft.pending !== undefined && draft.pending !== (state?.overrideId ?? null);

export function toggleCompare(compare: string[], id: string): { compare: string[]; refused: boolean } {
  if (compare.includes(id)) return { compare: compare.filter((c) => c !== id), refused: false };
  if (compare.length >= MAX_COMPARE) return { compare, refused: true };
  return { compare: [...compare, id], refused: false };
}

// ── Where a design prints ─────────────────────────────────────────────────

export interface TemplateSupportRow { family: string; shapes: BrandingShape[]; note: string }

/**
 * Which sticker layouts have an approved MarketPASS Branding box today. Every
 * other template keeps its own MarketPASS panel and the render records
 * "template_not_adapted"; nothing is substituted silently.
 */
export const TEMPLATE_SUPPORT: readonly TemplateSupportRow[] = [
  {
    family: "INFINITI and Nissan Letter stickers",
    shapes: ["vertical", "square", "wide"],
    note: "Vertical and square designs use the box beside the safety ratings when the car has no verified origin facts to print there; wide designs sit under the price list.",
  },
  {
    family: "Standard AutoLabels sticker (makes without a manufacturer template)",
    shapes: ["vertical", "square", "wide"],
    note: "The design takes the MarketPASS panel's place in the right column. Very long equipment lists use the dense layout, which keeps the compact panel.",
  },
];

export const OTHER_TEMPLATES_NOTE =
  "Every other manufacturer template keeps the MarketPASS panel it prints today until a reserved box is approved for it. Each generated sticker records whether the chosen design printed and, if not, why.";

// ── Rooftop, dealer group, platform default ──────────────────────────────

/** Where a choice is saved. A vehicle prints its rooftop's, else its group's, else the platform default. */
export type BrandingLevel = "rooftop" | "group" | "system";
export type RooftopSource = "rooftop" | "group" | "system" | "legacy";

export const LEVEL_LABEL: Record<BrandingLevel, string> = { rooftop: "This rooftop", group: "Dealer group", system: "Platform default" };

export interface RooftopBranding {
  storeId: string;
  name: string;
  place: string | null;
  overrideId: string | null;
  overrideRevision: number;
  effectiveId: string;
  source: RooftopSource;
}

export interface BrandingScopes {
  tenantId: string;
  systemId: string | null;
  systemRevision: number;
  groupId: string | null;
  groupRevision: number;
  stores: RooftopBranding[];
  canEditRooftop: boolean;
  canEditGroup: boolean;
  canEditSystem: boolean;
  /** False when the server predates rooftop settings: only the group and platform levels exist. */
  rooftopsInstalled: boolean;
}

export function parseBrandingScopes(raw: unknown): BrandingScopes | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const tenantId = str(r.tenant_id);
  if (!tenantId || !Array.isArray(r.stores)) return null;
  const systemId = str(r.system_id);
  const groupId = str(r.group_id);
  const stores: RooftopBranding[] = [];
  for (const raw of r.stores) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    const storeId = str(s.store_id);
    if (!storeId) continue;
    const overrideId = str(s.override_id);
    const src = s.source;
    stores.push({
      storeId,
      name: str(s.name) ?? "Unnamed rooftop",
      place: [str(s.city), str(s.state)].filter(Boolean).join(", ") || null,
      overrideId,
      overrideRevision: n(s.override_revision),
      effectiveId: str(s.effective_id) ?? overrideId ?? groupId ?? systemId ?? LEGACY_MARKETPASS_PANEL,
      source: src === "rooftop" || src === "group" || src === "system" ? src : "legacy",
    });
  }
  return {
    tenantId, systemId, systemRevision: n(r.system_revision), groupId, groupRevision: n(r.group_revision), stores,
    canEditRooftop: r.can_edit_rooftop === true, canEditGroup: r.can_edit_group === true, canEditSystem: r.can_edit_system === true,
    rooftopsInstalled: true,
  };
}

/** The group-and-platform read from a server without rooftop settings. */
export const scopesFromGroupState = (s: BrandingState): BrandingScopes => ({
  tenantId: s.tenantId, systemId: s.systemId, systemRevision: s.systemRevision, groupId: s.overrideId, groupRevision: s.overrideRevision,
  stores: [], canEditRooftop: false, canEditGroup: s.canEditDealership, canEditSystem: s.canEditSystem, rooftopsInstalled: false,
});

/** The rooftop to show: the one already open, else the app's current store, else the first. */
export function pickRooftop(stores: readonly RooftopBranding[], ...preferred: Array<string | null | undefined>): string | null {
  for (const id of preferred) if (id && stores.some((s) => s.storeId === id)) return id;
  return stores[0]?.storeId ?? null;
}

export interface LevelView {
  /** The choice saved at this level, or null when it inherits. */
  saved: string | null;
  revision: number;
  /** What this level prints when nothing is saved here. */
  inherited: string;
  inheritedFrom: "group" | "system" | "legacy";
  canEdit: boolean;
}

export function levelView(scopes: BrandingScopes, level: BrandingLevel, storeId: string | null): LevelView {
  const fromSystem = { inherited: scopes.systemId ?? LEGACY_MARKETPASS_PANEL, inheritedFrom: scopes.systemId ? "system" as const : "legacy" as const };
  if (level === "system") {
    return { saved: scopes.systemId, revision: scopes.systemRevision, inherited: LEGACY_MARKETPASS_PANEL, inheritedFrom: "legacy", canEdit: scopes.canEditSystem };
  }
  if (level === "group") {
    return { saved: scopes.groupId, revision: scopes.groupRevision, ...fromSystem, canEdit: scopes.canEditGroup };
  }
  const store = scopes.stores.find((s) => s.storeId === storeId) ?? null;
  const groupInherit = scopes.groupId ? { inherited: scopes.groupId, inheritedFrom: "group" as const } : fromSystem;
  return { saved: store?.overrideId ?? null, revision: store?.overrideRevision ?? 0, ...groupInherit, canEdit: !!store && scopes.canEditRooftop };
}

/** The choice the radio group shows for a level: the staged one, else the saved one, else the inherited one. */
export function shownAtLevel(view: LevelView, pending: string | null | undefined): string {
  if (pending !== undefined) return pending ?? view.inherited;
  return view.saved ?? view.inherited;
}

export const INHERITED_FROM_TEXT: Record<LevelView["inheritedFrom"], string> = {
  group: "the dealer group",
  system: "the platform default",
  legacy: "each template's current panel",
};

/** Saved ids at any level that the catalog no longer has. */
export function retiredInScopes(scopes: BrandingScopes | null): string | null {
  if (!scopes) return null;
  for (const id of [...scopes.stores.map((s) => s.overrideId), scopes.groupId, scopes.systemId]) if (id && !isKnownChoice(id)) return id;
  return null;
}
