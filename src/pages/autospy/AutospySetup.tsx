import { useEffect, useState } from "react";
import { CAPACITY_MESSAGES, capacityLine } from "@/lib/autospy/competitorCapacity";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import type { MonitoringSettings } from "@/lib/autospy/settings";
import { AutospyError, useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { useTenant } from "@/contexts/TenantContext";
import { SpyArtwork, SpyIcon, type AutospyIconName } from "@/components/autospy/NativeAsset";
import { Banner, SpyCard, SpyHeader, SpyPage } from "@/components/autospy/ui";
import { MonitoringForm, defaultsFrom } from "./MonitoringForm";
import { CompetitorFinder, picksFromMembers, type Picked, type SearchParams } from "@/components/autospy/CompetitorFinder";
import { MEMBER_STATE, type MemberRow } from "./AutospyCompetitors";

// The five canonical setup stages. Plan choice is outside the wizard, and
// starting monitoring takes no payment.
const STEPS = ["Dealership and OEM", "Find competitors", "Review watchlist", "Monitoring & recipients", "Confirm & start"] as const;


interface WatchlistResponse {
  watchlist: { id: string; status: string; oem: string; origin_kind: string; origin_zip: string | null; radius_miles: number; same_brand_only: boolean; hide_own_group: boolean; version: number } | null;
  members: MemberRow[];
  settings: MonitoringSettings;
  capacity?: unknown;
}

const SAVE_ERR: Record<string, string> = {
  ...CAPACITY_MESSAGES,
  cannot_watch_own_rooftop: "Your own store cannot be one of its competitors.",
  dealer_own_rooftop: "Your own store cannot be one of its competitors.",
  dealer_own_group: "Stores in your own dealer group cannot be competitors.",
  dealer_wrong_oem: "One of the dealerships does not hold this franchise.",
  dealer_unsupported: "One of the dealerships is unsupported and cannot be added.",
  too_many_dealers: "Choose 25 dealerships or fewer.",
  unknown_dealer: "One of the dealerships is no longer in the directory. Search again.",
  version_conflict: "Someone else changed this watchlist. Reload to continue.",
  no_dealers_selected: "Choose at least one competitor first.",
};

function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-label="Setup progress">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < step;
        const cur = n === step;
        return (
          <li key={label} className="flex items-center gap-3" aria-current={cur ? "step" : undefined}>
            <span className={cn("inline-flex h-9 w-9 items-center justify-center rounded-full text-[17px] font-bold", done ? "bg-[#DCE7FC]" : cur ? "bg-adm-primary text-white" : "border-2 border-adm-border text-adm-muted")}>
              {done ? <SpyIcon name="check" size={20} /> : n}
            </span>
            <span className={cn("text-[16px]", cur ? "font-bold text-adm-primary" : "text-adm-ink")}>{label}</span>
            {n < STEPS.length && <span aria-hidden="true" className="hidden h-px w-8 bg-adm-border xl:block" />}
          </li>
        );
      })}
    </ol>
  );
}

