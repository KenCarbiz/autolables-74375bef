// The read-only System Controls summary a sister app (AutoFilm's super admin
// panel) may ask for with the sister secret: { admin: "summary", days? }.
// Read only by design: caps and the tenant allowlist change only inside
// auto(LABELS), so the shared secret can never raise a budget. A missing
// summary function is a first-class state (the proposed SQL is not applied),
// never an empty summary that would read as "no usage".
export const ADMIN_CONTRACT = "instant-vin-admin/1";

/** What the renderer can select by make. Template approval is per model year and is not summarized here. */
export interface AdminTemplates { renderer_version: string; templates_revision?: string; registry_makes: number; makes: string[] }

/** What the bundled reference index's active revisions say when it reports no health of its own. */
export interface ReferenceFallback {
  /** INSTANT_VIN_REFERENCE: "local" asks the bundled index first; "off" never does. */
  mode: "local" | "off";
  epa: string | null;
  nhtsa: string | null;
  /** Shards loaded and shards that failed their integrity check in this isolate. */
  loaded?: number;
  failed?: number;
}

export interface AdminDeps {
  now(): string;
  /** instant_vin_admin_summary(p_days). */
  summary(days: number): Promise<{ data: unknown; error: unknown }>;
  /** The live per-pull gate's authorization row; null data when the read failed. */
  legacyAuthorization(): Promise<{ data: unknown; error: unknown }>;
  /** Rows of instant_vin_pulls since the start of this UTC month. */
  legacyPullsSince(iso: string): Promise<{ count: number | null; error: unknown }>;
  templates(): AdminTemplates;
  /** referenceHealth() from reference/index.ts when it exists (health), and the active revisions (fallback). */
  reference?(): Promise<{ health: unknown; fallback: ReferenceFallback }>;
}

type Status = "active" | "not_configured" | "off";
const statusOf = (mode: ReferenceFallback["mode"], revision: string | null): Status => (mode !== "local" ? "off" : revision ? "active" : "not_configured");

/**
 * The reference index as System Controls shows it: its own health report when it has one,
 * else the active revision per dataset. epa_index keeps its v1 shape ({ status }) and now says
 * what is true: "active" (a revision is bundled and INSTANT_VIN_REFERENCE=local), "not_configured"
 * (no revision bundled) or "off" (the flag is not local), unless the health report names its own.
 */
export function referenceReport(health: unknown, fb: ReferenceFallback): { epa_index: Record<string, unknown>; reference: Record<string, unknown> } {
  const computed = {
    source: "active_revision", mode: fb.mode,
    epa: { status: statusOf(fb.mode, fb.epa), revision: fb.epa },
    nhtsa: { status: statusOf(fb.mode, fb.nhtsa), revision: fb.nhtsa },
    ...(typeof fb.loaded === "number" ? { shards_loaded: fb.loaded } : {}),
    ...(typeof fb.failed === "number" ? { shards_failed: fb.failed } : {}),
  };
  const h = health && typeof health === "object" && !Array.isArray(health) ? health as Record<string, unknown> : null;
  const he = h && h.epa && typeof h.epa === "object" && !Array.isArray(h.epa) ? h.epa as Record<string, unknown> : null;
  const epa_index = he && typeof he.status === "string"
    ? { status: he.status, revision: typeof he.revision === "string" ? he.revision : fb.epa }
    : { status: computed.epa.status, revision: fb.epa };
  return { epa_index, reference: h ? { source: "reference_health", mode: fb.mode, ...h } : computed };
}

export async function adminSummary(days: unknown, deps: AdminDeps): Promise<Record<string, unknown>> {
  const window = typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 366 ? days : 30;
  const now = deps.now();
  let ref: { epa_index: Record<string, unknown>; reference?: Record<string, unknown> } = { epa_index: { status: "not_configured" } };
  if (deps.reference) {
    try {
      const r = await deps.reference();
      ref = referenceReport(r.health, r.fallback);
    } catch (_e) {
      ref = { epa_index: { status: "unavailable" } };
    }
  }
  const base = { contract: ADMIN_CONTRACT, window_days: window, templates: deps.templates(), ...ref, generated_at: now };
  const r = await deps.summary(window);
  if (!r.error && r.data && typeof r.data === "object" && !Array.isArray(r.data)) return { ...base, available: true, summary: r.data };
  const code = (r.error as { code?: unknown } | null)?.code;
  if (!r.error || code !== "PGRST202") return { contract: ADMIN_CONTRACT, available: false, reason: "unavailable" };
  const d = new Date(now);
  const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
  const [auth, pulls] = await Promise.all([deps.legacyAuthorization(), deps.legacyPullsSince(month)]);
  return {
    ...base, available: false, reason: "summary_function_missing",
    legacy: {
      authorization: auth.error ? null : (auth.data ?? null),
      pulls_this_month: pulls.error || typeof pulls.count !== "number" ? null : pulls.count,
    },
  };
}
