import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAutospyCall } from "@/hooks/useAutospyCapabilities";
import { failureLabel } from "@/lib/autospy/delivery";

interface ProviderStat { calls: number; ok: number; refused: number; failed: number; costUsd: number; lastAt: string | null; refusalReasons: Record<string, number> }
interface CollectionRow { dealerId: string; status: string | null; reason: string | null; completedAt: string | null; rows: number | null; latestObservationAt: string | null }
interface Alert { alert_key: string; kind: string; severity: "info" | "warning" | "critical"; scope: string; message: string; last_at: string; occurrences: number }
export interface OperationsStatus {
  generatedAt: string;
  controls: { globalReleaseEnabled: boolean; tenantStops: string[]; launch: { state: string; emergency_stop: boolean; baseline_non_syndication: boolean } | null };
  spending: { available: false } | { available: true; summary: Record<string, unknown> };
  providers: Record<string, ProviderStat>;
  collection: CollectionRow[];
  vinEvidence: { registryRows: number | null; storedDecodes: number | null };
  alerts: Alert[] | null;
  readErrors: number;
}

const HARTE_TENANT = "3f0f97f5-4151-4e32-88ef-e2d6fc5a3142";
const dt = (s: string | null) => (s ? new Date(s).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Never");
const ageHours = (s: string | null, now: string) => (s ? (Date.parse(now) - Date.parse(s)) / 3_600_000 : null);
const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

function Tile({ label, value, note, tone = "plain" }: { label: string; value: string; note?: string; tone?: "plain" | "warn" | "bad" | "good" }) {
  const border = tone === "bad" ? "border-red-600" : tone === "warn" ? "border-amber-600" : tone === "good" ? "border-emerald-600" : "border-adm-border";
  return (
    <div className={`rounded-lg border ${border} p-4`}>
      <p className="text-sm text-adm-muted">{label}</p>
      <p className="mt-1 text-xl font-bold">{value}</p>
      {note && <p className="mt-1 text-xs text-adm-muted">{note}</p>}
    </div>
  );
}

export default function AutospyOperations() {
  const call = useAutospyCall();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["autospy", "operator_operations_status"], queryFn: () => call<OperationsStatus>("operator_operations_status", {}), retry: false, staleTime: 30_000 });
  const [reason, setReason] = useState("");
  const stop = useMutation({
    mutationFn: (enabled: boolean) => call("operator_release_stop", { scope: `tenant:${HARTE_TENANT}`, enabled, reason }),
    onSuccess: () => { setReason(""); void qc.invalidateQueries({ queryKey: ["autospy", "operator_operations_status"] }); },
  });
  const s = q.data;
  const harteStopped = !!s?.controls.tenantStops.includes(`tenant:${HARTE_TENANT}`);
  const launch = s?.controls.launch;
  const mc = s?.providers.marketcheck;
  const freshDealers = s ? s.collection.filter((c) => (ageHours(c.latestObservationAt, s.generatedAt) ?? Infinity) <= 36).length : 0;

  return (
    <section className="rounded-xl border border-adm-border bg-adm-surface p-5" aria-label="AutoSpy operations">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-bold">AutoSpy Operations</h2>
          <p className="text-[13px] text-adm-muted">Stored records only. Opening or refreshing this page never calls a provider.</p>
        </div>
        <button className="rounded-lg border border-adm-border px-3 py-2 text-sm" onClick={() => q.refetch()}>Refresh</button>
      </div>
      {q.isLoading && <p role="status" className="mt-4 text-adm-muted">Loading operations status…</p>}
      {q.isError && <div role="alert" className="mt-4 rounded-lg border border-adm-border p-3">Operations status unavailable. Nothing has been estimated in its place.</div>}
      {s && (
        <>
          {s.readErrors > 0 && <p role="alert" className="mt-3 rounded-lg border border-amber-600 p-3 text-sm">{s.readErrors} record set{s.readErrors === 1 ? "" : "s"} could not be read. Figures below may be incomplete.</p>}
          <div className="mt-4 grid gap-3 md:grid-cols-4">
            <Tile label="MarketCheck launch" value={launch ? launch.state.replace(/_/g, " ") : "Unknown"} note={launch?.baseline_non_syndication ? "Syndication paused; non-syndication baseline only" : undefined} tone={launch?.emergency_stop ? "bad" : launch?.state === "not_ready" ? "warn" : "plain"} />
            <Tile label="Emergency stop" value={launch?.emergency_stop ? "On (provider)" : harteStopped ? "On (Harte)" : "Off"} note={s.controls.globalReleaseEnabled ? "Global release on" : "Global release off"} tone={launch?.emergency_stop || harteStopped ? "bad" : "plain"} />
            <Tile label="Competitor data fresh (36 h)" value={`${freshDealers} of ${s.collection.length}`} tone={freshDealers === s.collection.length && s.collection.length > 0 ? "good" : "warn"} />
            <Tile label="VIN evidence" value={`${s.vinEvidence.storedDecodes ?? "?"} decodes`} note={`${s.vinEvidence.registryRows ?? "?"} registry rows; stored decodes are reused, never bought again`} />
          </div>

          <h3 className="mt-6 text-[15px] font-bold">Provider health, last 7 days</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-adm-border text-adm-muted"><tr>{["Provider", "Calls", "Answered", "Refused by our limits", "Failed", "Recorded cost", "Last"].map((h) => <th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-adm-border">
                {Object.entries(s.providers).sort(([a], [b]) => a.localeCompare(b)).map(([p, v]) => (
                  <tr key={p}>
                    <td className="p-2 font-semibold">{p}</td><td className="p-2">{v.calls}</td><td className="p-2">{v.ok}</td>
                    <td className="p-2">{v.refused}{v.refused > 0 && <span className="block text-xs text-adm-muted">{Object.entries(v.refusalReasons).map(([r, n]) => `${r.replace(/_/g, " ")} (${n})`).join(", ")}</span>}</td>
                    <td className="p-2">{v.failed}</td><td className="p-2">{usd(v.costUsd)}</td><td className="p-2">{dt(v.lastAt)}</td>
                  </tr>
                ))}
                {Object.keys(s.providers).length === 0 && <tr><td colSpan={7} className="p-4 text-adm-muted">No provider calls in the last 7 days.</td></tr>}
              </tbody>
            </table>
          </div>

          <h3 className="mt-6 text-[15px] font-bold">Collection by competitor</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-adm-border text-adm-muted"><tr>{["Dealer", "Last run", "Result", "Rows", "Newest price seen"].map((h) => <th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-adm-border">
                {s.collection.map((c) => (
                  <tr key={c.dealerId}>
                    <td className="p-2 font-semibold">{c.dealerId}</td><td className="p-2">{dt(c.completedAt)}</td>
                    <td className="p-2">{c.status ?? "Never run"}{c.status === "failed" && <span className="block text-xs text-adm-muted">{failureLabel(c.reason)}</span>}</td>
                    <td className="p-2">{c.rows ?? "-"}</td><td className="p-2">{dt(c.latestObservationAt)}</td>
                  </tr>
                ))}
                {s.collection.length === 0 && <tr><td colSpan={5} className="p-4 text-adm-muted">No collection runs recorded.</td></tr>}
              </tbody>
            </table>
          </div>

          <h3 className="mt-6 text-[15px] font-bold">Spending ledger</h3>
          {s.spending.available ? (
            <div className="mt-2 grid gap-3 md:grid-cols-3">
              {Object.entries(s.spending.summary).filter(([, v]) => typeof v === "number" || typeof v === "boolean" || typeof v === "string").slice(0, 9).map(([k, v]) => (
                <Tile key={k} label={k.replace(/_microusd$/, "").replace(/_/g, " ")} value={typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" && k.endsWith("_microusd") ? usd(v / 1_000_000) : String(v)} />
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-adm-muted">The rollout ledger summary could not be read. No spending figure is shown in its place.</p>
          )}

          <h3 className="mt-6 text-[15px] font-bold">Open alerts</h3>
          {s.alerts === null ? <p className="mt-2 text-sm text-adm-muted">Alerts could not be read.</p> : s.alerts.length === 0 ? <p className="mt-2 text-sm text-adm-muted">No open alerts.</p> : (
            <ul className="mt-2 grid gap-2">
              {s.alerts.map((a) => <li key={a.alert_key} className={`rounded-lg border p-3 text-sm ${a.severity === "critical" ? "border-red-600" : a.severity === "warning" ? "border-amber-600" : "border-adm-border"}`}><b>{a.kind.replace(/_/g, " ")}</b> · {a.scope} · {a.message} <span className="text-adm-muted">({a.occurrences}x, last {dt(a.last_at)})</span></li>)}
            </ul>
          )}

          <h3 className="mt-6 text-[15px] font-bold">Emergency stop: Harte Auto Group</h3>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">Reason (required)
              <input value={reason} onChange={(e) => setReason(e.target.value)} className="w-[320px] rounded-lg border border-adm-border bg-adm-surface p-2" aria-label="Emergency stop reason" />
            </label>
            {harteStopped
              ? <button disabled={reason.trim().length < 3 || stop.isPending} onClick={() => stop.mutate(true)} className="rounded-lg border border-adm-border px-4 py-2 text-sm font-semibold disabled:opacity-50">Clear stop</button>
              : <button disabled={reason.trim().length < 3 || stop.isPending} onClick={() => stop.mutate(false)} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Stop AutoSpy for Harte</button>}
          </div>
          {stop.isError && <p role="alert" className="mt-2 text-sm">The stop request failed. Nothing changed.</p>}
          <p className="mt-2 text-xs text-adm-muted">Stopping blocks collection and delivery for this tenant at once. Turning the global release back on stays owner-only.</p>
        </>
      )}
    </section>
  );
}
