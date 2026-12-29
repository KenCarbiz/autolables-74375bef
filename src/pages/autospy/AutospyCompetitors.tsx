import { useEffect, useState } from "react";
import { CAPACITY_MESSAGES, capacityLine } from "@/lib/autospy/competitorCapacity";
import { useTenant } from "@/contexts/TenantContext";
import { CompetitorFinder, picksFromMembers, type Picked, type SearchParams } from "@/components/autospy/CompetitorFinder";
import { AutospyError } from "@/hooks/useAutospyCapabilities";
import { Link, useNavigate, useParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { formatCents } from "@/lib/autospy/money";
import { useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyArtwork, SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, DropChip, SpyCard, SpyHeader, SpyPage, SpyStat, fmtDateTime, shortVin } from "@/components/autospy/ui";

export interface MemberRow {
  dealer_id: string;
  state: "pending" | "active" | "paused" | "removed";
  added_at: string;
  baseline_at: string | null;
  autospy_directory?: { name?: string; city?: string | null; state?: string | null; domain?: string | null; franchises?: string[]; coverage?: string } | null;
  lastRun?: { status: string; reason: string | null; completed_at: string | null } | null;
}
interface OverviewResponse {
  oem: string;
  watchlist: { status: string; version: number; radiusMiles: number; activatedAt: string | null } | null;
  dealers: MemberRow[];
}

export const MEMBER_STATE: Record<MemberRow["state"], { label: string; cls: string }> = {
  pending: { label: "Baseline pending", cls: "bg-[#FDF0D5] text-[#7A3E00]" },
  active: { label: "Monitoring", cls: "bg-[#DCE7FC] text-adm-primary" },
  paused: { label: "Paused", cls: "bg-[#E5E9F0] text-adm-ink" },
  removed: { label: "Removed", cls: "bg-[#E5E9F0] text-adm-muted" },
};
export const RUN_LABEL: Record<string, string> = {
  running: "Running", fresh: "Complete", failed: "Failed", stale: "Older data", no_new_observation: "No new data", baseline_pending: "Baseline taken", paused: "Paused",
};

export function CompetitorsList({ caps }: { caps: StaffCapabilities }) {
  const q = useAutospyQuery<OverviewResponse>("overview");
  const setState = useAutospyMutation("member_set_state", ["overview", "watchlist_get"]);
  const members = q.data?.dealers ?? [];
  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Competitors" title="Competitors" description="The dealerships auto(SPY) watches for this store. Removing one stops future collection; past reports stay as they were."
        actions={caps.canManageCompetitors ? <Link to="/autospy/competitors/manage" className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-adm-primary px-5 text-[16px] font-semibold text-white hover:bg-adm-primary-hover">Manage competitors</Link> : undefined} />
      {q.isPending ? <p className="text-[15px] text-adm-muted">Loading competitors...</p> : q.isError ? <Banner tone="warning">Competitors could not be loaded.</Banner> : members.length === 0 ? (
        <SpyCard className="flex flex-col items-center gap-3 py-10 text-center">
          <SpyArtwork name="no-matches" />
          <p className="text-[18px] font-bold">No competitors selected</p>
          {caps.canManageCompetitors && <Link to="/autospy/setup" className="inline-flex min-h-[44px] items-center rounded-lg bg-adm-primary px-5 text-[15px] font-semibold text-white">Choose competitors</Link>}
        </SpyCard>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {members.map((m) => {
            const d = m.autospy_directory ?? {};
            return (
              <li key={m.dealer_id} className="flex flex-col gap-3 rounded-xl border border-adm-border bg-adm-surface p-4 sm:flex-row sm:items-center">
                <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#EEF3FD]"><SpyIcon name="dealership" size={32} /></span>
                <div className="min-w-0 flex-1">
                  <Link to={`/autospy/competitors/${encodeURIComponent(m.dealer_id)}`} className="text-[18px] font-bold hover:underline">{d.name ?? "Dealership"}</Link>
                  <p className="text-[14px] text-adm-muted">{[d.city, d.state].filter(Boolean).join(", ") || "Location not reported"}{d.domain ? ` · ${d.domain}` : ""}</p>
                  <div className="mt-1.5 flex flex-wrap gap-2 text-[13px]">
                    <span className={cn("rounded-md px-2 py-0.5 font-semibold", MEMBER_STATE[m.state].cls)}>{MEMBER_STATE[m.state].label}</span>
                    <span className="rounded-md bg-[#F1F4F8] px-2 py-0.5">Last collection: {m.lastRun ? `${RUN_LABEL[m.lastRun.status] ?? m.lastRun.status}, ${fmtDateTime(m.lastRun.completed_at)}` : "Not yet run"}</span>
                  </div>
                </div>
                {caps.canManageCompetitors && (
                  <div className="flex gap-2">
                    <button type="button" disabled={setState.isPending} onClick={() => setState.mutate({ dealerId: m.dealer_id, state: m.state === "paused" ? "active" : "paused" })}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-adm-border px-3 text-[15px] font-semibold hover:bg-adm-workspace">
                      <SpyIcon name={m.state === "paused" ? "play" : "pause"} size={20} /> {m.state === "paused" ? "Resume" : "Pause"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SpyPage>
  );
}

interface ProfileResponse {
  member: MemberRow;
  inventory: Array<{ id: string; listing_instance_id: string; vin: string; observed_at: string | null; price: { comparableTotalCents: number | null; advertisedCents: number | null }; build: { year?: number; make?: string; model?: string; trim?: string }; stock: string | null }>;
  events: Array<{ id: string; vin: string; old_cents: number; new_cents: number; classification: string; window_to: string; listing_instance_id: string }>;
  runs: Array<{ status: string; reason: string | null; started_at: string; completed_at: string | null; row_count: number | null; skipped: number | null; pages: number | null }>;
}

export function CompetitorProfile({ caps }: { caps: StaffCapabilities }) {
  const { dealerId = "" } = useParams<{ dealerId: string }>();
  const id = decodeURIComponent(dealerId);
  const nav = useNavigate();
  const [tab, setTab] = useState<"inventory" | "changes" | "health">("inventory");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const q = useAutospyQuery<ProfileResponse>("dealer_profile", { dealerId: id });
  const setState = useAutospyMutation("member_set_state", ["dealer_profile", "overview", "watchlist_get"]);
  if (q.isPending) return <SpyPage><p className="text-[15px] text-adm-muted">Loading competitor...</p></SpyPage>;
  if (q.isError || !q.data) return <SpyPage><SpyHeader caps={caps} title="Competitor" tabs={false} /><Banner tone="warning">This competitor is not on your watchlist.</Banner></SpyPage>;
  const { member: m, inventory, events, runs } = q.data;
  const d = m.autospy_directory ?? {};
  const today = new Date().toISOString().slice(0, 10);
  const dropsToday = events.filter((e) => e.classification === "price_decrease" && e.window_to.slice(0, 10) === today).length;
  const lastChange = new Map<string, ProfileResponse["events"][number]>();
  for (const e of events) if (!lastChange.has(e.listing_instance_id)) lastChange.set(e.listing_instance_id, e);
  const latest = runs[0];

  return (
    <SpyPage>
      <nav aria-label="Breadcrumb" className="text-[17px]">
        <ol className="flex items-center gap-2"><li><Link to="/autospy/competitors" className="font-medium text-adm-primary underline">Competitors</Link></li><li aria-hidden="true" className="text-adm-muted">/</li><li aria-current="page">{d.name}</li></ol>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[32px] font-bold leading-[40px] sm:text-[40px] sm:leading-[48px]">{d.name ?? "Dealership"}</h1>
          <span className={cn("inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[17px] font-semibold", MEMBER_STATE[m.state].cls)}><SpyIcon name="radar" size={20} />{MEMBER_STATE[m.state].label}</span>
        </div>
        {caps.canManageCompetitors && (
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={setState.isPending} onClick={() => setState.mutate({ dealerId: id, state: m.state === "paused" ? "active" : "paused" })}
              className="inline-flex min-h-[52px] items-center gap-2 rounded-xl border border-adm-border bg-adm-surface px-5 text-[17px] font-medium hover:bg-adm-workspace">
              <SpyIcon name={m.state === "paused" ? "play" : "pause"} size={20} /> {m.state === "paused" ? "Resume monitoring" : "Pause monitoring"}
            </button>
            <button type="button" onClick={() => setConfirmRemove(true)} className="inline-flex min-h-[52px] items-center gap-2 rounded-xl border border-adm-border bg-adm-surface px-5 text-[17px] font-medium hover:bg-adm-workspace">
              <SpyIcon name="close" size={20} /> Remove competitor
            </button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[17px]">
        <span className="flex items-center gap-2"><SpyIcon name="dealership" size={20} /> OEM: <b>{(d.franchises ?? []).join(", ") || "Not reported"}</b></span>
        <span className="flex items-center gap-2"><SpyIcon name="pin" size={20} /> Location: <b>{[d.city, d.state].filter(Boolean).join(", ") || "Not reported"}</b></span>
        {d.domain && <span className="flex items-center gap-2"><SpyIcon name="external" size={20} /> {d.domain}</span>}
      </div>
      {confirmRemove && (
        <Banner tone="warning" action={
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirmRemove(false)} className="min-h-[44px] rounded-lg px-4 font-semibold">Keep</button>
            <button type="button" onClick={() => setState.mutate({ dealerId: id, state: "removed" }, { onSuccess: () => nav("/autospy/competitors") })} className="min-h-[44px] rounded-lg bg-adm-danger px-4 font-semibold text-white">Remove</button>
          </div>
        }>Remove {d.name}? Collection and alerts stop for this store. Past reports keep their data.</Banner>
      )}

      <div className="flex flex-wrap items-center gap-3" role="tablist" aria-label="Competitor views">
        {([["inventory", "New inventory"], ["changes", "Price changes"], ["health", "Collection status"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn("min-h-[48px] rounded-xl border px-6 text-[18px] font-semibold", tab === k ? "border-adm-primary bg-adm-primary text-white" : "border-adm-border bg-[#F5F7FA] text-adm-ink hover:bg-adm-workspace")}>
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <SpyStat label="New listings" value={inventory.length} tone="info" />
        <SpyStat label="Price drops today" value={dropsToday} tone="success" />
        <SpyStat label="Changes, last 100" value={events.length} tone="warning" />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="overflow-x-auto rounded-xl border border-adm-border bg-adm-surface">
          {tab === "health" ? (
            <table className="w-full min-w-[640px] text-left">
              <caption className="sr-only">Collection runs</caption>
              <thead className="bg-[#F5F7FA] text-[16px]"><tr><th scope="col" className="px-4 py-3">Started</th><th scope="col" className="px-4 py-3">Result</th><th scope="col" className="px-4 py-3">Listings</th><th scope="col" className="px-4 py-3">Reason</th></tr></thead>
              <tbody>{runs.map((r, i) => <tr key={i} className="border-t border-adm-border text-[15px]"><td className="px-4 py-3">{fmtDateTime(r.started_at)}</td><td className="px-4 py-3 font-semibold">{RUN_LABEL[r.status] ?? r.status}</td><td className="px-4 py-3 tabular-nums">{r.row_count ?? "—"}</td><td className="px-4 py-3 text-adm-muted">{r.reason ?? "—"}</td></tr>)}</tbody>
            </table>
          ) : tab === "changes" ? (
            events.length === 0 ? <p className="p-5 text-[15px] text-adm-muted">No price changes observed yet.</p> : (
              <table className="w-full min-w-[640px] text-left">
                <caption className="sr-only">Observed price changes</caption>
                <thead className="bg-[#F5F7FA] text-[16px]"><tr><th scope="col" className="px-4 py-3">VIN</th><th scope="col" className="px-4 py-3">Previous</th><th scope="col" className="px-4 py-3">Current</th><th scope="col" className="px-4 py-3">Observed</th><th scope="col" className="px-4 py-3"><span className="sr-only">Open</span></th></tr></thead>
                <tbody>{events.map((e) => <tr key={e.id} className="border-t border-adm-border text-[16px]"><td className="px-4 py-3">{shortVin(e.vin)}</td><td className="px-4 py-3 font-bold tabular-nums">{formatCents(e.old_cents)}</td><td className="px-4 py-3 font-bold tabular-nums">{formatCents(e.new_cents)}</td><td className="px-4 py-3">{fmtDateTime(e.window_to)}</td><td className="px-4 py-3"><Link className="font-semibold text-adm-primary underline" to={`/autospy/changes/${encodeURIComponent(e.id)}`}>View change</Link></td></tr>)}</tbody>
              </table>
            )
          ) : inventory.length === 0 ? (
            <p className="p-5 text-[15px] text-adm-muted">{m.state === "pending" ? "The first observation will set the baseline." : "No new vehicles observed."}</p>
          ) : (
            <table className="w-full min-w-[720px] text-left">
              <caption className="sr-only">Competitor new inventory</caption>
              <thead className="bg-[#F5F7FA] text-[17px]"><tr><th scope="col" className="px-4 py-3 font-medium">Vehicle + stock/VIN</th><th scope="col" className="px-4 py-3 font-medium">Price</th><th scope="col" className="px-4 py-3 font-medium">Change</th><th scope="col" className="px-4 py-3 font-medium">Observed</th></tr></thead>
              <tbody>
                {inventory.map((o) => {
                  const ch = lastChange.get(o.listing_instance_id);
                  return (
                    <tr key={o.id} className="border-t border-adm-border">
                      <td className="px-4 py-3"><div className="flex items-center gap-3"><span className="inline-flex h-[58px] w-[100px] shrink-0 items-center justify-center rounded-md bg-[#EEF1F5]"><SpyIcon name="car" size={24} /></span><div><span className="block text-[17px] font-bold uppercase leading-[22px]">{[o.build.year, o.build.make, o.build.model, o.build.trim].filter(Boolean).join(" ")}</span><span className="text-[15px] text-adm-muted">{o.stock ?? "—"} / {shortVin(o.vin)}</span></div></div></td>
                      <td className="px-4 py-3 text-[20px] font-bold tabular-nums">{formatCents(o.price.comparableTotalCents ?? o.price.advertisedCents)}</td>
                      <td className="px-4 py-3">{ch && ch.classification === "price_decrease" ? <DropChip cents={ch.old_cents - ch.new_cents} /> : <span className="rounded-md bg-[#EEF1F5] px-3 py-1 text-[15px]">No change</span>}</td>
                      <td className="px-4 py-3 text-[16px]">{fmtDateTime(o.observed_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <SpyCard className="self-start">
          <div className="flex items-start gap-3">
            <SpyIcon name="layers" size={32} />
            <div>
              <h2 className="text-[22px] font-bold">Latest collection</h2>
              {latest ? <span className={cn("mt-1 inline-flex items-center gap-2 rounded-lg px-3 py-1 text-[17px] font-semibold", latest.status === "fresh" ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#FDF0D5] text-[#7A3E00]")}><SpyIcon name={latest.status === "fresh" ? "check" : "alert"} size={20} />{RUN_LABEL[latest.status] ?? latest.status}</span> : <p className="text-[15px] text-adm-muted">Not yet run</p>}
            </div>
          </div>
          <dl className="mt-4 flex flex-col gap-3 border-t border-adm-border pt-4 text-[17px]">
            <div className="flex items-center gap-3"><SpyIcon name="calendar" size={20} /><dt>Started:</dt><dd>{fmtDateTime(latest?.started_at)}</dd></div>
            <div className="flex items-center gap-3"><SpyIcon name="down" size={20} /><dt>Retrieved:</dt><dd>{fmtDateTime(latest?.completed_at)}</dd></div>
            <div className="flex items-center gap-3"><SpyIcon name="check" size={20} /><dt>Baseline established:</dt><dd>{m.baseline_at ? fmtDateTime(m.baseline_at) : "Pending"}</dd></div>
          </dl>
          <p className="mt-4 flex items-center gap-2 border-t border-adm-border pt-4 text-[15px] italic text-adm-muted"><SpyIcon name="info" size={20} /> Listing removed does not mean sold.</p>
        </SpyCard>
      </div>
    </SpyPage>
  );
}


interface WatchlistGet {
  watchlist: { status: string; origin_kind: string; origin_zip: string | null; radius_miles: number; version: number } | null;
  members: MemberRow[];
  capacity?: unknown;
}
const SAVE_MSG: Record<string, string> = {
  ...CAPACITY_MESSAGES,
  version_conflict: "Someone else changed this watchlist. Reload to see their changes, then edit again.",
  dealer_own_group: "Stores in your own dealer group cannot be competitors.",
  dealer_own_rooftop: "Your own store cannot be one of its competitors.",
  dealer_wrong_oem: "One of the dealerships does not hold this franchise.",
  dealer_unsupported: "One of the dealerships is unsupported and cannot be added.",
  unknown_dealer: "One of the dealerships is no longer in the directory. Search again.",
  too_many_dealers: "Choose 25 dealerships or fewer.",
};

export function ManageCompetitors({ caps }: { caps: StaffCapabilities }) {
  const nav = useNavigate();
  const { currentStore, tenant } = useTenant();
  const storeName = currentStore?.name ?? tenant?.name ?? "This store";
  const wl = useAutospyQuery<WatchlistGet>("watchlist_get");
  const save = useAutospyMutation<{ version?: number }>("watchlist_save", ["watchlist_get", "overview"]);
  const [oem, setOem] = useState(caps.oems[0] ?? "");
  const [picked, setPicked] = useState<Map<string, Picked> | null>(null);
  const [search, setSearch] = useState<SearchParams | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "saved" | "error"; text?: string }>({ kind: "idle" });
  useEffect(() => {
    if (!wl.data || picked) return;
    setPicked(picksFromMembers(wl.data.members));
    const w = wl.data.watchlist;
    setSearch({ origin: w?.origin_kind === "zip" ? "zip" : "dealership", zip: w?.origin_zip ?? undefined, radiusMiles: w?.radius_miles ?? 50, sort: "distance" });
  }, [wl.data, picked]);
  const savedIds = new Set(picksFromMembers(wl.data?.members ?? []).keys());
  const dirty = !!picked && (picked.size !== savedIds.size || [...picked.keys()].some((id) => !savedIds.has(id)));

  const doSave = async () => {
    if (!picked || !search) return;
    setState({ kind: "idle" });
    try {
      await save.mutateAsync({ oem, origin: search.origin, zip: search.zip, radiusMiles: search.radiusMiles, dealerIds: [...picked.keys()], expectedVersion: wl.data?.watchlist?.version });
      const fresh = await wl.refetch();
      if (fresh.data) setPicked(picksFromMembers(fresh.data.members));
      setState({ kind: "saved", text: "Changes saved. New dealerships start as pending until their first observation." });
    } catch (e) {
      const code = e instanceof AutospyError ? e.code : "request_failed";
      setState({ kind: "error", text: SAVE_MSG[code] ?? "Changes were not saved. Nothing was changed. Try again." });
    }
  };

  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Competitors" title="Manage your competitors" description="Search your market, click a dealership on the map, and add it to your watchlist." />
      {state.kind === "saved" && <p role="status" className="rounded-xl border border-[#BFE5CB] bg-[#E7F6EC] px-4 py-3 text-[15px] font-semibold text-[#166534]">{state.text}</p>}
      {state.kind === "error" && <Banner tone="warning" action={<button type="button" onClick={doSave} className="min-h-[44px] rounded-lg border border-[#B45309] px-4 text-[15px] font-semibold">Retry</button>}>{state.text}</Banner>}
      {capacityLine(wl.data?.capacity) && <p className="flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} /> {capacityLine(wl.data?.capacity)}</p>}
      {wl.isError ? <Banner tone="warning">The watchlist could not be loaded.</Banner> : !picked || !search ? <p className="text-[15px] text-adm-muted">Loading watchlist…</p> : (
        <CompetitorFinder
          oems={caps.oems}
          oem={oem}
          onOem={setOem}
          storeName={storeName}
          initial={search}
          picked={picked}
          setPicked={(fn) => { setPicked((p) => fn(p ?? new Map())); setState({ kind: "idle" }); }}
          onSearch={setSearch}
          footer={<>
            <button type="button" onClick={() => { setPicked(picksFromMembers(wl.data?.members ?? [])); nav("/autospy/competitors"); }} className="inline-flex min-h-[48px] items-center rounded-xl border border-adm-primary bg-white px-6 text-[16px] font-semibold text-adm-primary">Cancel</button>
            <button type="button" onClick={doSave} disabled={!dirty || save.isPending} className="inline-flex min-h-[48px] items-center rounded-xl bg-adm-primary px-6 text-[16px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-50">{save.isPending ? "Saving…" : "Save changes"}</button>
          </>}
        />
      )}
    </SpyPage>
  );
}
