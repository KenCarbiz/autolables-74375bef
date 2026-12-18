import { describe, expect, it } from "vitest";
import {
  CANDIDATE_SCAN_LIMIT, SEARCH_LIMIT, haversineMiles, parseCompetitorRequest, parseProspectSearch, prospectCompetitors, searchProspects, toProspect,
  type DirectoryDb, type DirectoryRow,
} from "../../../supabase/functions/autospy-studio/prospectDirectory.ts";
import { filterDirectory, haversineMiles as libHaversine, type DirectoryDealer } from "@/lib/autospy/directory";

const row = (id: string, o: Partial<DirectoryRow> = {}): DirectoryRow => ({
  id, provider: "marketcheck", provider_dealer_id: "p-" + id, name: "Dealer " + id, address: "1 Main St", city: "Norwich", state: "CT", zip: "06360",
  domain: id + ".example", franchises: ["Chevrolet"], group_id: null, lat: 41.52, lng: -72.07, coverage: "available", refreshed_at: "2026-12-12T00:00:00Z", ...o,
});

function db(rows: DirectoryRow[], fail: Partial<Record<keyof DirectoryDb, "error" | "throw">> = {}): DirectoryDb & { calls: string[] } {
  const calls: string[] = [];
  const out = <T,>(k: keyof DirectoryDb, data: T) => {
    calls.push(k);
    if (fail[k] === "throw") throw new Error("boom");
    return Promise.resolve(fail[k] === "error" ? { data: null, error: { message: "x" } } : { data, error: null });
  };
  return {
    calls,
    search: (term, limit) => out("search", rows.filter((r) => `${r.name} ${r.city} ${r.domain}`.toLowerCase().includes(term.toLowerCase())).slice(0, limit)),
    byId: (id) => out("byId", rows.find((r) => r.id === id) ?? null),
    inBox: (b, limit) => out("inBox", rows.filter((r) => r.lat !== null && r.lng !== null && r.lat >= b.minLat && r.lat <= b.maxLat && r.lng >= b.minLng && r.lng <= b.maxLng).slice(0, limit)),
  };
}

describe("prospect directory requests", () => {
  it("accepts only the exact search shape", () => {
    expect(parseProspectSearch({ query: "  Scranton   Chevrolet " })).toEqual({ query: "Scranton Chevrolet", oem: null });
    expect(parseProspectSearch({ query: "Harte", oem: "infiniti" })).toEqual({ query: "Harte", oem: "INFINITI" });
    for (const bad of [null, [], {}, { query: "a" }, { query: "x".repeat(81) }, { query: "ok", extra: 1 }, { query: "a,b)" }, { query: 'a"b' }, { query: "ok", oem: "" }, { query: 5 }])
      expect(parseProspectSearch(bad)).toBeNull();
  });
  it("accepts only bounded competitor requests", () => {
    const ok = { prospectId: "d1", oem: "chevrolet", radiusMiles: 25, sameBrandOnly: true, hideOwnGroup: false };
    expect(parseCompetitorRequest(ok)).toEqual({ ...ok, oem: "CHEVROLET" });
    for (const patch of [{ radiusMiles: 0 }, { radiusMiles: 501 }, { radiusMiles: 2.5 }, { sameBrandOnly: "yes" }, { prospectId: "" }, { extra: true }])
      expect(parseCompetitorRequest({ ...ok, ...patch })).toBeNull();
  });
});

describe("prospect identity is derived from the stored row only", () => {
  it("confirms the rooftop only with street, city, state, ZIP and a location", () => {
    expect(toProspect(row("a"), "CHEVROLET")).toMatchObject({ rooftopConfirmed: true, oemConfirmed: true, provider: { name: "marketcheck", dealerId: "p-a" } });
    for (const gap of [{ address: null }, { zip: "" }, { lat: null }, { lng: 200 }]) expect(toProspect(row("a", gap), "CHEVROLET").rooftopConfirmed).toBe(false);
    expect(toProspect(row("a"), "INFINITI").oemConfirmed).toBe(false);
    expect(toProspect(row("a"), null).oemConfirmed).toBe(false);
  });
});

