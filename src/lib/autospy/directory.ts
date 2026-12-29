// Competitor discovery: bounded radius search over canonical dealership rows.
// Distance is straight-line miles. Search returns candidates only; nothing is
// monitored until a manager selects it. The home rooftop can never watch
// itself, and the dealer's own group is hidden only when asked.

export const RADIUS_PRESETS = [10, 15, 25, 30, 45, 50, 75, 100, 150, 200, 250, 300, 400, 500] as const;
export const MIN_RADIUS_MILES = 1;
export const MAX_RADIUS_MILES = 500;

export interface GeoPoint { lat: number; lng: number }

export interface DirectoryDealer {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  domain: string | null;
  franchises: string[];
  groupId: string | null;
  location: GeoPoint | null;
  coverage: "available" | "pending" | "unavailable";
}

/** Why a dealer may not be written to a watchlist, or null when it may. Checked on the server at save. */
export function watchIneligibility(
  r: Pick<DirectoryDealer, "id" | "franchises" | "groupId" | "coverage">,
  home: { rooftopId: string; groupId: string | null; oem: string },
  alreadySelected: boolean,
): "own_rooftop" | "own_group" | "wrong_oem" | "unsupported" | null {
  if (r.id === home.rooftopId) return "own_rooftop";
  if (home.groupId && r.groupId === home.groupId) return "own_group";
  if (!r.franchises.map(canonicalOem).includes(canonicalOem(home.oem))) return "wrong_oem";
  if (r.coverage === "unavailable" && !alreadySelected) return "unsupported";
  return null;
}

export interface DirectoryResult extends DirectoryDealer {
  distanceMiles: number;
}

export function isValidZip(z: unknown): z is string {
  return typeof z === "string" && /^\d{5}$/.test(z.trim());
}

export function validRadius(r: unknown): number | null {
  const n = typeof r === "string" && /^\d+$/.test(r.trim()) ? Number(r) : r;
  if (typeof n !== "number" || !Number.isInteger(n)) return null;
  const v = n;
  return v >= MIN_RADIUS_MILES && v <= MAX_RADIUS_MILES ? v : null;
}

export function isValidPoint(p: GeoPoint | null | undefined): p is GeoPoint {
  return !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
}

export function haversineMiles(a: GeoPoint, b: GeoPoint): number {
  const R = 3958.7613;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const canonicalOem = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

export interface SearchFilter {
  origin: GeoPoint;
  radiusMiles: number;
  oem: string;
  homeRooftopId: string;
  homeGroupId: string | null;
  hideOwnGroup: boolean;
  sameBrandOnly: boolean;
  sort: "distance" | "name";
}

export function filterDirectory(rows: DirectoryDealer[], f: SearchFilter): DirectoryResult[] {
  const oem = canonicalOem(f.oem);
  const seen = new Set<string>();
  const out: DirectoryResult[] = [];
  for (const r of rows) {
    if (seen.has(r.id) || r.id === f.homeRooftopId) continue;
    if (!isValidPoint(r.location)) continue;
    if (f.sameBrandOnly && !r.franchises.map(canonicalOem).includes(oem)) continue;
    if (f.hideOwnGroup && f.homeGroupId && r.groupId === f.homeGroupId) continue;
    const exactMiles = haversineMiles(f.origin, r.location);
    if (exactMiles > f.radiusMiles) continue;
    const distanceMiles = Math.round(exactMiles * 10) / 10;
    seen.add(r.id);
    out.push({ ...r, distanceMiles });
  }
  return out.sort((a, b) => (f.sort === "name" ? a.name.localeCompare(b.name) : a.distanceMiles - b.distanceMiles || a.name.localeCompare(b.name)));
}

/** Selected dealers outside a new search stay selected; this names them so the screen can say so. */
export function outsideCurrentSearch(selectedIds: string[], results: DirectoryResult[]): string[] {
  const inView = new Set(results.map((r) => r.id));
  return selectedIds.filter((id) => !inView.has(id));
}
