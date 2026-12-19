// Google Maps JavaScript API loader for the auto(SPY) competitor map. The
// browser key comes from VITE_GOOGLE_MAPS_BROWSER_KEY at build time, or else from
// the server's capabilities answer (secret AUTOSPY_MAPS_BROWSER_KEY), and must be restricted
// to this app's HTTP referrers and to the Maps JavaScript API in Google Cloud.
// Without a key the map reports "unconfigured" and the list keeps working.
// Only the members this screen uses are typed here.

export interface LatLngLiteral { lat: number; lng: number }
export interface GMap {
  fitBounds(b: GLatLngBounds, padding?: number): void;
  setCenter(c: LatLngLiteral): void;
  getZoom(): number | undefined;
  setZoom(z: number): void;
  panTo(c: LatLngLiteral): void;
}
export interface GMarker {
  setMap(m: GMap | null): void;
  setIcon(i: unknown): void;
  setZIndex(z: number): void;
  addListener(ev: string, fn: () => void): { remove(): void };
}
export interface GCircle { setMap(m: GMap | null): void; getBounds(): GLatLngBounds | null }
export interface GLatLngBounds { extend(p: LatLngLiteral): GLatLngBounds; union(b: GLatLngBounds): GLatLngBounds }
export interface GMaps {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GMap;
  Marker: new (opts: Record<string, unknown>) => GMarker;
  Circle: new (opts: Record<string, unknown>) => GCircle;
  LatLngBounds: new () => GLatLngBounds;
  Size: new (w: number, h: number) => unknown;
  Point: new (x: number, y: number) => unknown;
}

let KEY = (import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY as string | undefined)?.trim() ?? "";
export const mapsConfigured = (): boolean => KEY.length > 0;
/** A build-time key wins; the runtime key fills in only when none was built in. */
export function setMapsBrowserKey(k: unknown): void {
  if (!KEY && typeof k === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(k.trim())) KEY = k.trim();
}

let pending: Promise<GMaps> | null = null;
/** Fired when Google rejects the key after the script loaded; a drawn map must fall back. */
export const MAPS_AUTH_FAILED = "autospy-maps-auth-failed";

export function loadGoogleMaps(timeoutMs = 15_000): Promise<GMaps> {
  const w = window as unknown as { google?: { maps?: GMaps }; __autospyMapsReady?: () => void; gm_authFailure?: () => void };
  if (w.google?.maps?.Map) return Promise.resolve(w.google.maps);
  if (!KEY) return Promise.reject(new Error("maps_unconfigured"));
  if (pending) return pending;
  pending = new Promise<GMaps>((resolve, reject) => {
    const fail = (why: string) => { pending = null; reject(new Error(why)); };
    const timer = setTimeout(() => fail("maps_timeout"), timeoutMs);
    w.__autospyMapsReady = () => { clearTimeout(timer); if (w.google?.maps?.Map) resolve(w.google.maps); else fail("maps_missing"); };
    // Google calls this when the key is rejected (bad key, wrong referrer, billing off).
    w.gm_authFailure = () => { clearTimeout(timer); fail("maps_auth_failed"); window.dispatchEvent(new Event(MAPS_AUTH_FAILED)); };
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&callback=__autospyMapsReady`;
    s.async = true;
    s.onerror = () => { clearTimeout(timer); s.remove(); fail("maps_network"); };
    document.head.appendChild(s);
  });
  return pending;
}
