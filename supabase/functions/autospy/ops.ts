// AutoSpy op table. Each handler runs only after resolveCaller granted paid
// access for the caller's tenant and rooftop, checks its own permission, and
// filters every read by that tenant, rooftop and a purchased OEM.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json } from "../_shared/http.ts";
import { loadTenantRooftops, type CallerContext } from "./context.ts";
import { rooftopAddressLine } from "./lib/rooftops.ts";
import { canonicalOem, filterDirectory, haversineMiles, isValidPoint, isValidZip, validRadius, watchIneligibility, type DirectoryDealer } from "./lib/directory.ts";
import { DEFAULT_SETTINGS, validateSettings } from "./lib/settings.ts";
import { feedHeldListingIds, FEED_PRESENCE_COLUMNS, isOwnSubject, listingInRooftop, ownBuild, ownPrice, OWN_LISTING_COLUMNS, type FeedPresenceRow, type OwnListingRow } from "./lib/own.ts";
import { broaderDifference, type BuildIdentity } from "./lib/match.ts";
import type { PricePosition } from "./lib/contracts.ts";

export interface OpArgs {
  ctx: CallerContext;
  body: Record<string, unknown>;
  admin: SupabaseClient;
}
export type OpHandler = (args: OpArgs) => Promise<Response>;

export const forbidden = () => json(403, { error: "forbidden" });
const notFound = () => json(404, { error: "not_found" });
const bad = (error: string, extra: Record<string, unknown> = {}) => json(400, { error, ...extra });
const ok = (body: Record<string, unknown>) => json(200, { schemaVersion: "autospy/1", ...body });

const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scopeOem(ctx: CallerContext, body: Record<string, unknown>): string | null {
  const want = canonicalOem(str(body.oem) ?? "");
  if (want) return ctx.caps.oems.includes(want) ? want : null;
  return ctx.caps.oems[0] ?? null;
}

async function audit(admin: SupabaseClient, ctx: CallerContext, action: string, subject: string | null, before: unknown, after: unknown) {
  await admin.from("autospy_audit").insert({
    tenant_id: ctx.tenantId, rooftop_id: ctx.rooftopId, actor_id: ctx.userId, actor_kind: "staff", action, subject, before, after,
  });
}

interface WatchlistRow {
  id: string; status: string; oem: string; origin_kind: string; origin_zip: string | null; radius_miles: number;
  same_brand_only: boolean; hide_own_group: boolean; settings: Record<string, unknown>; version: number; activated_at: string | null;
}

async function loadWatchlist(admin: SupabaseClient, ctx: CallerContext, oem: string): Promise<WatchlistRow | null> {
  const { data } = await admin.from("autospy_watchlists").select("*")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("oem", oem).maybeSingle();
  return (data as WatchlistRow | null) ?? null;
}

async function loadMembers(admin: SupabaseClient, watchlistId: string) {
  const { data } = await admin.from("autospy_watchlist_members")
    .select("dealer_id, state, added_at, baseline_at, changed_at, autospy_directory(id, name, city, state, zip, domain, franchises, coverage, lat, lng)")
    .eq("watchlist_id", watchlistId).neq("state", "removed");
  return (data ?? []) as Record<string, unknown>[];
}

async function selectedDealerIds(admin: SupabaseClient, ctx: CallerContext, oem: string): Promise<string[]> {
  const wl = await loadWatchlist(admin, ctx, oem);
  if (!wl) return [];
  const members = await loadMembers(admin, wl.id);
  return members.filter((m) => m.state === "active" || m.state === "pending").map((m) => String(m.dealer_id));
}

async function homeStore(admin: SupabaseClient, ctx: CallerContext): Promise<{ point: { lat: number; lng: number } | null; name: string | null; address: string | null }> {
  const rooftops = (await loadTenantRooftops(admin, ctx.tenantId)) ?? [];
  const r = rooftops.find((x) => x.id === ctx.rooftopId) ?? (rooftops.length === 1 && rooftops[0].source === "profile" ? rooftops[0] : undefined);
  if (!r) return { point: null, name: null, address: null };
  let pt = r.point;
  if (!pt) {
    const { data } = await admin.from("autospy_directory").select("lat, lng").eq("id", r.id).maybeSingle();
    const a = Number(data?.lat), b = Number(data?.lng);
    if (data && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180) pt = { lat: a, lng: b };
  }
  return { point: pt, name: r.name, address: rooftopAddressLine(r) };
}

const toDealer = (r: Record<string, unknown>): DirectoryDealer => ({
  id: String(r.id), name: String(r.name), address: (r.address as string) ?? null, city: (r.city as string) ?? null,
  state: (r.state as string) ?? null, zip: (r.zip as string) ?? null, domain: (r.domain as string) ?? null,
  franchises: (r.franchises as string[]) ?? [], groupId: (r.group_id as string) ?? null,
  location: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
  coverage: (r.coverage as DirectoryDealer["coverage"]) ?? "pending",
});

async function ownListings(admin: SupabaseClient, ctx: CallerContext): Promise<OwnListingRow[]> {
  const { data } = await admin.from("vehicle_listings").select(OWN_LISTING_COLUMNS)
    .eq("tenant_id", ctx.tenantId).is("archived_at", null).limit(2000);
  const { data: feedRows, error: feedError } = await admin.from("store_inventory").select(FEED_PRESENCE_COLUMNS)
    .eq("store_id", ctx.rooftopId).not("listing_id", "is", null).limit(5000);
  if (feedError) throw new Error("feed_presence_unavailable");
  const held = feedHeldListingIds((feedRows ?? []) as FeedPresenceRow[]);
  const rows = ((data ?? []) as OwnListingRow[]).filter((r) => listingInRooftop(r, ctx.rooftopId, ctx.tenantId) && isOwnSubject(r) && !held.has(r.id));
  // Stock numbers live on vehicle_files, not vehicle_listings.
  const vins = [...new Set(rows.map((r) => String(r.vin).toUpperCase()))];
  if (!vins.length) return rows;
  const { data: files } = await admin.from("vehicle_files").select("vin, stock_number, updated_at")
    .eq("tenant_id", ctx.tenantId).in("vin", vins).not("stock_number", "is", null).order("updated_at", { ascending: false }).limit(4000);
  const stock = new Map<string, string>();
  for (const f of files ?? []) {
    const v = String(f.vin).toUpperCase(), s = String(f.stock_number).trim();
    if (s && !stock.has(v)) stock.set(v, s);
  }
  return rows.map((r) => ({ ...r, stock_number: stock.get(String(r.vin).toUpperCase()) ?? null }));
}

