import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { RADIUS_PRESETS, MAX_RADIUS_MILES, isValidZip, type DirectoryResult } from "@/lib/autospy/directory";
import { useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyArtwork, SpyIcon } from "./NativeAsset";
import { Banner } from "./ui";
import { CompetitorMap, type MapStatus } from "./CompetitorMap";

// Shared competitor search used by setup Step 2 and Manage competitors.
// One draft selection drives the list checkboxes, the map markers, the open
// dealer card and the watchlist chips, so a change anywhere shows everywhere.
// Origin and radius changes take effect only on Search, and never clear the
// selection: a selected dealer outside a new search stays, labeled.

export interface Picked { name: string; franchises: string[]; distanceMiles: number | null; coverage: string; place: string | null }
export interface SearchParams { origin: "dealership" | "zip"; zip?: string; radiusMiles: number; sort: "distance" | "name" }
interface SearchResponse {
  state: "ok" | "no_results" | "geocode_unavailable" | "home_address_missing" | "directory_unavailable" | "search_too_broad";
  origin?: { lat: number; lng: number };
  originInfo?: { kind: string; label: string; address: string | null };
  radiusMiles?: number;
  results: DirectoryResult[];
}

interface MemberLike { dealer_id: string; state: string; autospy_directory?: { name?: string; franchises?: string[]; coverage?: string; city?: string | null; state?: string | null } | null }
export function picksFromMembers(members: MemberLike[]): Map<string, Picked> {
  return new Map(members.filter((m) => m.state !== "removed").map((m) => [m.dealer_id, {
    name: m.autospy_directory?.name ?? "Dealership", franchises: m.autospy_directory?.franchises ?? [], distanceMiles: null,
    coverage: m.autospy_directory?.coverage ?? "pending", place: [m.autospy_directory?.city, m.autospy_directory?.state].filter(Boolean).join(", ") || null,
  }]));
}

export const COVERAGE: Record<string, { label: string; cls: string; detail: string }> = {
  available: { label: "Available to monitor", cls: "bg-[#DCF5E3] text-[#15803D]", detail: "Listings from this dealership can be observed." },
  pending: { label: "Coverage pending", cls: "bg-[#FDF0D5] text-[#7A3E00]", detail: "Can be saved as pending. It does not count as monitored until the first observation succeeds." },
  unavailable: { label: "Unsupported", cls: "bg-[#E5E9F0] text-[#334155]", detail: "This dealership's inventory cannot be observed, so it cannot be added." },
  temporarily_unavailable: { label: "Temporarily unavailable", cls: "bg-[#FDF0D5] text-[#7A3E00]", detail: "The data source is not answering for this dealership right now." },
};
const coverage = (c: string) => COVERAGE[c] ?? COVERAGE.pending;
const safeSite = (domain: string | null) => (domain && /^(?!-)[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) ? `https://${domain.toLowerCase()}` : null);
const placeOf = (d: DirectoryResult) => [d.city, d.state].filter(Boolean).join(", ") || null;

const label = "text-[15px] font-bold text-adm-ink";
const field = "h-12 w-full rounded-lg border border-adm-border bg-adm-surface px-3 text-[16px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary";