const Primary = ({ children, onClick, disabled, icon }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; icon?: AutospyIconName }) => (
  <button type="button" onClick={onClick} disabled={disabled} className="inline-flex min-h-[52px] items-center justify-center gap-3 rounded-xl bg-adm-primary px-7 text-[18px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-60">
    {icon && <SpyIcon name={icon} size={20} />}{children}
  </button>
);
const Secondary = ({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) => (
  <button type="button" onClick={onClick} disabled={disabled} className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-adm-border bg-adm-surface px-6 text-[18px] font-semibold text-adm-ink hover:bg-adm-workspace disabled:opacity-60">
    {children}
  </button>
);

export default function AutospySetup({ caps }: { caps: StaffCapabilities }) {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const step = Math.min(5, Math.max(1, Number(sp.get("step")) || 1));
  const go = (n: number) => { const next = new URLSearchParams(sp); next.set("step", String(n)); setSp(next); window.scrollTo?.(0, 0); };
  const { currentStore, tenant } = useTenant();
  const storeName = currentStore?.name ?? tenant?.name ?? "This store";

  const wl = useAutospyQuery<WatchlistResponse>("watchlist_get");
  const [oem, setOem] = useState(caps.oems[0] ?? "");
  const [searchParams, setSearchParams] = useState<SearchParams>({ origin: "dealership", radiusMiles: 50, sort: "distance" });
  const [picked, setPicked] = useState<Map<string, Picked>>(new Map());
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!wl.data) return;
    const w = wl.data.watchlist;
    if (w) setSearchParams({ origin: w.origin_kind === "zip" ? "zip" : "dealership", zip: w.origin_zip ?? undefined, radiusMiles: w.radius_miles, sort: "distance" });
    setPicked((p) => (p.size ? p : picksFromMembers(wl.data!.members)));
  }, [wl.data]);

  const save = useAutospyMutation("watchlist_save", ["watchlist_get", "overview"]);
  const activate = useAutospyMutation("watchlist_activate", ["watchlist_get", "overview", "capabilities"]);
  const ov = useAutospyQuery<{ dealers: MemberRow[] }>("overview", {}, step === 5);

  const persist = async (next: number) => {
    setErr(null);
    try {
      await save.mutateAsync({ oem, origin: searchParams.origin, zip: searchParams.zip, radiusMiles: searchParams.radiusMiles, dealerIds: [...picked.keys()], expectedVersion: wl.data?.watchlist?.version ?? undefined });
      go(next);
    } catch (e) {
      setErr(SAVE_ERR[(e as AutospyError).code] ?? "The watchlist could not be saved. Nothing was changed.");
    }
  };
  const settings = defaultsFrom(wl.data?.settings);
  const active = wl.data?.watchlist?.status === "active";

  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Setup" tabs={false}
        title={step === 2 ? "Find same-OEM competitors" : "auto(SPY) Setup"}
        description={step === 2 ? "Search your market, click a dealership on the map, and add it to your watchlist." : "Choose dealerships to monitor for competitive pricing on new vehicles."} />
      <Stepper step={step} />
      {err && <Banner tone="warning">{err}</Banner>}
      {step >= 2 && capacityLine(wl.data?.capacity) && <p className="flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} /> {capacityLine(wl.data?.capacity)}</p>}

      {step === 1 && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <SpyCard title="Your dealership and OEM">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-4 rounded-xl border border-adm-border p-4">
                <span className="inline-flex h-14 w-14 items-center justify-center rounded-xl bg-[#EEF3FD]"><SpyIcon name="dealership" size={32} /></span>
                <div><p className="text-[14px] text-adm-muted">Home dealership</p><p className="text-[20px] font-bold">{storeName}</p><p className="text-[14px] text-adm-muted">Distances are measured from this store unless you search from a ZIP code.</p></div>
              </div>
              <label className="flex flex-col gap-2 text-[17px] font-bold">Franchise (OEM)
                <select value={oem} onChange={(e) => setOem(e.target.value)} className="h-[52px] max-w-[360px] rounded-lg border border-adm-border bg-adm-surface px-4 text-[17px] font-medium">
                  {caps.oems.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                <span className="text-[14px] font-normal text-adm-muted">Only franchises your auto(SPY) subscription covers for this store are listed.</span>
              </label>
            </div>
          </SpyCard>
          <SpyCard title="What auto(SPY) watches">
            <ul className="flex flex-col gap-3 text-[15px]">
              <li className="flex gap-3"><SpyIcon name="car" size={20} /> New vehicles only</li>
              <li className="flex gap-3"><SpyIcon name="dealership" size={20} /> Only the dealerships you choose</li>
              <li className="flex gap-3"><SpyIcon name="shield" size={20} /> Never changes your prices</li>
              <li className="flex gap-3"><SpyIcon name="lock" size={20} /> Staff only, never on customer pages</li>
            </ul>
          </SpyCard>
          <div className="flex justify-end lg:col-span-2"><Primary onClick={() => go(2)} disabled={!oem}>Find competitors</Primary></div>
        </div>
      )}

      {step === 2 && wl.data && (
        <CompetitorFinder
          oems={caps.oems}
          oem={oem}
          onOem={setOem}
          storeName={storeName}
          initial={searchParams}
          picked={picked}
          setPicked={setPicked}
          onSearch={setSearchParams}
          footer={<><Secondary onClick={() => go(1)}>Back</Secondary><Primary disabled={picked.size === 0 || save.isPending} onClick={() => persist(3)}>{save.isPending ? "Saving…" : "Review selections"}</Primary></>}
        />
      )}

      {step === 3 && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="flex flex-col gap-4">
            <h2 className="text-[30px] font-bold leading-[38px]">Your competitor watchlist</h2>
            <p className="-mt-2 text-[17px] text-adm-muted">You control which dealers auto(SPY) monitors.</p>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[22px] font-bold">{picked.size} dealership{picked.size === 1 ? "" : "s"}</span>
              <button type="button" onClick={() => go(2)} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-adm-primary px-4 text-[16px] font-semibold text-white"><SpyIcon name="plus" size={20} /> Add dealerships</button>
              <button type="button" onClick={() => go(2)} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-adm-primary px-4 text-[16px] font-semibold text-adm-primary"><SpyIcon name="radius" size={20} /> Change search radius</button>
            </div>
            {picked.size === 0 ? <Banner tone="warning">No dealerships selected. Add at least one to continue.</Banner> : (
              <ul className="flex flex-col gap-3">
                {(wl.data?.members ?? []).filter((m) => picked.has(m.dealer_id)).map((m) => {
                  const d = m.autospy_directory ?? {};
                  return (
                    <li key={m.dealer_id} className="flex items-center gap-4 rounded-xl border border-adm-border bg-adm-surface p-4">
                      <span className="inline-flex h-[72px] w-[110px] shrink-0 items-center justify-center rounded-lg bg-[#EEF3FD]"><SpyIcon name="dealership" size={48} /></span>
                      <div className="min-w-0 flex-1"><p className="text-[22px] font-bold">{d.name}</p><p className="text-[17px] text-adm-muted">{(d.franchises ?? []).join(", ")}</p></div>
                      <div className="hidden border-l border-adm-border pl-5 sm:block"><p className="text-[15px]">Status</p><span className={cn("rounded-md px-2 py-0.5 text-[15px] font-semibold", MEMBER_STATE[m.state].cls)}>{MEMBER_STATE[m.state].label}</span></div>
                      <div className="hidden items-center gap-2 border-l border-adm-border pl-5 text-[20px] font-bold md:flex"><SpyIcon name="pin" size={20} />{[d.city, d.state].filter(Boolean).join(", ") || "—"}</div>
                      <button type="button" aria-label={`Remove ${d.name}`} onClick={() => setPicked((p) => { const n = new Map(p); n.delete(m.dealer_id); return n; })} className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-adm-border hover:bg-adm-workspace"><SpyIcon name="close" size={20} /></button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="flex items-center gap-2 rounded-lg border border-adm-border bg-[#F5F7FA] px-4 py-2.5 text-[15px]"><SpyIcon name="info" size={20} /> Changing your watchlist starts a baseline for newly added dealerships. It does not create historical price-drop alerts.</p>
            <div className="flex justify-between gap-3"><Secondary onClick={() => go(2)}>Back</Secondary><Primary disabled={picked.size === 0 || save.isPending} onClick={() => persist(4)}>Set monitoring and alerts</Primary></div>
          </div>
          <SpyCard title="Summary" className="self-start">
            <dl className="flex flex-col divide-y divide-adm-border text-[17px]">
              {[["dealership", "Home", storeName], ["car", "OEM", oem], ["radius", "Search radius", `${searchParams.radiusMiles} miles`], ["layers", "Report coverage", "Selected dealers only"], ["car", "Inventory", "New vehicles"]].map(([icon, k, v]) => (
                <div key={k} className="flex items-center justify-between gap-3 py-2.5"><dt className="flex items-center gap-3"><SpyIcon name={icon as AutospyIconName} size={20} />{k}</dt><dd className="text-right font-bold">{v}</dd></div>
              ))}
            </dl>
          </SpyCard>
        </div>
      )}

      {step === 4 && wl.data && (
        <MonitoringForm caps={caps} initial={settings} version={wl.data.watchlist?.version ?? 0} footer={(saveSettings, _dirty, saving) => (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-adm-border pt-4">
            <p className="flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} /> Report includes the latest available source observations. An overnight check may return older data.</p>
            <div className="flex gap-3"><Secondary onClick={() => go(3)}>Back</Secondary><Primary disabled={saving} onClick={async () => { if (await saveSettings()) go(5); }}>Review and activate</Primary></div>
          </div>
        )} />
      )}

      {step === 5 && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_460px]">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3"><span className="rounded-lg bg-[#DCE7FC] px-3 py-1 text-[17px] font-semibold text-adm-primary">Step 5 of 5</span><h2 className="text-[30px] font-bold">{active ? "Monitoring is on" : "Ready to start your watchlist"}</h2></div>
            {[
              { icon: "car" as const, k: "Dealership / OEM", v: `${storeName} / ${oem}` },
              { icon: "car" as const, k: `${picked.size} chosen competitor${picked.size === 1 ? "" : "s"}`, v: [...picked.values()].map((p) => p.name).join(", ") || "None" },
              { icon: "calendar" as const, k: "Daily briefing", v: `${settings.deliveryLocalTime} ${settings.timezone}`, sub: `${settings.channels.map((c) => (c === "email" ? "email" : "in-app")).join(" and ")} | Minimum drop: ${settings.thresholdCents ? `$${(settings.thresholdCents / 100).toLocaleString()}` : "any"}` },
            ].map((r) => (
              <div key={r.k} className="flex items-center gap-4 rounded-xl border border-adm-border bg-adm-surface p-4">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#15803D]"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 7" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
                <span className="inline-flex h-14 w-14 items-center justify-center rounded-xl bg-[#EEF3FD]"><SpyIcon name={r.icon} size={32} /></span>
                <div className="min-w-0"><p className="text-[15px] text-adm-muted">{r.k}</p><p className="text-[22px] font-bold leading-[28px]">{r.v}</p>{r.sub && <p className="text-[16px]">{r.sub}</p>}</div>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-4 rounded-xl bg-[#EEF3FD] px-5 py-3">
              <span className="flex items-center gap-2 text-[20px] font-semibold"><SpyIcon name="report" size={24} /> Plan: <span className="text-adm-primary">{caps.plan === "autospy_premium" ? "auto(SPY) Premium" : "auto(SPY)"}</span></span>
              <ul className="text-[15px]"><li>Your subscription is already active for this store and OEM.</li><li>Starting monitoring takes no payment.</li></ul>
            </div>
            {!active ? (
              <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <Primary icon="play" disabled={activate.isPending || picked.size === 0} onClick={() => activate.mutate({ oem }, { onError: (e) => setErr(SAVE_ERR[(e as AutospyError).code] ?? "Monitoring could not start. Nothing was changed.") })}>Start monitoring</Primary>
                <Secondary onClick={() => go(1)}>Edit setup</Secondary>
              </div>
            ) : (
              <div className="flex gap-3"><Primary onClick={() => nav("/autospy")}>Go to overview</Primary><Link to="/autospy/competitors" className="inline-flex min-h-[52px] items-center rounded-xl border border-adm-border px-6 text-[18px] font-semibold">Manage competitors</Link></div>
            )}
            <SpyCard title="What happens next">
              <ol className="grid gap-4 sm:grid-cols-3">
                {["Initial collection establishes your baseline", "Next fresh observation identifies changes", "Morning report shows price drops and affected inventory"].map((t, i) => (
                  <li key={t} className="flex items-start gap-3"><span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#DCE7FC] text-[20px] font-bold text-adm-primary">{i + 1}</span><span className="text-[16px] font-medium">{t}</span></li>
                ))}
              </ol>
            </SpyCard>
          </div>
          <SpyCard className="self-start">
            <h2 className="text-[22px] font-bold">Baseline</h2>
            {!active ? <p className="mt-1 text-[15px] text-adm-muted">After you start, each dealership's first observation sets its baseline. Inventory work carries on as normal.</p> : (() => {
              const ds = ov.data?.dealers ?? [];
              const done = ds.filter((d) => d.baseline_at).length;
              return (
                <>
                  <div className="mt-3 flex items-center gap-3 rounded-xl bg-[#EEF3FD] p-4"><SpyIcon name="refresh" size={32} /><div><p className="text-[20px] font-bold">{done === ds.length && ds.length ? "Baseline complete" : "Baseline in progress"}</p><p className="text-[16px]">{done} of {ds.length} dealerships collected</p></div></div>
                  <ul className="mt-3 divide-y divide-adm-border rounded-xl border border-adm-border">
                    {ds.map((d) => (
                      <li key={d.dealer_id} className="flex items-center justify-between gap-3 px-3 py-2.5"><span className="flex items-center gap-3 text-[16px] font-semibold"><SpyIcon name="car" size={24} />{d.autospy_directory?.name}</span>
                        <span className={cn("rounded-md px-2 py-0.5 text-[15px] font-semibold", d.baseline_at ? "bg-[#DCE7FC] text-adm-primary" : d.lastRun?.status === "failed" ? "bg-[#FDE2E1] text-adm-danger" : "bg-[#FDF0D5] text-[#7A3E00]")}>{d.baseline_at ? "Collected" : d.lastRun?.status === "failed" ? "Failed, will retry" : "Awaiting fresh data"}</span></li>
                    ))}
                  </ul>
                </>
              );
            })()}
            <p className="mt-4 flex items-center gap-2 text-[15px] font-medium"><SpyIcon name="info" size={20} /> No price-drop alerts are generated from an initial baseline.</p>
          </SpyCard>
        </div>
      )}
    </SpyPage>
  );
}