// Discovery

const directorySearch: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const radius = validRadius(body.radiusMiles);
  if (radius == null) return bad("radius_invalid");
  let origin: { lat: number; lng: number } | null;
  const home = await homeStore(admin, ctx);
  const originInfo = body.origin === "zip"
    ? { kind: "zip", label: `ZIP ${String(body.zip ?? "").trim()}`, address: null as string | null }
    : { kind: "dealership", label: home.name ?? "Our dealership", address: home.address };
  if (body.origin === "zip") {
    if (!isValidZip(body.zip)) return bad("zip_invalid");
    const { data } = await admin.from("autospy_zip_centroids").select("lat, lng").eq("zip", String(body.zip).trim()).maybeSingle();
    origin = data ? { lat: Number(data.lat), lng: Number(data.lng) } : null;
    if (!origin) return ok({ state: "geocode_unavailable", originInfo, results: [] });
  } else {
    origin = home.point;
    if (!origin) return ok({ state: "home_address_missing", originInfo, results: [] });
  }

  // Conservative spherical search envelope, including Alaska/dateline and polar
  // origins. Filter on unrounded great-circle distance after bounded keyset reads.
  if (!isValidPoint(origin)) return ok({ state: "geocode_unavailable", originInfo, results: [] });
  const rad = Math.PI / 180;
  const angular = radius / 3958.7613;
  const dLat = angular / rad;
  const minLat = Math.max(-90, origin.lat - dLat - 0.000001);
  const maxLat = Math.min(90, origin.lat + dLat + 0.000001);
  const dLng = minLat <= -90 || maxLat >= 90 ? 180 :
    Math.asin(Math.min(1, Math.sin(angular) / Math.cos(origin.lat * rad))) / rad + 0.000001;
  const lo = origin.lng - dLng, hi = origin.lng + dLng;
  const candidates: DirectoryDealer[] = [];
  let after: string | null = null;
  const pageSize = 500, maxCandidates = 20_000;
  while (true) {
    let query = admin.from("autospy_directory").select("*").gte("lat", minLat).lte("lat", maxLat).order("id", { ascending: true }).limit(pageSize);
    if (dLng < 180) {
      if (lo < -180) query = query.or(`lng.gte.${lo + 360},lng.lte.${hi}`);
      else if (hi > 180) query = query.or(`lng.gte.${lo},lng.lte.${hi - 360}`);
      else query = query.gte("lng", lo).lte("lng", hi);
    }
    if (after !== null) query = query.gt("id", after);
    const { data, error } = await query;
    if (error || !data) return ok({ state: "directory_unavailable", results: [] });
    if (candidates.length + data.length > maxCandidates) return ok({ state: "search_too_broad", origin, originInfo, radiusMiles: radius, results: [] });
    candidates.push(...data.map(toDealer));
    if (data.length < pageSize) break;
    const last = data[data.length - 1]?.id;
    if (typeof last !== "string" || last === after) return ok({ state: "directory_unavailable", results: [] });
    after = last;
  }
  const { data: homeDir } = await admin.from("autospy_directory").select("group_id").eq("id", ctx.rooftopId).maybeSingle();
  const results = filterDirectory(candidates, {
    origin, radiusMiles: radius, oem, homeRooftopId: ctx.rooftopId, homeGroupId: (homeDir?.group_id as string) ?? null,
    hideOwnGroup: true, sameBrandOnly: true, sort: body.sort === "name" ? "name" : "distance",
  });
  return ok({ state: results.length ? "ok" : "no_results", origin, originInfo, radiusMiles: radius, distanceBasis: "straight_line_miles", results });
};

const dealerDetail: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors && !ctx.caps.canViewReports) return forbidden();
  const id = str(body.dealerId);
  if (!id) return bad("dealer_required");
  const { data } = await admin.from("autospy_directory").select("*").eq("id", id).maybeSingle();
  if (!data) return notFound();
  return ok({ dealer: { ...toDealer(data), provider: data.provider, refreshedAt: data.refreshed_at } });
};

// Watchlist

const watchlistGet: OpHandler = async ({ ctx, body, admin }) => {
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const wl = await loadWatchlist(admin, ctx, oem);
  if (!wl) return ok({ watchlist: null, members: [], settings: DEFAULT_SETTINGS });
  const { data: capacity } = await admin.rpc("autospy_v2_competitor_capacity", { p_tenant: ctx.tenantId, p_rooftop: ctx.rooftopId, p_oem: oem });
  return ok({ watchlist: { ...wl, settings: undefined }, members: await loadMembers(admin, wl.id), settings: { ...DEFAULT_SETTINGS, ...wl.settings }, capacity: capacity ?? null });
};

