import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { RADIUS_PRESETS, isValidZip, type DirectoryResult } from "@/lib/autospy/directory";
import type { MonitoringSettings } from "@/lib/autospy/settings";
import { AutospyError, useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { useTenant } from "@/contexts/TenantContext";
import { SpyArtwork, SpyIcon, type AutospyIconName } from "@/components/autospy/NativeAsset";
import { Banner, SpyCard, SpyHeader, SpyPage } from "@/components/autospy/ui";
import { MonitoringForm, defaultsFrom } from "./MonitoringForm";
import { MEMBER_STATE, type MemberRow } from "./AutospyCompetitors";

// The five canonical setup stages. Plan choice is outside the wizard, and
// starting monitoring takes no payment.
const STEPS = ["Dealership and OEM", "Find competitors", "Review watchlist", "Monitoring and recipients", "Confirm and start"] as const;

interface WatchlistResponse {
  watchlist: { id: string; status: string; oem: string; origin_kind: string; origin_zip: string | null; radius_miles: number; same_brand_only: boolean; hide_own_group: boolean; version: number } | null;
  members: MemberRow[];
  settings: MonitoringSettings;
}
interface SearchResponse { state: "ok" | "no_results" | "geocode_unavailable" | "directory_unavailable"; radiusMiles?: number; results: DirectoryResult[] }

const SAVE_ERR: Record<string, string> = {
  cannot_watch_own_rooftop: "Your own store cannot be one of its competitors.",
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

function DealerDrawer({ dealer, selected, onToggle, onClose }: { dealer: DirectoryResult; selected: boolean; onToggle: () => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-40 bg-[#0D213A]/30" aria-hidden="true" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={dealer.name} className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-[420px] flex-col bg-adm-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-adm-border px-5 py-4">
          <h2 className="text-[20px] font-bold">{dealer.name}</h2>
          <button type="button" autoFocus onClick={onClose} aria-label="Back to results" className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-adm-workspace"><SpyIcon name="close" size={20} /></button>
        </div>
        <dl className="flex flex-col gap-3 p-5 text-[15px]">
          <div><dt className="text-adm-muted">Address</dt><dd className="font-semibold">{[dealer.address, dealer.city, dealer.state, dealer.zip].filter(Boolean).join(", ") || "Not reported"}</dd></div>
          <div><dt className="text-adm-muted">Franchise</dt><dd className="font-semibold">{dealer.franchises.join(", ") || "Not reported"}</dd></div>
          <div><dt className="text-adm-muted">Website</dt><dd className="font-semibold">{dealer.domain ?? "Not reported"}</dd></div>
          <div><dt className="text-adm-muted">Straight-line distance</dt><dd className="font-semibold">{dealer.distanceMiles.toFixed(1)} miles</dd></div>
          <div><dt className="text-adm-muted">Data coverage</dt><dd className="font-semibold">{dealer.coverage === "available" ? "Inventory available" : dealer.coverage === "pending" ? "Coverage needs verification" : "Coverage unavailable"}</dd></div>
        </dl>
        <p className="px-5 text-[13px] text-adm-muted">Inventory size is shown after the first observation, not estimated here.</p>
        <div className="mt-auto flex gap-2 border-t border-adm-border p-4">
          <button type="button" onClick={onToggle} disabled={dealer.coverage === "unavailable" && !selected} className={cn("min-h-[44px] flex-1 rounded-lg text-[15px] font-semibold", selected ? "border border-adm-border" : "bg-adm-primary text-white disabled:opacity-60")}>
            {selected ? "Remove from watchlist" : "Add to watchlist"}
          </button>
        </div>
      </div>
    </>
  );
}

export default function AutospySetup({ caps }: { caps: StaffCapabilities }) {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const step = Math.min(5, Math.max(1, Number(sp.get("step")) || 1));
  const go = (n: number) => { const next = new URLSearchParams(sp); next.set("step", String(n)); setSp(next); window.scrollTo?.(0, 0); };
  const { currentStore, tenant } = useTenant();
  const storeName = currentStore?.name ?? tenant?.name ?? "This store";

  const wl = useAutospyQuery<WatchlistResponse>("watchlist_get");
  const [oem, setOem] = useState(caps.oems[0] ?? "");
  const [origin, setOrigin] = useState<"dealership" | "zip">("dealership");
  const [zip, setZip] = useState("");
  const [radius, setRadius] = useState(50);
  const [sort, setSort] = useState<"distance" | "name">("distance");
  const [submitted, setSubmitted] = useState<{ origin: string; zip?: string; radiusMiles: number; sort: string } | null>(null);
  const [picked, setPicked] = useState<Map<string, { name: string; franchises: string[]; distanceMiles: number | null; coverage: string }>>(new Map());
  const [preview, setPreview] = useState<DirectoryResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!wl.data) return;
    const w = wl.data.watchlist;
    if (w) {
      setOrigin(w.origin_kind === "zip" ? "zip" : "dealership");
      setZip(w.origin_zip ?? "");
      setRadius(w.radius_miles);
      setSubmitted((s) => s ?? { origin: w.origin_kind, zip: w.origin_zip ?? undefined, radiusMiles: w.radius_miles, sort: "distance" });
    } else {
      setSubmitted((s) => s ?? { origin: "dealership", radiusMiles: 50, sort: "distance" });
    }
    setPicked((p) => (p.size ? p : new Map(wl.data!.members.map((m) => [m.dealer_id, { name: m.autospy_directory?.name ?? "Dealership", franchises: m.autospy_directory?.franchises ?? [], distanceMiles: null, coverage: m.autospy_directory?.coverage ?? "pending" }]))));
  }, [wl.data]);

  const search = useAutospyQuery<SearchResponse>("directory_search", { ...(submitted ?? {}), oem }, !!submitted && step === 2);
  const results = search.data?.results ?? [];
  const resultIds = useMemo(() => new Set(results.map((r) => r.id)), [results]);
  const outside = [...picked.keys()].filter((id) => search.data && !resultIds.has(id));
  const save = useAutospyMutation("watchlist_save", ["watchlist_get", "overview"]);
  const activate = useAutospyMutation("watchlist_activate", ["watchlist_get", "overview", "capabilities"]);
  const ov = useAutospyQuery<{ dealers: MemberRow[] }>("overview", {}, step === 5);

  const toggle = (d: DirectoryResult) => setPicked((p) => {
    const n = new Map(p);
    if (n.has(d.id)) n.delete(d.id); else n.set(d.id, { name: d.name, franchises: d.franchises, distanceMiles: d.distanceMiles, coverage: d.coverage });
    return n;
  });
  const persist = async (next: number) => {
    setErr(null);
    try {
      await save.mutateAsync({ oem, origin, zip: origin === "zip" ? zip : undefined, radiusMiles: radius, dealerIds: [...picked.keys()], expectedVersion: wl.data?.watchlist?.version ?? undefined });
      go(next);
    } catch (e) {
      setErr(SAVE_ERR[(e as AutospyError).code] ?? "The watchlist could not be saved. Nothing was changed.");
    }
  };
  const zipBad = origin === "zip" && zip.length > 0 && !isValidZip(zip);
  const settings = defaultsFrom(wl.data?.settings);
  const active = wl.data?.watchlist?.status === "active";

  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Setup" title="auto(SPY) Setup" description="Choose dealerships to monitor for competitive pricing on new vehicles." tabs={false} />
      <Stepper step={step} />
      {err && <Banner tone="warning">{err}</Banner>}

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

      {step === 2 && (
        <>
          <form className="flex flex-wrap items-end gap-3 rounded-xl border border-adm-border bg-adm-surface p-4" onSubmit={(e) => { e.preventDefault(); if (!zipBad) setSubmitted({ origin, zip: origin === "zip" ? zip : undefined, radiusMiles: radius, sort }); }}>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-[14px] font-semibold">Search from</legend>
              <div className="flex rounded-lg border border-adm-border p-1">
                {(["dealership", "zip"] as const).map((o) => (
                  <button key={o} type="button" aria-pressed={origin === o} onClick={() => setOrigin(o)} className={cn("min-h-[40px] rounded-md px-4 text-[15px] font-semibold", origin === o ? "bg-adm-primary text-white" : "")}>{o === "dealership" ? storeName : "ZIP code"}</button>
                ))}
              </div>
            </fieldset>
            {origin === "zip" && (
              <label className="flex flex-col gap-1 text-[14px] font-semibold">ZIP code
                <input value={zip} onChange={(e) => setZip(e.target.value.trim())} inputMode="numeric" maxLength={5} aria-invalid={zipBad} className={cn("h-12 w-[140px] rounded-lg border px-3 text-[17px]", zipBad ? "border-adm-danger" : "border-adm-border")} />
                {zipBad && <span className="text-[13px] text-adm-danger">Enter a 5-digit ZIP code.</span>}
              </label>
            )}
            <label className="flex flex-col gap-1 text-[14px] font-semibold">Radius (miles)
              <div className="flex items-center gap-2">
                <select value={RADIUS_PRESETS.includes(radius as never) ? radius : "custom"} onChange={(e) => e.target.value !== "custom" && setRadius(Number(e.target.value))} className="h-12 rounded-lg border border-adm-border bg-adm-surface px-3 text-[17px]">
                  {RADIUS_PRESETS.map((r) => <option key={r} value={r}>{r} miles</option>)}
                  <option value="custom">Custom</option>
                </select>
                <input type="number" min={1} max={100} value={radius} onChange={(e) => setRadius(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} aria-label="Radius in miles" className="h-12 w-[90px] rounded-lg border border-adm-border px-3 text-[17px]" />
              </div>
            </label>
            <span className="inline-flex h-12 items-center gap-2 rounded-lg border border-adm-border px-3 text-[16px]"><SpyIcon name="car" size={20} /> OEM: <b className="rounded-md bg-[#DCE7FC] px-2 py-0.5 text-adm-primary">{oem}</b></span>
            <button type="submit" disabled={zipBad} className="inline-flex h-12 items-center gap-2 rounded-lg bg-adm-primary px-5 text-[16px] font-semibold text-white disabled:opacity-60"><SpyIcon name="search" size={20} /> Search</button>
          </form>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[24px] font-bold">{search.isPending ? "Searching..." : `${results.length} dealership${results.length === 1 ? "" : "s"} found · ${picked.size} selected`}</h2>
                <label className="flex items-center gap-2 text-[16px]">Sort:
                  <select value={sort} onChange={(e) => { const v = e.target.value as "distance" | "name"; setSort(v); if (submitted) setSubmitted({ ...submitted, sort: v }); }} className="h-11 rounded-lg border border-adm-border bg-adm-surface px-3 text-[16px]">
                    <option value="distance">Distance</option><option value="name">Name</option>
                  </select>
                </label>
              </div>
              {search.data?.state === "geocode_unavailable" ? (
                <Banner tone="warning">Location lookup is not available for that ZIP code yet. Search from your dealership instead.</Banner>
              ) : search.data?.state === "directory_unavailable" ? (
                <Banner tone="warning">The dealership directory could not be read. Try again shortly.</Banner>
              ) : search.data?.state === "no_results" ? (
                <SpyCard className="flex flex-col items-center gap-3 py-8 text-center">
                  <SpyArtwork name="no-matches" />
                  <p className="text-[17px] font-semibold">No {oem} dealerships within {radius} miles.</p>
                  {radius < 100 && <button type="button" onClick={() => { const r = Math.min(100, radius * 2); setRadius(r); setSubmitted({ origin, zip: origin === "zip" ? zip : undefined, radiusMiles: r, sort }); }} className="min-h-[44px] rounded-lg border border-adm-primary px-4 font-semibold text-adm-primary">Expand to {Math.min(100, radius * 2)} miles</button>}
                </SpyCard>
              ) : (
                <ul className="flex flex-col gap-3">
                  {results.map((d) => {
                    const on = picked.has(d.id);
                    return (
                      <li key={d.id} className={cn("flex items-center gap-4 rounded-xl border bg-adm-surface p-4", on ? "border-adm-primary ring-1 ring-adm-primary" : "border-adm-border")}>
                        <input type="checkbox" checked={on} disabled={d.coverage === "unavailable" && !on} onChange={() => toggle(d)} aria-label={`Select ${d.name}`} className="h-7 w-7 shrink-0 accent-[#2454E6]" />
                        <span className="inline-flex h-[72px] w-[100px] shrink-0 items-center justify-center rounded-lg bg-[#EEF3FD]"><SpyIcon name="dealership" size={48} /></span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[21px] font-bold leading-[28px]">{d.name}</p>
                          <p className="flex items-center gap-1.5 text-[15px]"><SpyIcon name="pin" size={16} /> {d.distanceMiles.toFixed(0)} miles · {[d.city, d.state].filter(Boolean).join(", ") || "Location not reported"}</p>
                          <p className="flex items-center gap-1.5 text-[15px]"><SpyIcon name="dealership" size={16} /> {d.franchises.join(", ")}{d.domain ? ` · ${d.domain}` : ""}</p>
                          <span className={cn("mt-1.5 inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[15px] font-semibold", d.coverage === "available" ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#FDF0D5] text-[#7A3E00]")}>
                            <SpyIcon name={d.coverage === "available" ? "check" : "alert"} size={16} />
                            {d.coverage === "available" ? "Inventory available" : d.coverage === "pending" ? "Coverage needs verification" : "Coverage unavailable"}
                          </span>
                        </div>
                        <button type="button" onClick={() => setPreview(d)} className="inline-flex min-h-[44px] items-center rounded-lg border border-adm-primary px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected">View dealership</button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <SpyCard title="Your selections" className="self-start">
              {picked.size === 0 ? <p className="text-[15px] text-adm-muted">No dealerships selected yet.</p> : (
                <ul className="flex flex-col gap-2">
                  {[...picked].map(([id, p]) => (
                    <li key={id} className="flex items-center justify-between gap-2 rounded-lg border border-adm-border px-3 py-2">
                      <span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{p.name}</span>{outside.includes(id) && <span className="text-[13px] text-[#7A3E00]">Outside the current search</span>}</span>
                      <button type="button" aria-label={`Remove ${p.name}`} onClick={() => setPicked((m) => { const n = new Map(m); n.delete(id); return n; })} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-adm-workspace"><SpyIcon name="close" size={20} /></button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[13px] text-adm-muted">Distances are straight-line miles from {origin === "zip" && zip ? `ZIP ${zip}` : storeName}. Your own group's stores are hidden.</p>
            </SpyCard>
          </div>
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C9D8F6] bg-[#EEF3FD] px-5 py-3">
            <span className="flex items-center gap-3 text-[22px] font-bold"><SpyIcon name="group" size={24} /> {picked.size} selected competitor{picked.size === 1 ? "" : "s"}</span>
            <div className="flex gap-3"><Secondary onClick={() => go(1)}>Back</Secondary><Primary disabled={picked.size === 0 || save.isPending} onClick={() => persist(3)}>Review selections</Primary></div>
          </div>
          {preview && <DealerDrawer dealer={preview} selected={picked.has(preview.id)} onToggle={() => toggle(preview)} onClose={() => setPreview(null)} />}
        </>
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
              {[["dealership", "Home", storeName], ["car", "OEM", oem], ["radius", "Search radius", `${radius} miles`], ["layers", "Report coverage", "Selected dealers only"], ["car", "Inventory", "New vehicles"]].map(([icon, k, v]) => (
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