function DealerCard({ d, on, onToggle, onClose }: { d: DirectoryResult; on: boolean; onToggle: () => void; onClose: () => void }) {
  const site = safeSite(d.domain);
  const cov = coverage(d.coverage);
  const blocked = d.coverage === "unavailable" && !on;
  return (
    <div role="dialog" aria-label={d.name} className="flex w-full max-w-[300px] flex-col gap-2 rounded-xl border border-adm-border bg-white p-4 shadow-[0_8px_24px_rgba(13,33,58,0.16)]">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-[18px] font-bold leading-[24px]">{d.name}</h3>
        <button type="button" onClick={onClose} aria-label="Close dealer card" className="-mr-2 -mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-adm-workspace"><SpyIcon name="close" size={20} /></button>
      </div>
      <p className="text-[14px] leading-[20px] text-adm-muted">
        {d.address ?? "Street address not reported"}<br />
        {[placeOf(d), d.zip].filter(Boolean).join(" ")} · {d.distanceMiles.toFixed(0)} miles
      </p>
      <p className="text-[14px] text-adm-primary">
        {d.franchises.join(", ")}
        {site && <> · <a href={site} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold underline-offset-2 hover:underline">{d.domain}<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens a new tab)</span></a></>}
      </p>
      <span className={cn("self-start rounded-full px-3 py-0.5 text-[14px] font-semibold", cov.cls)}>{cov.label}</span>
      {d.coverage !== "available" && <p className="text-[13px] text-adm-muted">{cov.detail}</p>}
      <button type="button" onClick={onToggle} disabled={blocked} aria-pressed={on}
        className={cn("mt-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 text-[16px] font-semibold disabled:opacity-50", on ? "border border-adm-primary text-adm-primary hover:bg-adm-selected" : "bg-adm-primary text-white hover:bg-adm-primary-hover")}>
        {on ? "− Remove competitor" : "+ Add competitor"}
      </button>
    </div>
  );
}

export function CompetitorFinder({
  oems,
  oem,
  onOem,
  storeName,
  initial,
  picked,
  setPicked,
  onSearch,
  footer,
}: {
  oems: string[];
  oem: string;
  onOem: (o: string) => void;
  storeName: string;
  initial: SearchParams;
  picked: Map<string, Picked>;
  setPicked: (fn: (p: Map<string, Picked>) => Map<string, Picked>) => void;
  onSearch?: (s: SearchParams) => void;
  footer: ReactNode;
}) {
  const [origin, setOrigin] = useState<"dealership" | "zip">(initial.origin);
  const [zip, setZip] = useState(initial.zip ?? "");
  const preset = (RADIUS_PRESETS as readonly number[]).includes(initial.radiusMiles);
  const [radiusChoice, setRadiusChoice] = useState<string>(preset ? String(initial.radiusMiles) : "custom");
  const [custom, setCustom] = useState(preset ? "" : String(initial.radiusMiles));
  const [sort, setSort] = useState<"distance" | "name">(initial.sort);
  const [submitted, setSubmitted] = useState<SearchParams>(initial);
  const [touched, setTouched] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "map">("list");
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [announce, setAnnounce] = useState("");

  const radius = radiusChoice === "custom" ? Number(custom) : Number(radiusChoice);
  const radiusBad = !Number.isInteger(radius) || radius < 1 || radius > MAX_RADIUS_MILES;
  const zipBad = origin === "zip" && !isValidZip(zip);
  const q = useAutospyQuery<SearchResponse>("directory_search", { ...submitted, oem }, !!oem);
  const results = useMemo(() => q.data?.results ?? [], [q.data]);
  const inView = useMemo(() => new Set(results.map((r) => r.id)), [results]);
  const focusedDealer = results.find((r) => r.id === focused) ?? null;
  const selectedIds = useMemo(() => new Set(picked.keys()), [picked]);

  useEffect(() => { setFocused(null); }, [q.data]);

  const toggle = useCallback((d: DirectoryResult) => {
    const on = picked.has(d.id);
    setPicked((p) => {
      const n = new Map(p);
      if (n.has(d.id)) n.delete(d.id);
      else n.set(d.id, { name: d.name, franchises: d.franchises, distanceMiles: d.distanceMiles, coverage: d.coverage, place: placeOf(d) });
      return n;
    });
    setAnnounce(on ? `${d.name} removed. ${picked.size - 1} selected.` : `${d.name} added. ${picked.size + 1} selected.`);
  }, [picked, setPicked]);
  const remove = (id: string, name: string) => { setPicked((p) => { const n = new Map(p); n.delete(id); return n; }); setAnnounce(`${name} removed. ${picked.size - 1} selected.`); };

  const submit = () => {
    setTouched(true);
    if (zipBad || radiusBad) return;
    const next: SearchParams = { origin, zip: origin === "zip" ? zip : undefined, radiusMiles: radius, sort };
    setSubmitted(next);
    onSearch?.(next);
  };

  const info = q.data?.originInfo;
  const originLine = origin === "dealership" ? [info?.kind === "dealership" ? info.label : storeName, info?.kind === "dealership" ? info.address : null].filter(Boolean).join(" · ") : "Enter a 5-digit ZIP code";
  const mapLabel = `${submitted.radiusMiles}-mile search area · ${oem}`;

  const list = (
    <div className="flex flex-col gap-3">
      {q.isPending ? <p className="text-[16px] text-adm-muted">Searching…</p>
        : q.isError ? <Banner tone="warning">Dealership search failed. Your selections are kept. Search again.</Banner>
        : q.data?.state === "home_address_missing" ? <Banner tone="warning">This store has no verified address on file, so distances cannot be measured from it. Search from a ZIP code instead.</Banner>
        : q.data?.state === "geocode_unavailable" ? <Banner tone="warning">That ZIP code could not be located. Check it, or search from your dealership.</Banner>
        : q.data?.state === "search_too_broad" ? <Banner tone="warning">This search exceeds the directory safety limit. Use a smaller radius or a ZIP code. Your selections are kept; no incomplete results are shown.</Banner>
        : q.data?.state === "directory_unavailable" ? <Banner tone="warning">The dealership directory could not be read. Your selections are kept. Try again shortly.</Banner>
        : q.data?.state === "no_results" ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-adm-border bg-adm-surface p-8 text-center">
            <SpyArtwork name="no-matches" />
            <p className="text-[17px] font-semibold">No {oem} dealerships within {submitted.radiusMiles} miles.</p>
            <p className="text-[15px] text-adm-muted">Try a larger radius, then press Search.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Search results">
            {results.map((d) => {
              const on = picked.has(d.id);
              const cov = coverage(d.coverage);
              return (
                <li key={d.id} className={cn("flex items-center gap-4 rounded-xl border-2 bg-adm-surface p-4", on ? "border-adm-primary" : focused === d.id ? "border-[#9DB4F0]" : "border-adm-border")}>
                  <input type="checkbox" checked={on} disabled={d.coverage === "unavailable" && !on} onChange={() => toggle(d)} aria-label={`${on ? "Remove" : "Add"} ${d.name}`} className="h-6 w-6 shrink-0 accent-[#2454EA]" />
                  <button type="button" onClick={() => { setFocused(d.id); if (view === "list" && mapStatus === "ready") setView("map"); }} aria-label={`Show ${d.name} on the map`} className="flex min-w-0 flex-1 items-center gap-4 text-left">
                    <span className="inline-flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-lg bg-[#EEF3FD]"><SpyIcon name="dealership" size={24} /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-[19px] font-bold leading-[26px]">{d.name}</span>
                      <span className="block text-[14px] text-adm-muted">{d.distanceMiles.toFixed(0)} miles · {placeOf(d) ?? "Location not reported"}</span>
                      <span className={cn("mt-1.5 inline-flex rounded-full px-3 py-0.5 text-[14px] font-semibold", cov.cls)}>{cov.label}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );

  const chips = (
    <section aria-label="Your watchlist" className="rounded-xl border border-adm-border bg-adm-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[16px] font-bold">Your watchlist</h3>
        <span className="rounded-full bg-[#EEF3FD] px-3 py-0.5 text-[14px] font-semibold text-adm-primary">{picked.size} selected</span>
      </div>
      {picked.size === 0 ? <p className="mt-2 text-[14px] text-adm-muted">No dealerships selected yet.</p> : (
        <ul className="mt-3 flex flex-wrap gap-2">
          {[...picked].map(([id, p]) => (
            <li key={id} className="inline-flex items-center gap-1 rounded-full bg-[#EEF3FD] py-0.5 pl-3 pr-1 text-[14px] text-adm-primary">
              <span>{p.name}{p.place ? <span className="sr-only">, {p.place}</span> : null}</span>
              {!inView.has(id) && q.data && <span className="text-[12px] font-semibold text-[#7A3E00]">· Outside current search</span>}
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => remove(id, p.name)} className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/70"><SpyIcon name="close" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const mapPanel = (
    <div className="flex flex-col gap-2">
      <div className="relative h-[440px]">
        <CompetitorMap origin={q.data?.origin ?? null} radiusMiles={submitted.radiusMiles} dealers={results} selected={selectedIds} focusedId={focused} onFocus={setFocused} onStatus={setMapStatus} label={mapLabel} />
        {focusedDealer && (
          <div className="absolute right-3 top-3 z-10 max-w-[calc(100%-1.5rem)]">
            <DealerCard d={focusedDealer} on={picked.has(focusedDealer.id)} onToggle={() => toggle(focusedDealer)} onClose={() => setFocused(null)} />
          </div>
        )}
      </div>
      {mapStatus === "ready" && (
        <p className="flex flex-wrap gap-x-5 text-[13px] text-adm-muted"><span>● Our dealership</span><span>✓ Selected</span><span>○ Available</span><span>Straight-line miles</span></p>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>
      {mapStatus === "failed" && <Banner tone="warning">The map could not load. You can still select dealerships from the list.</Banner>}
      <form className="grid gap-4 rounded-xl border border-adm-border bg-adm-surface p-5 md:grid-cols-2 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="spy-origin" className={label}>Search from</label>
          <select id="spy-origin" value={origin} onChange={(e) => setOrigin(e.target.value as "dealership" | "zip")} className={field}>
            <option value="dealership">Our dealership</option>
            <option value="zip">ZIP code</option>
          </select>
          {origin === "zip" ? (
            <div className="mt-1 flex flex-col gap-1">
              <label htmlFor="spy-zip" className="text-[14px] font-semibold">ZIP code</label>
              <input id="spy-zip" value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 5))} inputMode="numeric" autoComplete="postal-code" aria-invalid={touched && zipBad} aria-describedby="spy-zip-err" className={cn(field, touched && zipBad && "border-adm-danger")} />
              {touched && zipBad && <span id="spy-zip-err" className="text-[13px] text-adm-danger">Enter a 5-digit ZIP code.</span>}
            </div>
          ) : <span className="text-[13px] text-adm-muted">{originLine}</span>}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="spy-radius" className={label}>Radius (miles)</label>
          <select id="spy-radius" value={radiusChoice} onChange={(e) => setRadiusChoice(e.target.value)} className={field}>
            {RADIUS_PRESETS.map((r) => <option key={r} value={r}>{r} miles</option>)}
            <option value="custom">Custom</option>
          </select>
          {radiusChoice === "custom" ? (
            <div className="mt-1 flex flex-col gap-1">
              <label htmlFor="spy-custom" className="text-[14px] font-semibold">Custom radius, 1 to {MAX_RADIUS_MILES} miles</label>
              <input id="spy-custom" type="number" min={1} max={MAX_RADIUS_MILES} step={1} value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={touched && radiusBad} className={cn(field, touched && radiusBad && "border-adm-danger")} />
              {touched && radiusBad && <span className="text-[13px] text-adm-danger">Enter whole miles from 1 to {MAX_RADIUS_MILES}.</span>}
            </div>
          ) : <span className="text-[13px] text-adm-muted">Straight-line distance</span>}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="spy-oem" className={label}>OEM franchise</label>
          <select id="spy-oem" value={oem} onChange={(e) => onOem(e.target.value)} disabled={oems.length < 2} className={field}>
            {oems.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <span className="text-[13px] text-adm-muted">Matched on franchise records</span>
        </div>
        <div className="flex items-start pt-[26px]">
          <button type="submit" className="inline-flex h-12 min-w-[144px] items-center justify-center gap-2 rounded-lg bg-adm-primary px-6 text-[16px] font-semibold text-white hover:bg-adm-primary-hover">Search</button>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[24px] font-bold">{q.data?.state === "ok" ? `${results.length} dealership${results.length === 1 ? "" : "s"} found` : "Dealerships"}</h2>
        <div className="flex items-center gap-3">
          <div className="flex rounded-lg border border-adm-border bg-adm-surface p-1 lg:hidden" role="group" aria-label="Show as">
            {(["list", "map"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn("min-h-[40px] rounded-md px-4 text-[15px] font-semibold", view === v ? "bg-adm-primary text-white" : "text-adm-ink")}>{v === "list" ? "List" : "Map"}</button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-[14px] text-adm-muted">Sort:
            <select value={sort} onChange={(e) => { const v = e.target.value as "distance" | "name"; setSort(v); setSubmitted((s) => ({ ...s, sort: v })); }} className="h-10 rounded-lg border border-adm-border bg-adm-surface px-2 text-[14px] text-adm-ink">
              <option value="distance">Distance</option><option value="name">Name</option>
            </select>
          </label>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className={cn(view === "map" && "max-lg:hidden")}>{list}</div>
        <div className="flex flex-col gap-3">
          <div className={cn(view === "list" && "max-lg:hidden")}>{mapPanel}</div>
          {chips}
        </div>
      </div>

      <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C9D8F6] bg-[#EEF3FD] px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <span className="text-[18px] font-bold">{picked.size} selected competitor{picked.size === 1 ? "" : "s"}</span>
        <div className="flex flex-wrap gap-3">{footer}</div>
      </div>
    </div>
  );
}
