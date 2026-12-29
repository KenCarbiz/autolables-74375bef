// GENERATED — do not edit.
// Mirror of src/lib/autospy/morningReportPublicationV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
// Internal collector boundary. It cannot fetch provider data, choose recipients
// or create prices. SQL reconstructs publication from current persisted evidence.
import { pilotOemRuntime } from "./oemRuntime.ts";
export type MorningPublicationScope = { watchlistId: string; contractRef: string };
export type MorningPublicationOutcome =
  | { state: "not_configured" | "unavailable" }
  | { state: "published" | "replayed"; reportId: string; publishedAt: string; expiresAt: string; notificationsHeld: number };
export interface MorningPublicationDependencies {
  getEnv: (key: string) => string | undefined;
  rpc: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<{ data: unknown; error: unknown }>;
  now: () => Date;
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const on = (value: string | undefined) => value?.trim().toLowerCase() === "true";
export const MORNING_PUBLICATION_TIMEOUT_MS = 8_000;

function configuration(scope: MorningPublicationScope, get: MorningPublicationDependencies["getEnv"]) {
  if (!on(get("AUTOSPY_RELEASE_ENABLED")) || !on(get("AUTOSPY_V2_MORNING_PUBLICATION_ENABLED"))) return null;
  const watchlist = get("AUTOSPY_V2_PILOT_WATCHLIST_ID")?.trim();
  const runtime = pilotOemRuntime(get), contract = runtime?.contract, decoder = runtime?.decoder;
  if (!UUID.test(scope.watchlistId) || !watchlist || !UUID.test(watchlist) ||
      watchlist.toLowerCase() !== scope.watchlistId.toLowerCase() || !contract ||
      contract !== scope.contractRef || !decoder) return null;
  return { watchlistId: watchlist.toLowerCase(), contractRef: contract, decoder };
}

export async function publishMorningReportAfterCollection(
  scope: MorningPublicationScope, deps: MorningPublicationDependencies,
): Promise<MorningPublicationOutcome> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  try {
    const config = configuration(scope, deps.getEnv);
    if (!config) return { state: "not_configured" };
    const startedAt = deps.now().getTime();
    if (!Number.isFinite(startedAt)) return { state: "unavailable" };
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => { controller.abort(); reject(Error("publication_timeout")); }, MORNING_PUBLICATION_TIMEOUT_MS);
    });
    const result = await Promise.race([deps.rpc("autospy_morning_report_publish_candidate", {
      p_watchlist: config.watchlistId, p_contract: config.contractRef, p_decoder: config.decoder,
    }, controller.signal), deadline]);
    const current = configuration(scope, deps.getEnv), finishedAt = deps.now().getTime();
    if (!current || current.decoder !== config.decoder || current.contractRef !== config.contractRef ||
        current.watchlistId !== config.watchlistId || !Number.isFinite(finishedAt) || finishedAt < startedAt ||
        finishedAt - startedAt >= MORNING_PUBLICATION_TIMEOUT_MS ||
        result.error || !result.data || typeof result.data !== "object" || Array.isArray(result.data)) return { state: "unavailable" };
    const value = result.data as Record<string, unknown>;
    if (Object.keys(value).some(key => !["state", "reportId", "publishedAt", "expiresAt", "notificationsHeld"].includes(key)) ||
        (value.state !== "published" && value.state !== "replayed") ||
        typeof value.reportId !== "string" || !UUID.test(value.reportId) ||
        typeof value.publishedAt !== "string" || typeof value.expiresAt !== "string" ||
        !Number.isSafeInteger(value.notificationsHeld) || (value.notificationsHeld as number) < 0 ||
        (value.notificationsHeld as number) > 100) return { state: "unavailable" };
    const published = Date.parse(value.publishedAt), expires = Date.parse(value.expiresAt);
    if (!Number.isFinite(published) || !Number.isFinite(expires) || published > finishedAt ||
        expires <= published || expires <= finishedAt) return { state: "unavailable" };
    return { state: value.state, reportId: value.reportId, publishedAt: value.publishedAt,
      expiresAt: value.expiresAt, notificationsHeld: value.notificationsHeld as number };
  } catch {
    // An uncertain publication never retries collection or leaks database details.
    return { state: "unavailable" };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