const watchlistSave: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const radius = body.radiusMiles === undefined ? 50 : validRadius(body.radiusMiles);
  if (radius == null) return bad("radius_invalid");
  const ids = Array.isArray(body.dealerIds) ? Array.from(new Set(body.dealerIds.filter((x): x is string => typeof x === "string"))) : [];
  if (ids.includes(ctx.rooftopId)) return bad("cannot_watch_own_rooftop");
  if (ids.length > 25) return bad("too_many_dealers", { max: 25 });
  const { data: known } = ids.length ? await admin.from("autospy_directory").select("id, franchises, group_id, coverage").in("id", ids) : { data: [] };
  if ((known ?? []).length !== ids.length) return bad("unknown_dealer");

  let wl = await loadWatchlist(admin, ctx, oem);
  // Every write is re-checked here: same OEM by franchise record, never the
  // store's own group, and an unsupported dealer cannot be newly added.
  const prior = new Set(wl ? (await loadMembers(admin, wl.id)).map((m) => String(m.dealer_id)) : []);
  const { data: homeRow } = await admin.from("autospy_directory").select("group_id").eq("id", ctx.rooftopId).maybeSingle();
  for (const r of known ?? []) {
    const why = watchIneligibility(
      { id: String(r.id), franchises: (r.franchises as string[]) ?? [], groupId: (r.group_id as string) ?? null, coverage: r.coverage as DirectoryDealer["coverage"] },
      { rooftopId: ctx.rooftopId, groupId: (homeRow?.group_id as string) ?? null, oem },
      prior.has(String(r.id)),
    );
    if (why) return bad(`dealer_${why}`, { dealerId: r.id });
  }
  const expected = typeof body.expectedVersion === "number" ? body.expectedVersion : null;
  if (wl && expected != null && wl.version !== expected) return json(409, { error: "version_conflict", version: wl.version });
  const settings = {
    origin_kind: body.origin === "zip" ? "zip" : "dealership", origin_zip: body.origin === "zip" && isValidZip(body.zip) ? body.zip : null,
    radius_miles: radius, same_brand_only: body.sameBrandOnly !== false, hide_own_group: body.hideOwnGroup !== false,
  };
  if (!wl) {
    const { data, error } = await admin.from("autospy_watchlists").insert({ tenant_id: ctx.tenantId, rooftop_id: ctx.rooftopId, oem, ...settings, updated_by: ctx.userId, settings: DEFAULT_SETTINGS }).select("*").single();
    if (error) return json(500, { error: "save_failed" });
    wl = data as WatchlistRow;
  }
  // Selection, settings and version change in one transaction that also
  // enforces the rooftop's competitor allowance; nothing is silently trimmed.
  const { data: saved, error } = await admin.rpc("autospy_watchlist_select_competitors", {
    p_tenant: ctx.tenantId, p_rooftop: ctx.rooftopId, p_oem: oem, p_watchlist: wl.id, p_expected_version: wl.version,
    p_dealer_ids: ids, p_settings: settings, p_actor: ctx.userId,
  });
  if (error) {
    const code = String(error.message ?? "");
    if (code === "version_conflict") return json(409, { error: "version_conflict" });
    if (code === "competitor_capacity_exceeded" || code === "competitor_capacity_unavailable") {
      const { data: capacity } = await admin.rpc("autospy_v2_competitor_capacity", { p_tenant: ctx.tenantId, p_rooftop: ctx.rooftopId, p_oem: oem });
      return json(409, { error: code, capacity: capacity ?? null });
    }
    return json(500, { error: "save_failed" });
  }
  if (!saved) return json(500, { error: "save_failed" });
  return watchlistGet({ ctx, body: { oem }, admin });
};

const watchlistActivate: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const wl = await loadWatchlist(admin, ctx, oem);
  if (!wl) return bad("no_watchlist");
  const members = await loadMembers(admin, wl.id);
  if (members.length === 0) return bad("no_dealers_selected");
  const { data: capacity } = await admin.rpc("autospy_v2_competitor_capacity", { p_tenant: ctx.tenantId, p_rooftop: ctx.rooftopId, p_oem: oem });
  if (!capacity) return json(409, { error: "competitor_capacity_unavailable", capacity: null });
  if ((capacity as { overLimit?: unknown }).overLimit !== false) return json(409, { error: "competitor_capacity_exceeded", capacity });
  // Starting monitoring is not a purchase and records no payment; access was
  // already decided from the verified entitlement before this ran.
  await admin.from("autospy_watchlists").update({ status: "active", activated_at: new Date().toISOString(), activated_by: ctx.userId, version: wl.version + 1 }).eq("id", wl.id);
  await audit(admin, ctx, "watchlist_activated", oem, { status: wl.status }, { status: "active", dealers: members.map((m) => m.dealer_id) });
  return ok({ status: "active", baseline: "pending", note: "first_observation_sets_baseline" });
};

const memberSetState: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors) return forbidden();
  const oem = scopeOem(ctx, body);
  const dealerId = str(body.dealerId);
  const to = body.state;
  if (!oem || !dealerId || (to !== "paused" && to !== "active" && to !== "removed")) return bad("invalid_request");
  const wl = await loadWatchlist(admin, ctx, oem);
  if (!wl) return notFound();
  const { data: m } = await admin.from("autospy_watchlist_members").select("state").eq("watchlist_id", wl.id).eq("dealer_id", dealerId).maybeSingle();
  if (!m || m.state === "removed") return notFound();
  // Resuming re-baselines: the gap while paused is never reported as overnight changes.
  const next = to === "active" ? "pending" : to;
  await admin.from("autospy_watchlist_members").update({ state: next, changed_at: new Date().toISOString(), baseline_at: to === "active" ? null : undefined })
    .eq("watchlist_id", wl.id).eq("dealer_id", dealerId);
  await audit(admin, ctx, `member_${to}`, dealerId, { state: m.state }, { state: next });
  return ok({ dealerId, state: next });
};

// Settings and recipients

const settingsSave: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors && !ctx.caps.canManageRecipients) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const v = validateSettings(body.settings);
  if (!v.ok) return bad("settings_invalid", { errors: v.errors });
  const wl = await loadWatchlist(admin, ctx, oem);
  if (!wl) return bad("no_watchlist");
  const before = { ...DEFAULT_SETTINGS, ...wl.settings };
  if (!ctx.caps.canManageRecipients && JSON.stringify(before.recipientUserIds) !== JSON.stringify(v.value.recipientUserIds)) return forbidden();
  if (v.value.recipientUserIds.length) {
    const { data: members } = await admin.from("tenant_members").select("user_id").eq("tenant_id", ctx.tenantId).in("user_id", v.value.recipientUserIds);
    const valid = new Set((members ?? []).map((m) => String(m.user_id)));
    const refused = v.value.recipientUserIds.filter((u) => !valid.has(u));
    if (refused.length) return bad("recipients_not_staff", { refused });
  }
  const expected = typeof body.expectedVersion === "number" ? body.expectedVersion : wl.version;
  if (expected !== wl.version) return json(409, { error: "version_conflict", version: wl.version });
  await admin.from("autospy_watchlists").update({ settings: v.value, version: wl.version + 1, updated_by: ctx.userId, updated_at: new Date().toISOString() }).eq("id", wl.id);
  await audit(admin, ctx, "settings_saved", oem, before, v.value);
  return ok({ settings: v.value, version: wl.version + 1 });
};

