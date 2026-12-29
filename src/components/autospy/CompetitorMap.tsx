import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Map as MapGlyph, Minus, Plus, LocateFixed } from "lucide-react";
import type { DirectoryResult } from "@/lib/autospy/directory";
import homeMarker from "@/assets/autospy/markers/home.svg";
import availableMarker from "@/assets/autospy/markers/available.svg";
import pendingMarker from "@/assets/autospy/markers/pending.svg";
import selectedMarker from "@/assets/autospy/markers/selected.svg";
import { loadGoogleMaps, mapsConfigured, MAPS_AUTH_FAILED, type GCircle, type GMap, type GMaps, type GMarker, type LatLngLiteral } from "./googleMaps";

// The provider map: Google tiles, attribution and terms stay as Google draws
// them. Markers use the supplied 40x48 marker art. Clicking a marker only
// focuses that dealer (the card opens); it never selects. Panning never
// changes the search origin or the results. Any failure leaves the list as
// the complete way to choose.

type MapDealer = Pick<DirectoryResult, "id" | "name" | "location" | "coverage" | "distanceMiles"> & { number?: number };

function numberedMarker(number: number, selected: boolean, coverage: MapDealer["coverage"], accent: string) {
  const fill = selected ? accent : coverage === "available" ? "#ffffff" : "#fff1d7";
  const text = selected ? "#ffffff" : accent;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="48" viewBox="0 0 40 48"><path d="M20 46C16 39 2 31 2 21a18 18 0 0 1 36 0c0 10-14 18-18 25Z" fill="${fill}" stroke="${accent}" stroke-width="2"/><text x="20" y="27" fill="${text}" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700">${number}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export type MapStatus = "unconfigured" | "loading" | "ready" | "failed";

const MILE = 1609.344;

function icon(g: GMaps, url: string) {
  return { url, scaledSize: new g.Size(40, 48), anchor: new g.Point(20, 46) };
}

export function CompetitorMap({
  origin,
  radiusMiles,
  dealers,
  selected,
  focusedId,
  onFocus,
  onStatus,
  label,
  fallback,
  variant = "admin",
  originName,
  showRadius = false,
}: {
  origin: LatLngLiteral | null;
  radiusMiles: number;
  dealers: MapDealer[];
  selected: Set<string>;
  focusedId: string | null;
  onFocus: (id: string) => void;
  onStatus?: (s: MapStatus) => void;
  label: string;
  fallback?: ReactNode;
  variant?: "admin" | "editorial";
  originName?: string;
  showRadius?: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<GMap | null>(null);
  const g = useRef<GMaps | null>(null);
  const circle = useRef<GCircle | null>(null);
  const markers = useRef<Map<string, GMarker>>(new Map());
  const home = useRef<GMarker | null>(null);
  const [status, setStatus] = useState<MapStatus>(mapsConfigured() ? "loading" : "unconfigured");
  const [attempt, setAttempt] = useState(0);
  const accent = variant === "editorial" ? "#16392b" : "#2454ea";
  const onFocusRef = useRef(onFocus);
  useEffect(() => { onFocusRef.current = onFocus; }, [onFocus]);

  useEffect(() => { onStatus?.(status); }, [status, onStatus]);

  useEffect(() => {
    if (!mapsConfigured()) return;
    let live = true;
    setStatus("loading");
    loadGoogleMaps()
      .then((maps) => {
        if (!live || !el.current) return;
        g.current = maps;
        map.current = new maps.Map(el.current, {
          center: origin ?? { lat: 39.5, lng: -98.35 },
          zoom: 9,
          disableDefaultUI: true,
          clickableIcons: false,
          keyboardShortcuts: true,
          gestureHandling: "cooperative",
        });
        setStatus("ready");
      })
      .catch(() => live && setStatus("failed"));
    const releaseMap = () => {
      for (const marker of markers.current.values()) marker.setMap(null);
      markers.current.clear();
      home.current?.setMap(null);
      circle.current?.setMap(null);
      home.current = null;
      circle.current = null;
      map.current = null;
      g.current = null;
    };
    const onAuth = () => {
      live = false;
      releaseMap();
      setStatus("failed");
    };
    window.addEventListener(MAPS_AUTH_FAILED, onAuth);
    return () => {
      live = false;
      releaseMap();
      window.removeEventListener(MAPS_AUTH_FAILED, onAuth);
    };
    // origin only seeds the first center; fitting happens below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const fit = useCallback(() => {
    const maps = g.current;
    const m = map.current;
    if (!maps || !m || !origin) return;
    const b = new maps.LatLngBounds().extend(origin);
    for (const d of dealers) if (d.location) b.extend(d.location);
    const cb = circle.current?.getBounds();
    m.fitBounds(cb ? b.union(cb) : b, 32);
  }, [origin, dealers]);

  // Home marker, radius overlay and fit: once per search result.
  useEffect(() => {
    const maps = g.current;
    const m = map.current;
    if (status !== "ready" || !maps || !m) return;
    home.current?.setMap(null);
    circle.current?.setMap(null);
    if (origin) {
      home.current = new maps.Marker({ map: m, position: origin, icon: icon(maps, homeMarker), title: originName ?? "Search origin", zIndex: 1000 });
      circle.current = new maps.Circle({ map: m, center: origin, radius: radiusMiles * MILE, strokeColor: accent, strokeOpacity: 0.8, strokeWeight: 2, fillColor: accent, fillOpacity: 0.06, clickable: false });
    }
    fit();
  }, [status, origin, radiusMiles, fit, accent, originName]);

  // Competitor markers follow the results; icons follow selection.
  useEffect(() => {
    const maps = g.current;
    const m = map.current;
    if (status !== "ready" || !maps || !m) return;
    const keep = new Set<string>();
    for (const d of dealers) {
      if (!d.location) continue;
      keep.add(d.id);
      const picked = selected.has(d.id);
      const url = d.number != null
        ? numberedMarker(d.number, picked, d.coverage, accent)
        : picked ? selectedMarker : d.coverage === "available" ? availableMarker : pendingMarker;
      let mk = markers.current.get(d.id);
      if (!mk) {
        mk = new maps.Marker({ map: m, position: d.location, title: `${d.name}, ${d.distanceMiles.toFixed(0)} miles` });
        mk.addListener("click", () => onFocusRef.current(d.id));
        markers.current.set(d.id, mk);
      }
      mk.setIcon(icon(maps, url));
      mk.setZIndex(d.id === focusedId ? 900 : selected.has(d.id) ? 500 : 100);
    }
    for (const [id, mk] of markers.current) if (!keep.has(id)) { mk.setMap(null); markers.current.delete(id); }
  }, [status, dealers, selected, focusedId, accent]);

  useEffect(() => {
    const d = dealers.find((x) => x.id === focusedId);
    if (status === "ready" && d?.location) map.current?.panTo(d.location);
  }, [focusedId, dealers, status]);

  const zoom = (delta: number) => { const m = map.current; if (m) m.setZoom((m.getZoom() ?? 9) + delta); };
  const ctl = "inline-flex h-11 w-11 items-center justify-center rounded-lg border border-adm-border bg-white text-adm-primary shadow-sm hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary";

  if (status === "unconfigured" || status === "failed") {
    if (fallback) return (
      <div>
        {fallback}
        {status === "failed" && <button type="button" onClick={() => setAttempt((n) => n + 1)} className="mt-2 min-h-11 rounded-lg border px-4 text-sm font-semibold">Retry geographic map</button>}
      </div>
    );
    return (
      <div role="status" className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 rounded-xl border border-adm-border bg-adm-surface p-8 text-center">
        <MapGlyph aria-hidden="true" className="h-12 w-12 text-adm-primary" strokeWidth={1.8} />
        <p className="text-[22px] font-bold">Map temporarily unavailable</p>
        <p className="text-[16px] text-adm-muted">{status === "unconfigured" ? "The map is not set up for this environment yet. " : ""}Your selections are preserved. Choose dealerships from the list.</p>
        {status === "failed" && <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-[44px] rounded-lg border border-adm-primary px-6 text-[16px] font-semibold text-adm-primary hover:bg-adm-selected">Retry map</button>}
      </div>
    );
  }

  return (
    <div className={`relative h-full ${showRadius ? "min-h-[380px] sm:min-h-[440px]" : "min-h-[320px]"} overflow-hidden rounded-xl border border-adm-border bg-[#E8EEF5]`}>
      <div ref={el} className="absolute inset-0" role="region" aria-label={`Map: ${label}`} />
      <span className="pointer-events-none absolute left-3 top-3 rounded-lg border border-adm-border bg-white/95 px-3 py-1.5 text-[13px] font-medium">{label}</span>
      {showRadius && <span className="pointer-events-none absolute right-3 top-14 flex items-center gap-2 rounded-lg border border-adm-border bg-white/95 px-3 py-2 text-xs font-semibold"><span aria-hidden="true" className="size-4 rounded-full border-2 border-dashed" style={{ borderColor: accent }} />{radiusMiles}-mile radius</span>}
      {status === "loading" && <span className="absolute inset-0 flex items-center justify-center text-[15px] text-adm-muted">Loading map…</span>}
      <div className="absolute bottom-8 right-3 flex flex-col gap-2">
        <button type="button" className={ctl} aria-label="Zoom in" onClick={() => zoom(1)}><Plus className="h-5 w-5" aria-hidden="true" /></button>
        <button type="button" className={ctl} aria-label="Zoom out" onClick={() => zoom(-1)}><Minus className="h-5 w-5" aria-hidden="true" /></button>
        <button type="button" className={ctl} aria-label="Recenter search" onClick={fit}><LocateFixed className="h-5 w-5" aria-hidden="true" /></button>
      </div>
    </div>
  );
}
