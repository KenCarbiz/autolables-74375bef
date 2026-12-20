// Demo Studio prospect directory: platform-admin search over the cached
// autospy_directory rows, and qualified competitor candidates around one
// prospect. Contract only; the parent Studio lane wires the routes after
// review. It never calls a paid provider and never invents a dealer: every
// result is a stored directory row, labelled with its provider identity and
// refresh time, and every confirmation flag is derived from fields present on
// that row.
//
// Proposed routes (both platform admin, after authorizePlatformAdmin):
//   POST /autospy-studio/prospects/search       { query, oem? }
//   POST /autospy-studio/prospects/competitors  { prospectId, oem, radiusMiles, sameBrandOnly, hideOwnGroup }

export const PROSPECT_DIRECTORY_SCHEMA = "autospy-studio-prospect-directory/1";
export const MAX_RADIUS_MILES = 500;
export const SEARCH_LIMIT = 25;
export const CANDIDATE_SCAN_LIMIT = 2000;
const QUERY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .&'-]{1,79}$/;
const OEM_PATTERN = /^[A-Z][A-Z0-9 -]{1,39}$/;

export interface DirectoryRow {
  id: string;
  provider: string;
  provider_dealer_id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  domain: string | null;
  franchises: string[] | null;
  group_id: string | null;
  lat: number | null;
  lng: number | null;
  coverage: "available" | "pending" | "unavailable";
  refreshed_at: string;
}

type Read<T> = Promise<{ data: T | null; error: unknown }>;
export interface DirectoryDb {
  search(term: string, limit: number): Read<DirectoryRow[]>;
  byId(id: string): Read<DirectoryRow>;
  inBox(box: { minLat: number; maxLat: number; minLng: number; maxLng: number }, limit: number): Read<DirectoryRow[]>;
}

export interface ProspectEntry {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  domain: string | null;
  franchises: string[];
  groupId: string | null;
  location: { lat: number; lng: number } | null;
  coverage: DirectoryRow["coverage"];
  provider: { name: string; dealerId: string };
  refreshedAt: string;
  /** Street, city, state, ZIP and a valid location are all on the stored row. */
  rooftopConfirmed: boolean;
  /** The requested OEM is one of the row's franchises. False when no OEM was asked. */
  oemConfirmed: boolean;
}

export interface CompetitorEntry extends ProspectEntry {
  distanceMiles: number;
  eligible: boolean;
  ineligibleReason: "wrong_oem" | "unsupported" | null;
}

const canonicalOem = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const exactKeys = (b: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every((k) => k in b) && Object.keys(b).every((k) => required.includes(k) || optional.includes(k));
const validPoint = (lat: unknown, lng: unknown): lat is number =>
  typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.7613;
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function parseProspectSearch(body: unknown): { query: string; oem: string | null } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (!exactKeys(b, ["query"], ["oem"])) return null;
  if (typeof b.query !== "string") return null;
  const query = b.query.trim().replace(/\s+/g, " ");
  if (!QUERY_PATTERN.test(query)) return null;
  if (b.oem === undefined || b.oem === null) return { query, oem: null };
  const oem = typeof b.oem === "string" ? canonicalOem(b.oem) : "";
  return OEM_PATTERN.test(oem) ? { query, oem } : null;
}

export interface CompetitorRequest { prospectId: string; oem: string; radiusMiles: number; sameBrandOnly: boolean; hideOwnGroup: boolean }

export function parseCompetitorRequest(body: unknown): CompetitorRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (!exactKeys(b, ["prospectId", "oem", "radiusMiles", "sameBrandOnly", "hideOwnGroup"])) return null;
  if (typeof b.prospectId !== "string" || !b.prospectId || b.prospectId.length > 120) return null;
  const oem = typeof b.oem === "string" ? canonicalOem(b.oem) : "";
  if (!OEM_PATTERN.test(oem)) return null;
  if (typeof b.radiusMiles !== "number" || !Number.isInteger(b.radiusMiles) || b.radiusMiles < 1 || b.radiusMiles > MAX_RADIUS_MILES) return null;
  if (typeof b.sameBrandOnly !== "boolean" || typeof b.hideOwnGroup !== "boolean") return null;
  return { prospectId: b.prospectId, oem, radiusMiles: b.radiusMiles, sameBrandOnly: b.sameBrandOnly, hideOwnGroup: b.hideOwnGroup };
}

export function toProspect(r: DirectoryRow, oem: string | null): ProspectEntry {
  const franchises = (r.franchises ?? []).map(canonicalOem).filter(Boolean);
  const location = validPoint(r.lat, r.lng) ? { lat: r.lat as number, lng: r.lng as number } : null;
  const present = (s: string | null) => typeof s === "string" && s.trim().length > 0;
  return {
    id: r.id, name: r.name, address: r.address, city: r.city, state: r.state, zip: r.zip, domain: r.domain,
    franchises, groupId: r.group_id, location, coverage: r.coverage,
    provider: { name: r.provider, dealerId: r.provider_dealer_id },
    refreshedAt: r.refreshed_at,
    rooftopConfirmed: present(r.address) && present(r.city) && present(r.state) && present(r.zip) && location !== null,
    oemConfirmed: oem !== null && franchises.includes(oem),
  };
}