const recipientSearch: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageRecipients) return forbidden();
  const q = (str(body.q, 80) ?? "").toLowerCase();
  const { data: members } = await admin.from("tenant_members").select("user_id, role").eq("tenant_id", ctx.tenantId).not("user_id", "is", null).limit(500);
  const ids = (members ?? []).map((m) => String(m.user_id));
  const { data: profiles } = ids.length ? await admin.from("profiles").select("user_id, display_name").in("user_id", ids) : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [String(p.user_id), String(p.display_name ?? "")]));
  const rows = (members ?? []).map((m) => ({ userId: String(m.user_id), role: m.role as string | null, name: names.get(String(m.user_id)) || null }))
    .filter((r) => !q || (r.name ?? "").toLowerCase().includes(q) || (r.role ?? "").toLowerCase().includes(q)).slice(0, 50);
  return ok({ recipients: rows });
};

// Positions

const positions: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewComparisons) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const own = await ownListings(admin, ctx);
  const wanted = Array.isArray(body.listingIds) ? new Set(body.listingIds.filter((x): x is string => typeof x === "string" && UUID.test(x))) : null;
  const eligible = own.filter((r) => !wanted || wanted.has(r.id)).map((r) => r.id);
  if (eligible.length === 0) return ok({ positions: [], listings: [], dealerNames: {} });
  const { data } = await admin.from("autospy_positions").select("listing_id, position, calculated_at")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("oem", oem).in("listing_id", eligible.slice(0, 500));
  // Condition is rechecked at read time: a listing that stopped being new is
  // already out of `eligible`, whatever a stored position says.
  const list = (data ?? []).map((r) => r.position as PricePosition);
  const dealerIds = [...new Set(list.map((p) => p.lowestCompetitorRooftopId).filter((x): x is string => !!x))];
  const { data: names } = dealerIds.length ? await admin.from("autospy_directory").select("id, name").in("id", dealerIds) : { data: [] };
  const keep = new Set(eligible.slice(0, 500));
  return ok({
    positions: list,
    listings: own.filter((r) => keep.has(r.id)).map((r) => ({ id: r.id, vin: r.vin, ymm: r.ymm, trim: r.trim, stockNumber: r.stock_number ?? null, priceCents: ownPrice(r).advertisedCents, heroImageUrl: r.hero_image_url ?? null })),
    dealerNames: Object.fromEntries((names ?? []).map((n) => [String(n.id), String(n.name)])),
  });
};

