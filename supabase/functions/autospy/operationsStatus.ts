// Super Admin operations status: one read of provider health, collection,
// spending (the existing rollout ledger summary), VIN evidence reuse, data
// freshness, open alerts and stop controls. Read-only; no provider calls.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json } from "../_shared/http.ts";

type Row = Record<string, unknown>;
const DAY = 86_400_000;

export async function operationsStatus({ admin }: { userId: string; body: Record<string, unknown>; admin: SupabaseClient }): Promise<Response> {
  const since = new Date(Date.now() - 7 * DAY).toISOString();
  const [summary, release, launch, events, runs, obs, registry, decodes, alerts] = await Promise.all([
    admin.rpc("autospy_rollout_summary", {}),
    admin.from("autospy_release_controls").select("scope, enabled"),
    admin.from("marketcheck_launch_control").select("state, emergency_stop, baseline_non_syndication").eq("id", 1).maybeSingle(),
    admin.from("provider_call_events").select("provider, outcome, note, at, estimated_cost_usd").gte("at", since).order("at", { ascending: false }).limit(5000),
    admin.from("autospy_collection_runs").select("dealer_id, status, reason, started_at, completed_at, row_count").order("started_at", { ascending: false }).limit(100),
    admin.from("autospy_observations").select("dealer_id, observed_at").order("observed_at", { ascending: false }).limit(5000),
    admin.from("autospy_vin_registry").select("vin", { count: "exact", head: true }),
    admin.from("neovin_snapshots").select("vin", { count: "exact", head: true }).eq("http_status", 200),
    admin.from("autospy_rollout_alert").select("alert_key, kind, severity, scope, message, last_at, occurrences").is("acknowledged_at", null).order("last_at", { ascending: false }).limit(50),
  ]);
  const providers: Record<string, { calls: number; ok: number; refused: number; failed: number; costUsd: number; lastAt: string | null; refusalReasons: Record<string, number> }> = {};
  for (const e of (events.data ?? []) as Row[]) {
    const p = String(e.provider);
    const s = (providers[p] ??= { calls: 0, ok: 0, refused: 0, failed: 0, costUsd: 0, lastAt: null, refusalReasons: {} });
    s.calls++;
    s.lastAt ??= String(e.at);
    s.costUsd += Number(e.estimated_cost_usd ?? 0);
    if (e.outcome === "ok") s.ok++;
    else if (e.outcome === "budget_denied") { s.refused++; const r = String(e.note ?? "unspecified"); s.refusalReasons[r] = (s.refusalReasons[r] ?? 0) + 1; }
    else s.failed++;
  }
  const lastRun = new Map<string, Row>();
  for (const r of (runs.data ?? []) as Row[]) if (!lastRun.has(String(r.dealer_id))) lastRun.set(String(r.dealer_id), r);
  const freshness = new Map<string, string>();
  for (const o of (obs.data ?? []) as Row[]) if (!freshness.has(String(o.dealer_id))) freshness.set(String(o.dealer_id), String(o.observed_at));
  const dealerIds = [...new Set([...lastRun.keys(), ...freshness.keys()])].sort();
  const stops = ((release.data ?? []) as Row[]).map((r) => ({ scope: String(r.scope), enabled: r.enabled === true }));
  return json(200, {
    generatedAt: new Date().toISOString(),
    controls: {
      globalReleaseEnabled: stops.some((s) => s.scope === "global" && s.enabled),
      tenantStops: stops.filter((s) => s.scope !== "global" && !s.enabled).map((s) => s.scope),
      launch: launch.data ?? null,
    },
    spending: summary.error ? { available: false } : { available: true, summary: summary.data },
    providers,
    collection: dealerIds.map((id) => {
      const r = lastRun.get(id);
      return { dealerId: id, status: r ? String(r.status) : null, reason: (r?.reason as string) ?? null, completedAt: (r?.completed_at as string) ?? null, rows: r ? Number(r.row_count ?? 0) : null, latestObservationAt: freshness.get(id) ?? null };
    }),
    vinEvidence: { registryRows: registry.count ?? null, storedDecodes: decodes.count ?? null },
    alerts: alerts.error ? null : alerts.data ?? [],
    readErrors: [summary, release, launch, events, runs, obs, registry, decodes, alerts].filter((q) => q.error).length,
  });
}