type Outcome = { status: number; body: Record<string, unknown> };
const envelope = (extra: Record<string, unknown>) => ({ schema: PROSPECT_DIRECTORY_SCHEMA, source: "directory_cache", paidLookup: "not_performed", ...extra });

export async function searchProspects(db: DirectoryDb, body: unknown): Promise<Outcome> {
  const req = parseProspectSearch(body);
  if (!req) return { status: 400, body: { error: "invalid_request" } };
  let read: Awaited<ReturnType<DirectoryDb["search"]>>;
  try { read = await db.search(req.query, SEARCH_LIMIT + 1); } catch { return { status: 503, body: { error: "directory_unavailable" } }; }
  if (read.error || !Array.isArray(read.data)) return { status: 503, body: { error: "directory_unavailable" } };
  const rows = req.oem ? read.data.filter((r) => (r.franchises ?? []).map(canonicalOem).includes(req.oem as string)) : read.data;
  const results = rows.slice(0, SEARCH_LIMIT).map((r) => toProspect(r, req.oem));
  return { status: 200, body: envelope({ query: req.query, oem: req.oem, results, more: rows.length > SEARCH_LIMIT || read.data.length > SEARCH_LIMIT }) };
}

export async function prospectCompetitors(db: DirectoryDb, body: unknown): Promise<Outcome> {
  const req = parseCompetitorRequest(body);
  if (!req) return { status: 400, body: { error: "invalid_request" } };
  try {
    const home = await db.byId(req.prospectId);
    if (home.error) return { status: 503, body: { error: "directory_unavailable" } };
    if (!home.data) return { status: 404, body: { error: "prospect_not_found" } };
    const prospect = toProspect(home.data, req.oem);
    if (!prospect.location) return { status: 409, body: { error: "prospect_location_unknown" } };
    const o = prospect.location;
    const dLat = req.radiusMiles / 69;
    const dLng = req.radiusMiles / Math.max(1, 69 * Math.cos((o.lat * Math.PI) / 180));
    const box = await db.inBox({ minLat: o.lat - dLat, maxLat: o.lat + dLat, minLng: o.lng - dLng, maxLng: o.lng + dLng }, CANDIDATE_SCAN_LIMIT + 1);
    if (box.error || !Array.isArray(box.data)) return { status: 503, body: { error: "directory_unavailable" } };
    // A truncated scan could drop the nearest dealers silently; refuse instead.
    if (box.data.length > CANDIDATE_SCAN_LIMIT) return { status: 422, body: { error: "radius_too_dense" } };
    const seen = new Set<string>();
    const results: CompetitorEntry[] = [];
    for (const row of box.data) {
      if (row.id === prospect.id || seen.has(row.id)) continue;
      const c = toProspect(row, req.oem);
      if (!c.location) continue;
      if (req.hideOwnGroup && prospect.groupId && c.groupId === prospect.groupId) continue;
      if (req.sameBrandOnly && !c.oemConfirmed) continue;
      const exact = haversineMiles(o, c.location);
      if (exact > req.radiusMiles) continue;
      seen.add(row.id);
      const ineligibleReason = !c.oemConfirmed ? "wrong_oem" : c.coverage === "unavailable" ? "unsupported" : null;
      results.push({ ...c, distanceMiles: Math.round(exact * 10) / 10, eligible: ineligibleReason === null, ineligibleReason });
    }
    results.sort((a, b) => a.distanceMiles - b.distanceMiles || a.name.localeCompare(b.name));
    return { status: 200, body: envelope({ prospect, request: req, results }) };
  } catch {
    return { status: 503, body: { error: "directory_unavailable" } };
  }
}

const COLUMNS = "id, provider, provider_dealer_id, name, address, city, state, zip, domain, franchises, group_id, lat, lng, coverage, refreshed_at";

// deno-lint-ignore no-explicit-any
export function supabaseDirectoryDb(client: any): DirectoryDb {
  return {
    search: (term, limit) => {
      const like = `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      return client.from("autospy_directory").select(COLUMNS)
        .or(`name.ilike."${like}",city.ilike."${like}",domain.ilike."${like}"`)
        .order("name", { ascending: true }).order("id", { ascending: true }).limit(limit);
    },
    byId: (id) => client.from("autospy_directory").select(COLUMNS).eq("id", id).maybeSingle(),
    inBox: (b, limit) => client.from("autospy_directory").select(COLUMNS)
      .gte("lat", b.minLat).lte("lat", b.maxLat).gte("lng", b.minLng).lte("lng", b.maxLng)
      .order("id", { ascending: true }).limit(limit),
  };
}