// One authenticated market snapshot for the national dashboard. Reads stored
// own listings and unexpired competitor observations for the active watchlist;
// it never calls a provider, so navigation and refresh cost nothing.
const nationalSnapshot: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewComparisons) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  let own: OwnListingRow[];
  try { own = (await ownListings(admin, ctx)).filter((r) => canonicalOem(ownBuild(r).make ?? "") === oem).slice(0, 500); }
  catch { return json(503, { error: "comparison_unavailable" }); }
  const watch = await loadWatchlist(admin, ctx, oem);
  const members = watch && watch.status === "active" ? (await loadMembers(admin, watch.id)).filter((m) => m.state === "active").map((m) => String(m.dealer_id)) : [];
  const home = await homeStore(admin, ctx);
  const vins = [...new Set(own.map((r) => String(r.vin).toUpperCase()))];
  const { data: stock } = vins.length
    ? await admin.from("store_inventory").select("vin, inventory_date, first_seen_at").eq("store_id", ctx.rooftopId).in("vin", vins)
    : { data: [] as Record<string, unknown>[] };
  const since = new Map<string, string>();
  for (const r of stock ?? []) { const d = (r.inventory_date as string) ?? (r.first_seen_at as string) ?? null; if (d) since.set(String(r.vin).toUpperCase(), d); }
  const ageDays = (vin: string) => { const d = since.get(vin.toUpperCase()); const n = d ? Math.floor((Date.now() - Date.parse(d)) / 86_400_000) : NaN; return Number.isFinite(n) && n >= 0 ? n : null; };
  const [dirs, runs, obs] = await Promise.all([
    members.length ? admin.from("autospy_directory").select("id, name, lat, lng").in("id", members) : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    members.length ? admin.from("autospy_collection_runs").select("dealer_id, status, reason, completed_at").in("dealer_id", members).order("started_at", { ascending: false }).limit(members.length * 3) : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    members.length ? admin.from("autospy_observations").select("id, dealer_id, listing_instance_id, vin, observed_at, price, build, source_url, msrp_cents")
      .in("dealer_id", members).gt("expires_at", new Date().toISOString()).order("observed_at", { ascending: false }).limit(5000) : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
  ]);
  if (dirs.error || runs.error || obs.error) return json(503, { error: "comparison_unavailable" });
  const lastRun = new Map<string, { status: string; reason: string | null; completedAt: string | null }>();
  for (const r of runs.data ?? []) {
    const id = String(r.dealer_id);
    if (!lastRun.has(id)) lastRun.set(id, { status: String(r.status), reason: (r.reason as string) ?? null, completedAt: (r.completed_at as string) ?? null });
  }
  const dealers = (dirs.data ?? []).map((d) => {
    const pt = { lat: Number(d.lat), lng: Number(d.lng) };
    const run = lastRun.get(String(d.id)) ?? null;
    return { id: String(d.id), name: String(d.name), distanceMiles: home.point && isValidPoint(pt) ? Math.round(haversineMiles(home.point, pt) * 10) / 10 : null, lastRun: run };
  });
  const seen = new Set<string>();
  const observations = [];
  for (const o of obs.data ?? []) {
    const key = `${o.dealer_id}|${o.listing_instance_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    observations.push({ id: String(o.id), dealerId: String(o.dealer_id), vin: String(o.vin), observedAt: String(o.observed_at), price: o.price, build: o.build, sourceUrl: (o.source_url as string) ?? null, msrpCents: o.msrp_cents == null ? null : Number(o.msrp_cents) });
  }
  return ok({
    snapshot: { oem, rooftopId: ctx.rooftopId, rooftopName: home.name, watchlistActive: !!watch && watch.status === "active", generatedAt: new Date().toISOString() },
    own: own.map((r) => ({ id: r.id, vin: r.vin, stockNumber: r.stock_number ?? null, build: ownBuild(r), price: ownPrice(r), heroImageUrl: r.hero_image_url ?? null, ageDays: ageDays(String(r.vin)) })),
    dealers,
    observations,
  });
};

const positionDetail: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewComparisons) return forbidden();
  const requestedOem = typeof body.oem === "string" ? canonicalOem(body.oem) : null;
  const listingId = str(body.listingId);
  if (!listingId || !UUID.test(listingId)) return bad("listing_required");
  const own = (await ownListings(admin, ctx)).find((r) => r.id === listingId);
  if (!own) return notFound();
  const oem = canonicalOem(ownBuild(own).make ?? "");
  if (!oem || !ctx.caps.oems.includes(oem) || (body.oem != null && requestedOem !== oem)) return notFound();
  const watch = await loadWatchlist(admin, ctx, oem);
  if (!watch || watch.status !== "active") return ok({ position: null, evidence: [], dealerNames: {} });
  const allowed = new Set((await loadMembers(admin, watch.id)).filter(m => m.state === "active").map(m => String(m.dealer_id)));
  const { data, error: positionError } = await admin.from("autospy_positions").select("position").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("oem", oem).eq("listing_id", listingId).maybeSingle();
  if (positionError) return json(503, { error: "comparison_unavailable" });
  const position = (data?.position as PricePosition | undefined) ?? null;
  const refs = position?.evidenceRefs ?? [];
  if (position && (position.subject.tenantId !== ctx.tenantId || position.subject.rooftopId !== ctx.rooftopId || position.subject.oem !== oem || position.subject.vin !== own.vin || position.subject.listingInstanceId !== listingId)) return notFound();
  if (position?.lowestCompetitorRooftopId && !allowed.has(position.lowestCompetitorRooftopId)) return ok({ position: null, evidence: [], dealerNames: {} });
  const { data: evidence, error: evidenceError } = refs.length && allowed.size
    ? await admin.from("autospy_observations").select("id, dealer_id, listing_instance_id, vin, observed_at, fetched_at, price, build, stock, source_url, expires_at, autospy_directory(name, domain)").in("id", refs.slice(0, 100)).in("dealer_id", [...allowed]).gt("expires_at", new Date().toISOString())
    : { data: [], error: null };
  if (evidenceError) return json(503, { error: "comparison_unavailable" });
  if (refs.length && (evidence ?? []).length !== new Set(refs).size) return ok({ position: null, evidence: [], dealerNames: {} });
  const broaderIds = Array.from(new Set((position?.broaderComparisons ?? []).filter(b => allowed.has(b.rooftopId)).map((b) => b.rooftopId))).slice(0, 50);
  const { data: dirs } = broaderIds.length ? await admin.from("autospy_directory").select("id, name").in("id", broaderIds) : { data: [] };
  return ok({
    position: position ? { ...position, broaderComparisons: (position.broaderComparisons ?? []).filter(b => allowed.has(b.rooftopId)) } : null,
    evidence: (evidence ?? []).filter((e) => !e.expires_at || Date.parse(String(e.expires_at)) > Date.now()),
    dealerNames: Object.fromEntries((dirs ?? []).map((d) => [String(d.id), String(d.name)])),
  });
};

// Changes

const changesList: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewReports) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const dealers = await selectedDealerIds(admin, ctx, oem);
  const only = str(body.dealerId);
  const scope = only ? dealers.filter((d) => d === only) : dealers;
  if (scope.length === 0) return ok({ events: [], reviews: [] });
  let q = admin.from("autospy_change_events").select("*, autospy_directory(name)").in("dealer_id", scope).order("window_to", { ascending: false }).limit(200);
  const from = str(body.from);
  const to = str(body.to);
  if (from) q = q.gte("window_to", from);
  if (to) q = q.lte("window_to", to);
  const { data } = await q;
  const ids = (data ?? []).map((e) => String(e.id));
  const { data: reviews } = ids.length
    ? await admin.from("autospy_event_reviews").select("event_id, state, assigned_to, version").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).in("event_id", ids)
    : { data: [] };
  const facts = await eventFacts(admin, (data ?? []).map((e) => String(e.new_observation_id)), []);
  return ok({ events: data ?? [], reviews: reviews ?? [], builds: facts.builds });
};


// Display facts for events: the competitor's build from the newer observation
// and the dealer's directory name. Read-only; nothing is recomputed.
async function eventFacts(admin: SupabaseClient, obsIds: string[], dealerIds: string[]) {
  const [{ data: obs }, { data: dirs }] = await Promise.all([
    obsIds.length ? admin.from("autospy_observations").select("id, build, stock").in("id", obsIds.slice(0, 500)) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    dealerIds.length ? admin.from("autospy_directory").select("id, name").in("id", dealerIds.slice(0, 200)) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  return {
    builds: Object.fromEntries((obs ?? []).map((o) => [String(o.id), { ...(o.build as Record<string, unknown>), stock: o.stock ?? null }])),
    dealerNames: Object.fromEntries((dirs ?? []).map((d) => [String(d.id), String(d.name)])),
  };
}

const changeDetail: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewReports) return forbidden();
  const oem = scopeOem(ctx, body);
  const id = str(body.eventId, 400);
  if (!oem || !id) return bad("event_required");
  const dealers = await selectedDealerIds(admin, ctx, oem);
  const { data: ev } = await admin.from("autospy_change_events").select("*, autospy_directory(name, domain)").eq("id", id).maybeSingle();
  if (!ev || !dealers.includes(String(ev.dealer_id))) return notFound();
  const { data: obs } = await admin.from("autospy_observations").select("id, observed_at, fetched_at, price, build, stock, source_url").in("id", [ev.old_observation_id, ev.new_observation_id]);
  const { data: report } = await admin.from("autospy_reports").select("report").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).order("generated_at", { ascending: false }).limit(14);
  const impacts = new Set<string>();
  for (const r of report ?? []) for (const e of ((r.report as { events?: { id: string; affectedOwnListingIds: string[] }[] })?.events ?? [])) if (e.id === id) e.affectedOwnListingIds.forEach((x) => impacts.add(x));
  const allOwn = ctx.caps.canViewComparisons ? await ownListings(admin, ctx) : [];
  const ownRows = allOwn.filter((o) => impacts.has(o.id));
  const compBuild = (obs ?? []).find((o) => o.id === ev.new_observation_id)?.build as Partial<BuildIdentity> | undefined;
  const ownExcluded = compBuild
    ? allOwn.filter((o) => !impacts.has(o.id)).flatMap((o) => {
        const b = ownBuild(o);
        const why = broaderDifference(b, { year: null, make: null, model: null, trim: null, drivetrain: null, powertrain: null, body: null, options: null, ...compBuild });
        return why ? [{ id: o.id, label: [b.model, b.trim].filter(Boolean).join(" ") || "Vehicle", stockNumber: o.stock_number ?? null, difference: why }] : [];
      }).slice(0, 20)
    : [];
  const { data: pos } = ownRows.length
    ? await admin.from("autospy_positions").select("listing_id, position").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).in("listing_id", ownRows.map((o) => o.id))
    : { data: [] };
  const posBy = new Map((pos ?? []).map((r) => [String(r.listing_id), r.position as PricePosition]));
  const own = ownRows.map((o) => ({
    id: o.id, vin: o.vin, ymm: o.ymm, trim: o.trim, stockNumber: o.stock_number ?? null, heroImageUrl: o.hero_image_url ?? null, priceCents: ownPrice(o).advertisedCents,
    position: posBy.get(o.id) ?? null,
  }));
  const { data: review } = await admin.from("autospy_event_reviews").select("state, assigned_to, version").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("event_id", id).maybeSingle();
  return ok({ event: ev, observations: obs ?? [], ownImpacts: own, ownImpactsNoLongerEligible: ctx.caps.canViewComparisons ? impacts.size - own.length : null, ownImpactCount: impacts.size, ownExcluded, review: review ?? null });
};

const eventReview: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canRequestReview) return forbidden();
  const id = str(body.eventId, 400);
  const state = body.state;
  if (!id || !["acknowledged", "assigned", "done"].includes(String(state))) return bad("invalid_request");
  const assignee = typeof body.assignedTo === "string" && UUID.test(body.assignedTo) ? body.assignedTo : null;
  if (state === "assigned" && !assignee) return bad("assignee_required");
  if (assignee) {
    const { data: m } = await admin.from("tenant_members").select("user_id").eq("tenant_id", ctx.tenantId).eq("user_id", assignee).maybeSingle();
    if (!m) return bad("assignee_not_staff");
  }
  const { data: cur } = await admin.from("autospy_event_reviews").select("version").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("event_id", id).maybeSingle();
  const expected = typeof body.expectedVersion === "number" ? body.expectedVersion : cur?.version ?? 0;
  if ((cur?.version ?? 0) !== expected) return json(409, { error: "version_conflict", version: cur?.version ?? 0 });
  const row = { tenant_id: ctx.tenantId, rooftop_id: ctx.rooftopId, event_id: id, state, assigned_to: assignee, version: (cur?.version ?? 0) + 1, updated_by: ctx.userId, updated_at: new Date().toISOString() };
  const { error } = await admin.from("autospy_event_reviews").upsert(row);
  if (error) return notFound();
  await audit(admin, ctx, "event_review", id, cur ?? null, { state, assignee });
  return ok({ review: row });
};

const reviewRequest: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canRequestReview) return forbidden();
  const listingId = str(body.listingId);
  if (!listingId || !UUID.test(listingId)) return bad("listing_required");
  const own = (await ownListings(admin, ctx)).find((r) => r.id === listingId);
  if (!own) return notFound();
  const { data: open } = await admin.from("autospy_review_requests").select("id, status, created_at")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("listing_id", listingId).eq("status", "open").limit(1).maybeSingle();
  if (open) return ok({ request: open, duplicate: true, note: "price_unchanged_review_only" });
  const { data, error } = await admin.from("autospy_review_requests").insert({
    tenant_id: ctx.tenantId, rooftop_id: ctx.rooftopId, listing_id: listingId, event_id: str(body.eventId, 400), requested_by: ctx.userId, note: str(body.note, 1000),
  }).select("id, status, created_at").single();
  if (error) return json(500, { error: "save_failed" });
  await audit(admin, ctx, "price_review_requested", listingId, null, { id: data.id });
  return ok({ request: data, note: "price_unchanged_review_only" });
};

// Reports, overview, competitor profile

const reportsList: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewReports) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const { data } = await admin.from("autospy_reports").select("id, version, local_date, coverage, generated_at")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("oem", oem).order("local_date", { ascending: false }).limit(60);
  return ok({ reports: data ?? [] });
};

const reportGet: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewReports) return forbidden();
  const id = str(body.reportId, 400);
  if (!id) return bad("report_required");
  let q = admin.from("autospy_reports").select("id, version, report, generated_at").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("id", id);
  if (typeof body.version === "number") q = q.eq("version", body.version);
  const { data } = await q.order("version", { ascending: false }).limit(1).maybeSingle();
  if (!data) return notFound();
  const { data: delivery } = await admin.from("autospy_outbox").select("channel, status, attempts, sent_at, recipient_user_id").eq("report_id", id).eq("report_version", data.version);
  const rep = data.report as { events?: Array<{ newObservationId: string }>; selectedDealerIds?: string[] };
  const facts = await eventFacts(admin, (rep.events ?? []).map((e) => e.newObservationId), rep.selectedDealerIds ?? []);
  return ok({ report: data.report, version: data.version, generatedAt: data.generated_at, delivery: ctx.caps.canManageRecipients ? delivery ?? [] : [], ...facts });
};

const overview: OpHandler = async ({ ctx, body, admin }) => {
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const wl = await loadWatchlist(admin, ctx, oem);
  const members = wl ? await loadMembers(admin, wl.id) : [];
  const ids = members.map((m) => String(m.dealer_id));
  const { data: runs } = ids.length
    ? await admin.from("autospy_collection_runs").select("dealer_id, status, reason, completed_at").in("dealer_id", ids).order("started_at", { ascending: false }).limit(ids.length * 3)
    : { data: [] };
  const latest = new Map<string, Record<string, unknown>>();
  for (const r of runs ?? []) if (!latest.has(String(r.dealer_id))) latest.set(String(r.dealer_id), r);
  const { data: lastReport } = ctx.caps.canViewReports
    ? await admin.from("autospy_reports").select("id, version, local_date, coverage, report").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("oem", oem).order("generated_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const own = ctx.caps.canViewComparisons ? await ownListings(admin, ctx) : [];
  const { data: pos } = own.length
    ? await admin.from("autospy_positions").select("position").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).in("listing_id", own.map((o) => o.id).slice(0, 500))
    : { data: [] };
  const counts = { eligible: own.length, competitive: 0, reviewPrice: 0, needsEvidence: 0 };
  for (const p of (pos ?? []).map((r) => r.position as PricePosition)) {
    if (p.state !== "ready" && p.state !== "ambiguous_price") counts.needsEvidence++;
    else if ((p.gapCents ?? 0) > 0) counts.reviewPrice++;
    else if (p.gapCents != null) counts.competitive++;
  }
  counts.needsEvidence += Math.max(0, own.length - (pos ?? []).length);
  return ok({
    oem,
    watchlist: wl ? { status: wl.status, version: wl.version, radiusMiles: wl.radius_miles, activatedAt: wl.activated_at } : null,
    dealers: members.map((m) => ({ ...m, lastRun: latest.get(String(m.dealer_id)) ?? null })),
    counts,
    lastReport: lastReport ? { id: lastReport.id, version: lastReport.version, localDate: lastReport.local_date, coverage: lastReport.coverage, eventCount: ((lastReport.report as { events?: unknown[] })?.events ?? []).length, impactCount: ((lastReport.report as { distinctAffectedOwnListingIds?: unknown[] })?.distinctAffectedOwnListingIds ?? []).length } : null,
  });
};

const dealerProfile: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canViewReports && !ctx.caps.canManageCompetitors) return forbidden();
  const oem = scopeOem(ctx, body);
  const id = str(body.dealerId);
  if (!oem || !id) return bad("dealer_required");
  const wl = await loadWatchlist(admin, ctx, oem);
  const members = wl ? await loadMembers(admin, wl.id) : [];
  const member = members.find((m) => String(m.dealer_id) === id);
  if (!member) return notFound();
  const [{ data: inv }, { data: events }, { data: runs }] = await Promise.all([
    admin.from("autospy_observations").select("id, listing_instance_id, vin, observed_at, price, build, stock").eq("dealer_id", id).order("observed_at", { ascending: false }).limit(1000),
    admin.from("autospy_change_events").select("*").eq("dealer_id", id).order("window_to", { ascending: false }).limit(100),
    admin.from("autospy_collection_runs").select("status, reason, started_at, completed_at, row_count, skipped, pages").eq("dealer_id", id).order("started_at", { ascending: false }).limit(14),
  ]);
  const latest = new Map<string, Record<string, unknown>>();
  for (const o of inv ?? []) if (!latest.has(String(o.listing_instance_id))) latest.set(String(o.listing_instance_id), o);
  return ok({ member, inventory: [...latest.values()], events: events ?? [], runs: runs ?? [] });
};

// Administration (AD01-AD08)
// One read for the admin pages. Status words come from stored rows, never from
// configuration alone: a configured provider is "configured", a successful
// stored run or send is "tested" with its timestamp, and nothing here can say
// "live verified". Secrets are reported only as present or absent.

const envOn = (k: string) => (Deno.env.get(k) ?? "").trim().toLowerCase() === "true";
const envSet = (k: string) => !!(Deno.env.get(k) ?? "").trim();

const adminSummary: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors && !ctx.caps.canManageSubscription) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const [{ data: tenant }, tenantRoofs, { data: ents }, wl, home] = await Promise.all([
    admin.from("tenants").select("name").eq("id", ctx.tenantId).maybeSingle(),
    loadTenantRooftops(admin, ctx.tenantId),
    admin.from("autospy_entitlements").select("rooftop_id, oem, plan, status, paid_through, source, updated_at").eq("tenant_id", ctx.tenantId),
    loadWatchlist(admin, ctx, oem),
    homeStore(admin, ctx),
  ]);
  const roofs = (tenantRoofs ?? []).filter((r) => r.source !== "tenant");
  const storeName = (id: string) => roofs.find((r) => r.id === id)?.name ?? null;
  const cross = ctx.caps.canManageSubscription;
  const rooftopIds = cross ? Array.from(new Set([ctx.rooftopId, ...roofs.map((r) => r.id)])) : [ctx.rooftopId];
  const rooftops = rooftopIds.map((id) => ({
    rooftopId: id,
    name: storeName(id) ?? (id === ctx.rooftopId ? home.name : null),
    entitlements: (ents ?? []).filter((e) => e.rooftop_id === id).map((e) => ({ oem: e.oem, plan: e.plan, status: e.status, paidThrough: e.paid_through, source: e.source, updatedAt: e.updated_at })),
  }));

  const members = wl ? await loadMembers(admin, wl.id) : [];
  const ids = members.map((m) => String(m.dealer_id));
  const [{ data: runs }, { data: obs }, { data: report }, { data: sent }, { data: auditRows }] = await Promise.all([
    ids.length ? admin.from("autospy_collection_runs").select("dealer_id, status, reason, completed_at").in("dealer_id", ids).order("started_at", { ascending: false }).limit(ids.length * 3) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ids.length ? admin.from("autospy_observations").select("dealer_id, observed_at").in("dealer_id", ids).not("observed_at", "is", null).order("observed_at", { ascending: false }).limit(300) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    admin.from("autospy_reports").select("id, version, coverage, generated_at").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).order("generated_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("autospy_outbox").select("channel, sent_at").eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("status", "sent").order("sent_at", { ascending: false }).limit(1),
    admin.from("autospy_audit").select("action, actor_kind, actor_id, rooftop_id, subject, created_at").eq("tenant_id", ctx.tenantId).order("created_at", { ascending: false }).limit(100),
  ]);
  const lastRun = new Map<string, Record<string, unknown>>();
  for (const r of runs ?? []) if (!lastRun.has(String(r.dealer_id))) lastRun.set(String(r.dealer_id), r);
  const lastObs = new Map<string, string>();
  for (const o of obs ?? []) if (!lastObs.has(String(o.dealer_id))) lastObs.set(String(o.dealer_id), String(o.observed_at));
  const okRun = (runs ?? []).find((r) => r.status === "fresh" || r.status === "baseline_pending");

  return ok({
    oem,
    group: { tenantId: ctx.tenantId, name: (tenant?.name as string | undefined) ?? null },
    rooftop: { rooftopId: ctx.rooftopId, name: home.name, address: home.address, geocoded: home.point != null },
    rooftops,
    crossRooftop: cross,
    watchlist: wl ? { version: wl.version, status: wl.status, radiusMiles: wl.radius_miles, origin: wl.origin_kind, originZip: wl.origin_zip, sameBrandOnly: wl.same_brand_only, hideOwnGroup: wl.hide_own_group, settings: wl.settings } : null,
    competitors: members.map((m) => {
      const d = (m.autospy_directory ?? {}) as Record<string, unknown>;
      const run = lastRun.get(String(m.dealer_id));
      return { dealerId: String(m.dealer_id), name: (d.name as string) ?? null, coverage: (d.coverage as string) ?? "pending", state: m.state, lat: d.lat ?? null, lng: d.lng ?? null,
        lastRunStatus: (run?.status as string) ?? null, lastRunAt: (run?.completed_at as string) ?? null, latestObservationAt: lastObs.get(String(m.dealer_id)) ?? null };
    }),
    latestReport: report ? { id: report.id, version: report.version, coverage: report.coverage, generatedAt: report.generated_at } : null,
    providers: {
      inventorySourceKey: envSet("MARKETCHECK_API_KEY"),
      emailSenderKey: envSet("RESEND_API_KEY") && envSet("AUTOSPY_DIGEST_FROM"),
      collectionEnabled: envOn("AUTOSPY_COLLECTION_ENABLED"),
      deliveryEnabled: envOn("AUTOSPY_DELIVERY_ENABLED"),
      releaseEnabled: envOn("AUTOSPY_RELEASE_ENABLED"),
    },
    evidence: {
      lastSuccessfulRunAt: (okRun?.completed_at as string) ?? null,
      lastSentAt: ((sent ?? [])[0]?.sent_at as string) ?? null,
      lastReportAt: (report?.generated_at as string) ?? null,
    },
    audit: (auditRows ?? []).filter((a) => a.rooftop_id == null || a.rooftop_id === ctx.rooftopId).slice(0, 25).map((a) => ({ action: a.action, actorKind: a.actor_kind, mine: a.actor_id === ctx.userId, subject: a.subject, at: a.created_at })),
  });
};

const adminSearchDefaultsSave: OpHandler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageCompetitors) return forbidden();
  const oem = scopeOem(ctx, body);
  if (!oem) return notFound();
  const radius = validRadius(body.radiusMiles);
  if (radius == null) return bad("radius_invalid");
  const origin = body.origin === "zip" ? "zip" : "dealership";
  if (origin === "zip" && !isValidZip(body.zip)) return bad("zip_invalid");
  const wl = await loadWatchlist(admin, ctx, oem);
  if (!wl) return bad("watchlist_required");
  if (typeof body.expectedVersion !== "number" || body.expectedVersion !== wl.version) return json(409, { error: "version_conflict", version: wl.version });
  const next = { radius_miles: radius, origin_kind: origin, origin_zip: origin === "zip" ? String(body.zip) : null };
  const { data, error } = await admin.from("autospy_watchlists").update({ ...next, version: wl.version + 1, updated_by: ctx.userId, updated_at: new Date().toISOString() })
    .eq("id", wl.id).eq("version", wl.version).select("version").maybeSingle();
  if (error) return json(500, { error: "save_failed" });
  if (!data) return json(409, { error: "version_conflict" });
  await audit(admin, ctx, "search_defaults_saved", oem, { radius_miles: wl.radius_miles, origin_kind: wl.origin_kind, origin_zip: wl.origin_zip }, next);
  return ok({ version: data.version });
};

export const OPS: Record<string, OpHandler> = {
  overview,
  admin_summary: adminSummary,
  admin_search_defaults_save: adminSearchDefaultsSave,
  directory_search: directorySearch,
  dealer_detail: dealerDetail,
  watchlist_get: watchlistGet,
  watchlist_save: watchlistSave,
  watchlist_activate: watchlistActivate,
  member_set_state: memberSetState,
  settings_save: settingsSave,
  recipient_search: recipientSearch,
  positions,
  national_snapshot: nationalSnapshot,
  position_detail: positionDetail,
  changes_list: changesList,
  change_detail: changeDetail,
  event_review: eventReview,
  review_request: reviewRequest,
  reports_list: reportsList,
  report_get: reportGet,
  dealer_profile: dealerProfile,
};
