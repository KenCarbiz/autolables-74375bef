// The read-only System Controls summary a sister app (AutoFilm's super admin
// panel) may ask for with the sister secret: { admin: "summary", days? }.
// Read only by design: caps and the tenant allowlist change only inside
// auto(LABELS), so the shared secret can never raise a budget. A missing
// summary function is a first-class state (the proposed SQL is not applied),
// never an empty summary that would read as "no usage".
export const ADMIN_CONTRACT = "instant-vin-admin/1";

/** What the renderer can select by make. Template approval is per model year and is not summarized here. */
export interface AdminTemplates { renderer_version: string; registry_makes: number; makes: string[] }

export interface AdminDeps {
  now(): string;
  /** instant_vin_admin_summary(p_days). */
  summary(days: number): Promise<{ data: unknown; error: unknown }>;
  /** The live per-pull gate's authorization row; null data when the read failed. */
  legacyAuthorization(): Promise<{ data: unknown; error: unknown }>;
  /** Rows of instant_vin_pulls since the start of this UTC month. */
  legacyPullsSince(iso: string): Promise<{ count: number | null; error: unknown }>;
  templates(): AdminTemplates;
}

export async function adminSummary(days: unknown, deps: AdminDeps): Promise<Record<string, unknown>> {
  const window = typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 366 ? days : 30;
  const now = deps.now();
  const base = { contract: ADMIN_CONTRACT, window_days: window, templates: deps.templates(), epa_index: { status: "not_configured" }, generated_at: now };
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