describe("searchProspects", () => {
  it("labels results as directory cache with no paid lookup and filters by OEM", async () => {
    const d = db([row("a"), row("b", { franchises: ["INFINITI"], name: "Harte INFINITI" }), row("c", { name: "Harte Nissan", franchises: ["Nissan"] })]);
    const r = await searchProspects(d, { query: "Harte", oem: "INFINITI" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: "directory_cache", paidLookup: "not_performed", more: false });
    expect((r.body.results as { id: string }[]).map((x) => x.id)).toEqual(["b"]);
    expect(d.calls).toEqual(["search"]);
  });
  it("reports more results instead of returning an unbounded list", async () => {
    const rows = Array.from({ length: SEARCH_LIMIT + 3 }, (_, i) => row("d" + i));
    const r = await searchProspects(db(rows), { query: "Dealer" });
    expect((r.body.results as unknown[]).length).toBe(SEARCH_LIMIT);
    expect(r.body.more).toBe(true);
  });
  it("never turns a failed read into an empty directory", async () => {
    expect((await searchProspects(db([], { search: "error" }), { query: "Harte" })).status).toBe(503);
    expect((await searchProspects(db([], { search: "throw" }), { query: "Harte" })).status).toBe(503);
    expect((await searchProspects(db([]), { query: "x" })).status).toBe(400);
  });
});

describe("prospectCompetitors", () => {
  const home = row("home", { group_id: "g1", lat: 41.5, lng: -72.0 });
  const base = { prospectId: "home", oem: "CHEVROLET", radiusMiles: 30, sameBrandOnly: false, hideOwnGroup: true };
  it("excludes the prospect, its group when asked, and anything outside the radius", async () => {
    const rows = [home, row("sister", { group_id: "g1", lat: 41.55, lng: -72.0 }), row("near", { lat: 41.6, lng: -72.0 }),
      row("ford", { franchises: ["Ford"], lat: 41.45, lng: -72.0 }), row("dead", { coverage: "unavailable", lat: 41.52, lng: -72.05 }), row("far", { lat: 42.5, lng: -72.0 })];
    const r = await prospectCompetitors(db(rows), base);
    expect(r.status).toBe(200);
    const res = r.body.results as { id: string; eligible: boolean; ineligibleReason: string | null; distanceMiles: number }[];
    expect(res.map((x) => x.id).sort()).toEqual(["dead", "ford", "near"]);
    expect(res.find((x) => x.id === "ford")).toMatchObject({ eligible: false, ineligibleReason: "wrong_oem" });
    expect(res.find((x) => x.id === "dead")).toMatchObject({ eligible: false, ineligibleReason: "unsupported" });
    expect(res.find((x) => x.id === "near")?.eligible).toBe(true);
    const same = await prospectCompetitors(db(rows), { ...base, sameBrandOnly: true, hideOwnGroup: false });
    expect((same.body.results as { id: string }[]).map((x) => x.id).sort()).toEqual(["dead", "near", "sister"]);
  });
  it("matches the dealer watchlist filter on the same rows", async () => {
    const rows = [home, ...Array.from({ length: 60 }, (_, i) => row("r" + i, { lat: 41.5 + Math.sin(i) * 0.6, lng: -72 + Math.cos(i * 1.7) * 0.8, franchises: i % 3 ? ["Chevrolet"] : ["Ford"], group_id: i % 7 ? null : "g1" }))];
    const r = await prospectCompetitors(db(rows), { ...base, sameBrandOnly: true });
    const lib = filterDirectory(rows.map((x): DirectoryDealer => ({ id: x.id, name: x.name, address: x.address, city: x.city, state: x.state, zip: x.zip, domain: x.domain, franchises: x.franchises ?? [], groupId: x.group_id, location: x.lat === null || x.lng === null ? null : { lat: x.lat, lng: x.lng }, coverage: x.coverage })),
      { origin: { lat: 41.5, lng: -72.0 }, radiusMiles: 30, oem: "CHEVROLET", homeRooftopId: "home", homeGroupId: "g1", hideOwnGroup: true, sameBrandOnly: true, sort: "distance" });
    expect((r.body.results as { id: string; distanceMiles: number }[]).map((x) => [x.id, x.distanceMiles])).toEqual(lib.map((x) => [x.id, x.distanceMiles]));
    expect(haversineMiles({ lat: 41.5, lng: -72 }, { lat: 34, lng: -118 })).toBe(libHaversine({ lat: 41.5, lng: -72 }, { lat: 34, lng: -118 }));
  });
  it("refuses unknown, unlocated, too dense and failed reads", async () => {
    expect((await prospectCompetitors(db([home]), { ...base, prospectId: "nope" })).status).toBe(404);
    expect((await prospectCompetitors(db([row("home", { lat: null })]), base)).body.error).toBe("prospect_location_unknown");
    const dense = [home, ...Array.from({ length: CANDIDATE_SCAN_LIMIT + 1 }, (_, i) => row("x" + i, { lat: 41.5, lng: -72.0 }))];
    expect((await prospectCompetitors(db(dense), base)).body.error).toBe("radius_too_dense");
    expect((await prospectCompetitors(db([home], { inBox: "error" }), base)).status).toBe(503);
    expect((await prospectCompetitors(db([home], { byId: "throw" }), base)).status).toBe(503);
  });
});
