// @vitest-environment node
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { crc32, gunzipSync, gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCsv } from "../../../scripts/reference/lib/csv.mjs";
import { buildNhtsa, star } from "../../../scripts/reference/lib/nhtsa.mjs";
import { buildEpa } from "../../../scripts/reference/lib/epa.mjs";
import {
  activate, bundledPackDocument, loadManifest, readBundledModule, renderActiveModule, renderBundledModule, rollback, saveManifest,
} from "../../../scripts/reference/lib/manifest.mjs";
import { buildEpaRevision, buildNhtsaRevision, downloadOfficial, epaDownloadAndBuild, readCapture, recordPending } from "../../../scripts/reference/build.mjs";
import { apiRows, canonical, limitedClient, requestSummary, walkModelYear, WALK_LIMITS } from "../../../scripts/reference/lib/nhtsaApi.mjs";
import { fixtureRows, writeFixture } from "../../../scripts/reference/fixtures/epa-fixture.mjs";

const REPO = resolve(__dirname, "../../..");
const ROOT = join(REPO, "data/reference");
const EXCERPT = join(ROOT, "fixtures/nhtsa/Safercar_excerpt.csv");
const EPA_V = join(ROOT, "fixtures/epa/vehicles.csv");
const EPA_E = join(ROOT, "fixtures/epa/emissions.csv");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const temp = () => mkdtempSync(join(tmpdir(), "refidx-"));

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (header: string[], records: string[][]) => [header, ...records].map((r) => r.map(cell).join(",")).join("\n") + "\n";
const excerpt = () => parseCsv(readFileSync(EXCERPT, "utf8")) as { header: string[]; records: string[][] };
const epaFixture = () => parseCsv(readFileSync(EPA_V, "utf8")) as { header: string[]; records: string[][] };
const failed = (checks: { name: string; ok: boolean }[]) => checks.filter((c) => !c.ok).map((c) => c.name);

describe("NHTSA builder on verbatim Safercar_data.csv records", () => {
  it("indexes the excerpt, collapses identical duplicates and drops an impossible rollover risk", () => {
    const b = buildNhtsa(readFileSync(EXCERPT, "utf8"), { minYear: 2024 });
    expect(b.ok).toBe(true);
    expect(b.sourceRows).toBe(40);
    expect(b.indexedRows).toBe(38);
    expect(b.span).toEqual([2024, 2026]);
    expect(b.checks.find((c: { name: string }) => c.name === "duplicate_keys").detail).toContain("2 identical duplicate record(s) collapsed");
    expect(b.checks.find((c: { name: string }) => c.name === "rollover_risk").detail).toContain("2024 VOLKSWAGEN JETTA GLI 1.33");
    const qx60 = b.years[2024].INFINITI.QX60;
    expect(qx60.map((r: unknown[]) => [r[0], r[1], r.slice(3, 15), r[15]])).toEqual([
      ["SUV", "AWD", [5, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 4], 0.155],
      ["SUV", "FWD", [5, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 4], 0.169],
    ]);
    expect(b.years[2024].VOLKSWAGEN["JETTA GLI"][0][15]).toBeNull();
  });

  it("reads 1-5, blank and Not Rated, and nothing else", () => {
    expect([star("5"), star(" 3 "), star(""), star("Not Rated"), star("not rated")]).toEqual([5, 3, 0, 0, 0]);
    expect([star("6"), star("0"), star("4.5"), star("N/A")]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("rejects a file without a required column", () => {
    const { header, records } = excerpt();
    const b = buildNhtsa(toCsv(header.map((h) => (h === "ROLLOVER_STARS" ? "ROLLOVER_STAR" : h)), records), { minYear: 2024 });
    expect(b.ok).toBe(false);
    expect(failed(b.checks)).toEqual(["required_columns"]);
  });

  it("rejects a star value outside 1-5 / Not Rated anywhere in the file", () => {
    const { header, records } = excerpt();
    const at = header.indexOf("FRNT_DRIV_STARS");
    const bad = records.map((r, i) => (i === 3 ? r.map((v, j) => (j === at ? "7" : v)) : r));
    const b = buildNhtsa(toCsv(header, bad), { minYear: 2024 });
    expect(b.ok).toBe(false);
    expect(failed(b.checks)).toEqual(["star_values"]);
  });

  it("rejects one tested configuration published twice with different stars", () => {
    const { header, records } = excerpt();
    const at = header.indexOf("OVERALL_STARS");
    const twin = records[0].map((v, j) => (j === at ? (v === "5" ? "4" : "5") : v));
    const b = buildNhtsa(toCsv(header, [...records, twin]), { minYear: 2024 });
    expect(b.ok).toBe(false);
    expect(failed(b.checks)).toEqual(["duplicate_keys"]);
  });

  it("rejects a span with a model year missing", () => {
    const b = buildNhtsa(readFileSync(EXCERPT, "utf8"), { minYear: 2023 });
    expect(b.ok).toBe(false);
    expect(failed(b.checks)).toEqual(["span_coverage"]);
  });
});

describe("EPA builder on the repository's stored fueleconomy.gov records", () => {
  it("the committed fixture is exactly what the generator assembles from the stored records", () => {
    const dir = temp();
    writeFixture(dir);
    for (const f of ["vehicles.csv", "emissions.csv", "provenance.json"]) {
      expect(readFileSync(join(dir, f), "utf8"), f).toBe(readFileSync(join(ROOT, "fixtures/epa", f), "utf8"));
    }
    const { rows, provenance } = fixtureRows();
    expect(rows).toHaveLength(22);
    expect(provenance.every((p: { sources: string[] }) => p.sources.length > 0)).toBe(true);
    const tucson = provenance.find((p: { id: string }) => p.id === "49500");
    expect(tucson.sources).toHaveLength(2);
    expect(tucson.verbatim).toMatchObject({ city08: "city", highway08: "highway", comb08: "combined" });
  });

  it("indexes the fixture with only the indexed span's rows and no emissions records", () => {
    const b = buildEpa(readFileSync(EPA_V, "utf8"), readFileSync(EPA_E, "utf8"), { requireEveryYear: false });
    expect(b.ok).toBe(true);
    expect(b.sourceRows).toBe(22);
    expect(b.indexedRows).toBe(20);
    expect(b.span).toEqual([2015, 2026]);
    expect(Object.keys(b.years).sort()).toEqual(["2018", "2019", "2021", "2022", "2023", "2024", "2025", "2026"]);
    expect(b.emissionsIndexed).toBe(0);
    const row = b.years[2026].makes.Hyundai["Tucson AWD"][0];
    expect(row.slice(0, 4)).toEqual(["49500", "Tucson AWD", "", "Auto (S8)"]);
  });

  it("rejects the fixture as a full revision because model years are missing", () => {
    const b = buildEpa(readFileSync(EPA_V, "utf8"), readFileSync(EPA_E, "utf8"));
    expect(failed(b.checks)).toEqual(["span_coverage"]);
  });

  it.each([
    ["an MPG of 900", "comb08", "900"],
    ["an EV with 5 MPGe", "city08", "5", "47821"],
    ["an EV range of 2,000 miles", "range", "2000", "47821"],
    ["a GHG score of 11", "ghgScore", "11"],
    ["a missing combined figure", "comb08", ""],
    ["an EV at 105 kWh/100 mi", "cityE", "105", "47821"],
    ["a plug-in hybrid with a 900-mile electric range", "rangeA", "900", "39190"],
    ["a plug-in hybrid at 400 kWh/100 mi", "combE", "400", "39190"],
  ])("rejects %s", (_label, column, value, id = "49500") => {
    const { header, records } = epaFixture();
    const at = header.indexOf(column), idAt = header.indexOf("id");
    const bad = records.map((r) => (r[idAt] === id ? r.map((v, j) => (j === at ? value : v)) : r));
    const b = buildEpa(toCsv(header, bad), readFileSync(EPA_E, "utf8"), { requireEveryYear: false });
    expect(b.ok).toBe(false);
    expect(failed(b.checks)).toEqual(["figures_plausible"]);
  });

  it("accepts the plug-in hybrid extremes EPA publishes: a 1-mile electric range, 16 MPGe blended, 105 kWh/100 mi", () => {
    const { header, records } = epaFixture();
    const idAt = header.indexOf("id");
    const set: Record<string, string> = { fuelType2: "Electricity", rangeA: "1", cityA08: "16", combA08: "18", cityE: "105.0", combE: "101.0" };
    const volt = records.find((r) => r[idAt] === "39190");
    expect(volt, "the fixture's plug-in hybrid").toBeTruthy();
    const edited = records.map((r) => (r[idAt] === "39190" ? r.map((v, j) => set[header[j]] ?? v) : r));
    const b = buildEpa(toCsv(header, edited), readFileSync(EPA_E, "utf8"), { requireEveryYear: false });
    expect(failed(b.checks)).toEqual([]);
    expect(b.ok).toBe(true);
  });

  it("rejects a plug-in hybrid at 5 MPGe on electricity", () => {
    const { header, records } = epaFixture();
    const idAt = header.indexOf("id");
    const set: Record<string, string> = { fuelType2: "Electricity", combA08: "5" };
    const edited = records.map((r) => (r[idAt] === "39190" ? r.map((v, j) => set[header[j]] ?? v) : r));
    const b = buildEpa(toCsv(header, edited), readFileSync(EPA_E, "utf8"), { requireEveryYear: false });
    expect(failed(b.checks)).toEqual(["figures_plausible"]);
  });

  it("checks a smog score only on a certification it indexes", () => {
    const eHeader = readFileSync(EPA_E, "utf8").trim().split(",");
    const emissions = (id: string, score: string) => toCsv(eHeader, [eHeader.map((h) => ({ efid: "4FMXT05.44H7", id, salesArea: "8", score, standard: "LEV" } as Record<string, string>)[h] ?? "")]);
    const vehicles = readFileSync(EPA_V, "utf8");
    const outside = buildEpa(vehicles, emissions("24381", "-12.0"), { requireEveryYear: false });
    expect(outside.ok).toBe(true);
    expect(outside.emissionsIndexed).toBe(0);
    const unknown = buildEpa(vehicles, emissions("19982", "-12.0"), { requireEveryYear: false });
    expect(unknown.ok).toBe(true);
    const good = buildEpa(vehicles, emissions("49500", "7.0"), { requireEveryYear: false });
    expect(good.ok).toBe(true);
    expect(good.emissionsIndexed).toBe(1);
    const served = buildEpa(vehicles, emissions("49500", "-12.0"), { requireEveryYear: false });
    expect(served.ok).toBe(false);
    expect(failed(served.checks)).toEqual(["figures_plausible"]);
  });

  it("rejects a repeated vehicle id and a missing column", () => {
    const { header, records } = epaFixture();
    expect(failed(buildEpa(toCsv(header, [...records, records[5]]), readFileSync(EPA_E, "utf8"), { requireEveryYear: false }).checks)).toEqual(["duplicate_keys"]);
    const noTrany = header.map((h) => (h === "trany" ? "transmission" : h));
    expect(failed(buildEpa(toCsv(noTrany, records), readFileSync(EPA_E, "utf8"), { requireEveryYear: false }).checks)).toEqual(["required_columns"]);
  });
});

describe("manifest: staging, activation, refusal and rollback", () => {
  const halfExcerpt = (dir: string) => {
    const { header, records } = excerpt();
    const f = join(dir, "half.csv");
    writeFileSync(f, toCsv(header, records.slice(0, 20)));
    return f;
  };
  const oneLess = (dir: string) => {
    const { header, records } = excerpt();
    const f = join(dir, "one-less.csv");
    writeFileSync(f, toCsv(header, records.filter((r) => !(r[0] === "INFINITI" && r[1] === "QX55"))));
    return f;
  };

  it("rejects a revision whose row count moves more than 20% and refuses to activate it", () => {
    const root = temp();
    const a = buildNhtsaRevision({ root, source: EXCERPT, retrievedAt: "2026-12-22T00:00:00Z", minYear: 2024 });
    expect(a.entry.status).toBe("staged");
    const m = loadManifest(root);
    activate(m, "nhtsa_ncap", a.id);
    saveManifest(root, m);
    const b = buildNhtsaRevision({ root, source: halfExcerpt(root), retrievedAt: "2026-12-29T00:00:00Z", minYear: 2024 });
    expect(b.entry.status).toBe("rejected");
    const drift = b.entry.validation.checks.find((c: { name: string }) => c.name === "row_count_vs_previous");
    expect(drift).toMatchObject({ ok: false });
    expect(drift.detail).toContain("-50.0%");
    expect(b.entry.shards).toEqual({});
    const m2 = loadManifest(root);
    expect(() => activate(m2, "nhtsa_ncap", b.id)).toThrow(/refused_rejected_revision/);
    expect(m2.datasets.nhtsa_ncap.active).toBe(a.id);
  });

  it("activates a valid successor, keeps the old one as previous, and rolls back and forward", () => {
    const root = temp();
    const a = buildNhtsaRevision({ root, source: EXCERPT, retrievedAt: "2026-12-22T00:00:00Z", minYear: 2024 });
    let m = loadManifest(root);
    activate(m, "nhtsa_ncap", a.id);
    saveManifest(root, m);
    const b = buildNhtsaRevision({ root, source: oneLess(root), retrievedAt: "2026-12-29T00:00:00Z", minYear: 2024 });
    expect(b.entry.status).toBe("staged");
    m = loadManifest(root);
    activate(m, "nhtsa_ncap", b.id);
    expect(m.datasets.nhtsa_ncap).toMatchObject({ active: b.id, previous: a.id });
    expect(m.datasets.nhtsa_ncap.revisions[a.id].status).toBe("retired");
    expect(renderActiveModule(m)).toContain(`"revision":"${b.id}"`);
    rollback(m, "nhtsa_ncap");
    expect(m.datasets.nhtsa_ncap).toMatchObject({ active: a.id, previous: b.id });
    expect(m.datasets.nhtsa_ncap.revisions[a.id].status).toBe("active");
    expect(m.datasets.nhtsa_ncap.revisions[b.id].status).toBe("retired");
    expect(renderActiveModule(m)).toContain(`"revision":"${a.id}"`);
    rollback(m, "nhtsa_ncap");
    expect(m.datasets.nhtsa_ncap).toMatchObject({ active: b.id, previous: a.id });
  });

  it("never rolls back onto a rejected revision and never activates a pending download", () => {
    const root = temp();
    const a = buildNhtsaRevision({ root, source: EXCERPT, retrievedAt: "2026-12-22T00:00:00Z", minYear: 2024 });
    const m = loadManifest(root);
    activate(m, "nhtsa_ncap", a.id);
    expect(() => rollback(m, "nhtsa_ncap")).toThrow(/no_previous_revision/);
    m.datasets.nhtsa_ncap.previous = "ncap-x";
    m.datasets.nhtsa_ncap.revisions["ncap-x"] = { status: "rejected", validation: { ok: false, checks: [] } };
    expect(() => rollback(m, "nhtsa_ncap")).toThrow(/refused_rejected_revision/);
    saveManifest(root, m);
    recordPending({ root, dataset: "epa_vehicles", id: "epa-pending", sourceUrl: "https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip", detail: "503" });
    expect(() => activate(loadManifest(root), "epa_vehicles", "epa-pending")).toThrow(/refused_pending_download/);
  });

  it("the CLI refuses to activate a rejected revision and leaves the active module alone", () => {
    const root = temp();
    const mod = join(root, "active.ts");
    const run = (...a: string[]) => spawnSync(process.execPath, [join(REPO, "scripts/reference/build.mjs"), ...a, "--root", root, "--active-module", mod], { encoding: "utf8" });
    const first = run("nhtsa", "--source", EXCERPT, "--retrieved-at", "2026-12-22T00:00:00Z", "--min-year", "2024", "--activate");
    expect(first.status).toBe(0);
    const pinned = readFileSync(mod, "utf8");
    const half = run("nhtsa", "--source", halfExcerpt(root), "--retrieved-at", "2026-12-29T00:00:00Z", "--min-year", "2024", "--activate");
    expect(half.status).toBe(2);
    const rejected = Object.entries(loadManifest(root).datasets.nhtsa_ncap.revisions).find(([, r]) => (r as { status: string }).status === "rejected")![0];
    const refused = run("activate", "nhtsa_ncap", rejected);
    expect(refused.status).toBe(3);
    expect(refused.stderr).toContain("refused_rejected_revision");
    expect(readFileSync(mod, "utf8")).toBe(pinned);
    expect(run("rollback", "nhtsa_ncap").status).toBe(3);
  });

  it("an EPA revision built from the fixture can be staged and activated in a scratch manifest", () => {
    const root = temp();
    const r = buildEpaRevision({ root, vehicles: EPA_V, emissions: EPA_E, retrievedAt: "2026-12-22T00:00:00Z", requireEveryYear: false });
    expect(r.entry.status).toBe("staged");
    expect(Object.keys(r.entry.shards)).toEqual(["2018", "2019", "2021", "2022", "2023", "2024", "2025", "2026"]);
    const m = loadManifest(root);
    activate(m, "epa_vehicles", r.id);
    expect(m.datasets.epa_vehicles.active).toBe(r.id);
  });
});

describe("api.nhtsa.gov capture: request budget, outcomes and validation", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const results = (r: unknown[]) => ({ Count: r.length, Results: r });
  const vehicle = (id: number, desc: string, o: Record<string, unknown> = {}) => results([{
    VehicleId: id, VehicleDescription: desc, OverallRating: "5", OverallFrontCrashRating: "4", FrontCrashDriversideRating: "4", FrontCrashPassengersideRating: "5",
    OverallSideCrashRating: "5", SideCrashDriversideRating: "5", SideCrashPassengersideRating: "5", "combinedSideBarrierAndPoleRating-Front": "5",
    "combinedSideBarrierAndPoleRating-Rear": "5", "sideBarrierRating-Overall": "5", RolloverRating: "4", RolloverPossibility: 0.15, SidePoleCrashRating: "5", ...o,
  }]);
  // A synthetic API: two makes, three models, one of them with a VehicleId that fails, one star field blank.
  const routes: Record<string, () => Response> = {
    "/modelyear/2030": () => ok(results([{ Make: "TESTMAKE" }, { Make: "OTHER" }])),
    "/modelyear/2030/make/TESTMAKE": () => ok(results([{ Model: "ALPHA" }, { Model: "BETA" }])),
    "/modelyear/2030/make/OTHER": () => ok(results([{ Model: "GAMMA" }])),
    "/modelyear/2030/make/TESTMAKE/model/ALPHA": () => ok(results([{ VehicleId: 11, VehicleDescription: "2030 TESTMAKE ALPHA SUV AWD" }, { VehicleId: 12, VehicleDescription: "2030 TESTMAKE ALPHA SUV FWD" }])),
    "/modelyear/2030/make/TESTMAKE/model/BETA": () => ok(results([{ VehicleId: 21, VehicleDescription: "2030 TESTMAKE BETA 4 DR FWD" }])),
    "/modelyear/2030/make/OTHER/model/GAMMA": () => ok(results([{ VehicleId: 31, VehicleDescription: "2030 OTHER GAMMA PU/CC 4WD" }])),
    "/VehicleId/11": () => ok(vehicle(11, "2030 TESTMAKE ALPHA SUV AWD")),
    "/VehicleId/12": () => ok(vehicle(12, "2030 TESTMAKE ALPHA SUV FWD", { RolloverRating: "Not Rated", RolloverPossibility: 0 })),
    "/VehicleId/21": () => new Response("busy", { status: 503 }),
    "/VehicleId/31": () => ok(vehicle(31, "2030 OTHER GAMMA PU/CC 4WD", { SidePoleCrashRating: "" })),
  };
  const fakeFetch = (log: string[], over: Record<string, () => Response> = {}) => async (url: string | URL) => {
    const path = String(url).replace("https://api.nhtsa.gov/SafetyRatings", "").replace(/\?format=json$/, "");
    log.push(path);
    return (over[path] ?? routes[path] ?? (() => new Response("{}", { status: 404 })))();
  };
  const instant = { sleep: async () => {} };

  it("never sends more than the budget, even with two requests in flight, and records every outcome", async () => {
    const log: string[] = [];
    const client = limitedClient({ fetchImpl: fakeFetch(log) as typeof fetch, limits: { ...WALK_LIMITS, maxRequests: 5 }, ...instant });
    const all = await Promise.all(["/modelyear/2030", "/modelyear/2030/make/TESTMAKE", "/modelyear/2030/make/OTHER", "/VehicleId/11", "/VehicleId/12", "/VehicleId/31", "/VehicleId/11"].map((p) => client.get(p)));
    expect(log).toHaveLength(5);
    expect(client.attempts()).toBe(5);
    expect(all.filter((x) => x === null)).toHaveLength(2);
    expect(client.log.filter((r) => r.outcome === "budget_exhausted")).toHaveLength(2);
    expect(client.log.filter((r) => r.outcome === "ok").every((r) => /^[0-9a-f]{64}$/.test(String(r.sha256)))).toBe(true);
  });

  it("retries a 5xx twice, then gives up on that path only, keeping two in flight at most and the spacing between starts", async () => {
    const log: string[] = [];
    let inFlight = 0, peak = 0, clock = 0;
    const starts: number[] = [];
    const fetchImpl = async (url: string | URL) => {
      inFlight++; peak = Math.max(peak, inFlight); starts.push(clock);
      try { await new Promise((r) => setTimeout(r, 1)); return await fakeFetch(log)(url); } finally { inFlight--; }
    };
    const client = limitedClient({ fetchImpl: fetchImpl as typeof fetch, now: () => clock, sleep: async (ms: number) => { clock += ms; } });
    const [busy, fine] = await Promise.all([client.get("/VehicleId/21"), client.get("/VehicleId/11")]);
    expect(busy).toBeNull();
    expect(fine).not.toBeNull();
    expect(log.filter((p) => p === "/VehicleId/21")).toHaveLength(3);
    expect(client.log.filter((r) => r.path === "/VehicleId/21").map((r) => r.outcome)).toEqual(["http_503", "http_503", "http_503"]);
    expect(peak).toBeLessThanOrEqual(2);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(0);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("captures a model year and keeps only models whose every variant was read and valid", async () => {
    const cap = await walkModelYear(2030, { client: limitedClient({ fetchImpl: fakeFetch([]) as typeof fetch, ...instant }) });
    expect(cap.content_sha256).toMatch(/^[0-9a-f]{64}$/);
    const rows = apiRows(cap);
    expect(Object.keys(rows.rows)).toEqual(["TESTMAKE"]);
    expect(Object.keys(rows.rows.TESTMAKE)).toEqual(["ALPHA"]);
    expect(rows.rows.TESTMAKE.ALPHA.map((r: unknown[]) => [r[18], r[19], r[20], r.slice(3, 16)])).toEqual([
      ["api", 11, "2030 TESTMAKE ALPHA SUV AWD", [5, 4, 5, 4, 5, 5, 5, 5, 5, 5, 5, 4, 0.15]],
      ["api", 12, "2030 TESTMAKE ALPHA SUV FWD", [5, 4, 5, 4, 5, 5, 5, 5, 5, 5, 5, 0, null]],
    ]);
    expect(rows.excluded).toEqual(["2030 TESTMAKE BETA: VehicleId 21 not read", "2030 OTHER GAMMA: VehicleId 31 has a star outside 1-5 / Not Rated"]);
    expect(rows.badStars).toEqual(['31 SidePoleCrashRating=""']);
    expect(requestSummary(cap)).toMatchObject({ attempts: 12, stalled: 0, failed_paths: ["/VehicleId/21"] });
  });

  it("merges a capture into a flat-file revision as its own provenance; a wrong hash or an unreadable star rejects it", async () => {
    const root = temp();
    const fine = { "/VehicleId/31": () => ok(vehicle(31, "2030 OTHER GAMMA PU/CC 4WD")) };
    const cap = await walkModelYear(2030, { client: limitedClient({ fetchImpl: fakeFetch([], fine) as typeof fetch, ...instant }) });
    const withBlank = await walkModelYear(2030, { client: limitedClient({ fetchImpl: fakeFetch([]) as typeof fetch, ...instant }) });
    const good = join(root, "cap.json.gz"), bad = join(root, "bad.json.gz"), blank = join(root, "blank.json.gz");
    writeFileSync(good, gzipSync(JSON.stringify(cap)));
    writeFileSync(bad, gzipSync(JSON.stringify({ ...cap, content_sha256: "0".repeat(64) })));
    writeFileSync(blank, gzipSync(JSON.stringify(withBlank)));
    const r = buildNhtsaRevision({ root, source: EXCERPT, supplements: [good], retrievedAt: "2026-12-22T00:00:00Z", minYear: 2024, requireEveryYear: false });
    expect(r.entry.status).toBe("staged");
    expect(r.entry.model_years).toEqual([2024, 2030]);
    expect(r.entry.supplements).toEqual([expect.objectContaining({ source_url: "https://api.nhtsa.gov/SafetyRatings", content_sha256: cap.content_sha256, model_years: [2030], variants: 3, models: 2 })]);
    const shard = JSON.parse(gunzipSync(readFileSync(join(root, r.entry.shards.TESTMAKE.file))).toString());
    expect(shard).toMatchObject({ schema: 2, make: "TESTMAKE", rows: 2 });
    expect(Object.keys(shard.years)).toEqual(["2030"]);
    const infiniti = JSON.parse(gunzipSync(readFileSync(join(root, r.entry.shards.INFINITI.file))).toString());
    expect(infiniti.years["2024"].QX60.every((row: unknown[]) => row[18] === "flat" && row[19] === null)).toBe(true);
    const rejected = buildNhtsaRevision({ root: temp(), source: EXCERPT, supplements: [bad], retrievedAt: "2026-12-22T00:00:00Z", minYear: 2024, requireEveryYear: false });
    expect(rejected.entry.status).toBe("rejected");
    expect(failed(rejected.entry.validation.checks)).toEqual(["api_content_sha256"]);
    const unreadable = buildNhtsaRevision({ root: temp(), source: EXCERPT, supplements: [blank], retrievedAt: "2026-12-22T00:00:00Z", minYear: 2024, requireEveryYear: false });
    expect(failed(unreadable.entry.validation.checks)).toEqual(["api_star_values"]);
  });
});

describe("EPA download: fueleconomy.gov only, and a failed download stays pending", () => {
  it("refuses any other host or path", async () => {
    await expect(downloadOfficial("https://example.com/vehicles.csv.zip", temp())).rejects.toThrow(/not_an_official_epa_file/);
    await expect(downloadOfficial("https://www.fueleconomy.gov/feg/epadata/other.zip", temp())).rejects.toThrow(/not_an_official_epa_file/);
  });
  it("records a maintenance page as a failure, never as data", async () => {
    const page = async () => new Response("<html><title>Site Down for Maintenance - fueleconomy.gov</title></html>", { status: 503 });
    const r = await downloadOfficial("https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip", temp(), { fetchImpl: page as typeof fetch });
    expect(r).toMatchObject({ ok: false, status: 503, detail: 'HTTP 503 "Site Down for Maintenance - fueleconomy.gov"' });
    const html200 = async () => new Response("<html><title>Moved</title></html>", { status: 200 });
    expect(await downloadOfficial("https://www.fueleconomy.gov/feg/epadata/emissions.csv.zip", temp(), { fetchImpl: html200 as typeof fetch })).toMatchObject({ ok: false, detail: 'HTTP 200 "Moved" (not a ZIP file)' });
  });
  it("keeps a ZIP download byte for byte with its hash, ready for the builder", async () => {
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    const dir = temp();
    const r = await downloadOfficial("https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip", dir, { fetchImpl: (async () => new Response(zip, { status: 200 })) as typeof fetch });
    expect(r).toMatchObject({ ok: true, sha256: sha(zip), bytes: 7 });
    expect(readFileSync(join(dir, "vehicles.csv.zip")).equals(zip)).toBe(true);
  });
});

/** A one-entry stored ZIP, the container fueleconomy.gov serves its CSVs in. */
function zipOf(name: string, data: Buffer): Buffer {
  const n = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28);
  const end = Buffer.alloc(22);
  const centralAt = 30 + n.length + data.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(centralAt, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

describe("EPA: one command from fueleconomy.gov's ZIP files to the active revision", () => {
  const official = (over: Partial<Record<"vehicles" | "emissions", Response>> = {}) => (async (url: string | URL) => {
    if (String(url).endsWith("/vehicles.csv.zip")) return over.vehicles ?? new Response(zipOf("vehicles.csv", readFileSync(EPA_V)), { status: 200 });
    if (String(url).endsWith("/emissions.csv.zip")) return over.emissions ?? new Response(zipOf("emissions.csv", readFileSync(EPA_E)), { status: 200 });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  const scratch = () => {
    const root = temp();
    return { root, mods: { root, activeModule: join(root, "active.ts"), bundledModule: join(root, "bundled.ts") } };
  };

  it("downloads, validates, activates and pins the revision; NHTSA stays the only bundled dataset", async () => {
    const { root, mods } = scratch();
    const r = await epaDownloadAndBuild({ root, mods, dir: join(root, "dl"), minYear: 2026, activateIt: true, fetchImpl: official() });
    expect(r.code).toBe(0);
    expect(r.built.entry).toMatchObject({ status: "active", model_years: [2026, 2026], schema: 1, shard_key: "model_year", sha256: sha(zipOf("vehicles.csv", readFileSync(EPA_V))) });
    const active = readFileSync(mods.activeModule, "utf8");
    expect(active).toContain(`"revision":"${r.built.id}"`);
    expect(active).toContain('"shardKey":"model_year"');
    const pack = readBundledModule(readFileSync(mods.bundledModule, "utf8"))!;
    expect(JSON.parse(pack.document!)).toEqual({ schema: 1, shards: {} });
    expect(r.messages[0]).toContain(`under epa_vehicles/${r.built.id}/`);
  });

  it("refuses to activate a revision that fails validation (model years missing from the span)", async () => {
    const { root, mods } = scratch();
    const r = await epaDownloadAndBuild({ root, mods, dir: join(root, "dl"), activateIt: true, fetchImpl: official() });
    expect(r.code).toBe(2);
    expect(r.built.entry.status).toBe("rejected");
    expect(loadManifest(root).datasets.epa_vehicles.active).toBeNull();
  });

  it("a maintenance page leaves EPA pending with the reason, and nothing active", async () => {
    const { root, mods } = scratch();
    const down = new Response("<title>Site Down for Maintenance - fueleconomy.gov</title>", { status: 503 });
    const r = await epaDownloadAndBuild({ root, mods, dir: join(root, "dl"), activateIt: true, fetchImpl: official({ vehicles: down }) });
    expect(r.code).toBe(4);
    const m = loadManifest(root);
    expect(m.datasets.epa_vehicles.active).toBeNull();
    const pending = Object.values(m.datasets.epa_vehicles.revisions)[0] as { status: string; validation: { checks: { detail: string }[] } };
    expect(pending.status).toBe("pending_download");
    expect(pending.validation.checks[0].detail).toContain('vehicles.csv.zip HTTP 503 "Site Down for Maintenance - fueleconomy.gov"');
    expect(readFileSync(mods.activeModule, "utf8")).toContain('"status":"pending_download"');
  });
});

describe("the committed index", () => {
  const m = loadManifest(ROOT);
  const FLAT = "ncap-20261222-db62cffd";
  const EPA_REV = "epa-20270101-5aedc6ba";
  const EPA_SUPPLIED = "epa-20261223-5aedc6ba";
  const MERGED = "ncap-20261223-a520ff64";
  const CAPTURE = join(ROOT, "nhtsa_api/api-2027-20261223-348e1259.json.gz");

  it("pins the flat file plus the 2027 capture, keeps the flat-file revision to roll back to, and pins the EPA revision built from fueleconomy.gov's bulk files", () => {
    const n = m.datasets.nhtsa_ncap;
    expect(n).toMatchObject({ active: MERGED, previous: FLAT });
    expect(n.revisions[FLAT]).toMatchObject({
      status: "retired", rows: 17313, indexed_rows: 12439, model_years: [2011, 2026], schema: 2, shard_key: "make",
      sha256: "db62cffdad8cf8007c51448700802132ec4ecab7724f6f16e0bc54cf8238a89d",
      source_url: "https://static.nhtsa.gov/nhtsa/downloads/Safercar/Safercar_data.csv",
    });
    const rev = n.revisions[MERGED];
    expect(rev).toMatchObject({ status: "active", rows: 17699, indexed_rows: 12825, model_years: [2011, 2027], sha256: n.revisions[FLAT].sha256 });
    expect(rev.supplements).toEqual([expect.objectContaining({ model_years: [2027], variants: 386, models: 260, requests: expect.objectContaining({ attempts: 801, stalled: 0 }) })]);
    expect(rev.validation.ok).toBe(true);
    const e = m.datasets.epa_vehicles;
    expect(e).toMatchObject({ active: EPA_REV, previous: EPA_SUPPLIED });
    expect(Object.values(e.revisions).map((r) => (r as { status: string }).status)).toEqual(["pending_download", "pending_download", "retired", "active"]);
    // Built from the two files the owner supplied while fueleconomy.gov was
    // down; kept to roll back to. Its emissions file predates the 2026 and
    // 2027 smog scores.
    expect(e.revisions[EPA_SUPPLIED]).toMatchObject({
      status: "retired", rows: 50744, indexed_rows: 16331, model_years: [2015, 2027],
      sha256: "5aedc6ba26b38ffbfa7c5995a3c686b51af7151b7becc63e350a4d94ca4e25b4",
      emissions: { sha256: "bdb7b9c1dcb861e98730e80b821804c194a541bd88ea921e4431cef8715b4b90", rows: 53022, indexed_rows: 28819 },
    });
    // Downloaded from fueleconomy.gov on 1 January 2027: the vehicles file is
    // byte-identical to the supplied one, the emissions file is newer.
    expect(e.revisions[EPA_REV]).toMatchObject({
      status: "active", rows: 50744, indexed_rows: 16331, model_years: [2015, 2027], schema: 1, shard_key: "model_year",
      sha256: "5aedc6ba26b38ffbfa7c5995a3c686b51af7151b7becc63e350a4d94ca4e25b4",
      emissions: { sha256: "c203d23dd0c7f3440635a201778d7d24984bc33804c21ef7020f7f7c82d843de", rows: 56645, indexed_rows: 32442 },
    });
    expect(e.revisions[EPA_REV].validation.ok).toBe(true);
  });

  it("every EPA year shard on disk, and the copy autolabels.io serves under /reference/, is the one the manifest and active.ts pin", () => {
    const rev = m.datasets.epa_vehicles.revisions[EPA_REV];
    expect(Object.keys(rev.shards)).toEqual(["2015", "2016", "2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026", "2027"]);
    const active = readFileSync(join(REPO, "supabase/functions/instant-vin/reference/active.ts"), "utf8");
    for (const [year, s] of Object.entries(rev.shards) as [string, { file: string; sha256: string; bytes: number }][]) {
      for (const dir of [ROOT, join(REPO, "public/reference")]) {
        const bytes = readFileSync(join(dir, s.file));
        expect([bytes.length, sha(bytes)], `${dir}/${s.file}`).toEqual([s.bytes, s.sha256]);
      }
      expect(active, year).toContain(`"${year}":["${s.sha256}",${s.bytes}]`);
      const shard = JSON.parse(gunzipSync(readFileSync(join(ROOT, s.file))).toString("utf8"));
      expect(shard).toMatchObject({ schema: 1, dataset: "epa_vehicles", revision: EPA_REV, year: Number(year) });
    }
  });

  it("the official emissions file adds smog scores for 2026 and 2027, which the supplied file did not have, and changes no earlier year", () => {
    const shard = (rev: string, year: string) => JSON.parse(gunzipSync(readFileSync(join(ROOT, `epa_vehicles/${rev}/${year}.json.gz`))).toString("utf8")) as { emissions: Record<string, unknown>; revision?: string };
    const scored = (rev: string, year: string) => Object.keys(shard(rev, year).emissions).length;
    expect([scored(EPA_SUPPLIED, "2026"), scored(EPA_SUPPLIED, "2027")]).toEqual([0, 0]);
    expect([scored(EPA_REV, "2026"), scored(EPA_REV, "2027")]).toEqual([1194, 656]);
    for (let y = 2015; y <= 2025; y++) {
      const [was, now] = [shard(EPA_SUPPLIED, String(y)), shard(EPA_REV, String(y))];
      delete was.revision; delete now.revision;
      expect(now, String(y)).toEqual(was);
    }
  });

  const BUNDLED = join(REPO, "supabase/functions/instant-vin/reference/bundled.ts");
  type Shard = { file: string; sha256: string; bytes: number; raw_sha256: string; raw_bytes: number };

  it("every shard on disk is the one the manifest, active.ts and bundled.ts pin", () => {
    for (const id of [FLAT, MERGED]) {
      const rev = m.datasets.nhtsa_ncap.revisions[id];
      expect(Object.keys(rev.shards).length, id).toBeGreaterThan(50);
      for (const s of Object.values(rev.shards) as Shard[]) {
        const bytes = readFileSync(join(ROOT, s.file));
        expect([bytes.length, sha(bytes)], s.file).toEqual([s.bytes, s.sha256]);
        const raw = gunzipSync(bytes);
        expect([raw.length, sha(raw)], s.file).toEqual([s.raw_bytes, s.raw_sha256]);
      }
    }
    expect(readFileSync(join(REPO, "supabase/functions/instant-vin/reference/active.ts"), "utf8")).toBe(renderActiveModule(m));
    const text = readFileSync(BUNDLED, "utf8");
    expect(text).toBe(renderBundledModule(m, ROOT, { previous: text }));
  });

  it("bundled.ts is one gzip pack of every active shard's uncompressed JSON, keyed by its path, with its own sha256 and length", () => {
    const pack = readBundledModule(readFileSync(BUNDLED, "utf8"))!;
    expect([pack.gzip.length, sha(pack.gzip)]).toEqual([pack.bytes, pack.sha256]);
    expect(pack.document).toBe(bundledPackDocument(m, ROOT));
    const doc = JSON.parse(pack.document!) as { schema: number; shards: Record<string, string> };
    expect(doc.schema).toBe(1);
    const shards = Object.values(m.datasets.nhtsa_ncap.revisions[MERGED].shards) as Shard[];
    expect(Object.keys(doc.shards)).toEqual(shards.map((s) => s.file).sort());
    for (const s of shards) {
      expect(doc.shards[s.file], s.file).toBe(gunzipSync(readFileSync(join(ROOT, s.file))).toString("utf8"));
      expect([Buffer.byteLength(doc.shards[s.file]), sha(doc.shards[s.file])], s.file).toEqual([s.raw_bytes, s.raw_sha256]);
    }
    expect(pack.gzip.length).toBeLessThan(shards.reduce((n, s) => n + s.bytes, 0));
  });

  it("renders the pack deterministically, keeps a pack another zlib made when it holds the same document, and replaces one that does not", () => {
    const fresh = renderBundledModule(m, ROOT);
    expect(renderBundledModule(m, ROOT)).toBe(fresh);
    const doc = bundledPackDocument(m, ROOT);
    const other = gzipSync(Buffer.from(doc), { level: 1 });
    const foreign = fresh.replace(/^ {2}sha256: .+,$/m, `  sha256: "${sha(other)}",`).replace(/^ {2}bytes: .+,$/m, `  bytes: ${other.length},`)
      .replace(/^ {2}base64: .+,$/m, `  base64: "${other.toString("base64")}",`);
    expect(renderBundledModule(m, ROOT, { previous: foreign })).toBe(foreign);
    const lying = foreign.replace(/^ {2}bytes: .+,$/m, "  bytes: 1,");
    expect(renderBundledModule(m, ROOT, { previous: lying })).toBe(foreign);
    const stale = gzipSync(Buffer.from(doc.replace("INFINITI", "INFINITY")), { level: 9 });
    expect(renderBundledModule(m, ROOT, { previous: foreign.replace(/^ {2}base64: .+,$/m, `  base64: "${stale.toString("base64")}",`) })).toBe(fresh);
    const trailing = Buffer.concat([other, Buffer.from([0, 0, 0, 0])]);
    expect(renderBundledModule(m, ROOT, { previous: foreign.replace(/^ {2}base64: .+,$/m, `  base64: "${trailing.toString("base64")}",`) })).toBe(fresh);
  });

  it("sync --check flags a tampered pack and a manifest without raw pins, and sync repairs both", () => {
    const root = temp();
    const mod = join(root, "active.ts");
    const run = (...a: string[]) => spawnSync(process.execPath, [join(REPO, "scripts/reference/build.mjs"), ...a, "--root", root, "--active-module", mod], { encoding: "utf8" });
    expect(run("nhtsa", "--source", EXCERPT, "--retrieved-at", "2026-12-22T00:00:00Z", "--min-year", "2024", "--activate").status).toBe(0);
    expect(run("sync", "--check").status).toBe(0);
    const bundled = join(root, "bundled.ts");
    const good = readFileSync(bundled, "utf8");
    writeFileSync(bundled, good.replace(/^ {2}sha256: "[0-9a-f]/m, (x) => x.slice(0, -1) + (x.endsWith("0") ? "1" : "0")));
    const tampered = run("sync", "--check");
    expect(tampered.status).toBe(1);
    expect(tampered.stderr).toContain("bundled.ts");
    const mm = loadManifest(root);
    for (const s of Object.values(mm.datasets.nhtsa_ncap.revisions[mm.datasets.nhtsa_ncap.active].shards) as Partial<Shard>[]) { delete s.raw_sha256; delete s.raw_bytes; }
    saveManifest(root, mm);
    const unpinned = run("sync", "--check");
    expect(unpinned.status).toBe(1);
    expect(unpinned.stderr).toContain("manifest.json");
    expect(run("sync").status).toBe(0);
    expect(run("sync", "--check").status).toBe(0);
    expect(readFileSync(bundled, "utf8")).toBe(good);
  });

  it("rolling back restores the flat-file-only revision and its bundle", () => {
    const back = structuredClone(m);
    rollback(back, "nhtsa_ncap");
    expect(back.datasets.nhtsa_ncap).toMatchObject({ active: FLAT, previous: MERGED });
    expect(renderActiveModule(back)).toContain(`"revision":"${FLAT}"`);
    expect(renderActiveModule(back)).not.toContain('"supplements":');
    const flatShards = Object.values(back.datasets.nhtsa_ncap.revisions[FLAT].shards) as Shard[];
    const infiniti = flatShards.find((s) => s.file === `nhtsa_ncap/${FLAT}/INFINITI.json.gz`)!;
    expect(renderActiveModule(back)).toContain(`"INFINITI":["${infiniti.sha256}",${infiniti.bytes},"${infiniti.raw_sha256}",${infiniti.raw_bytes}]`);
    const doc = JSON.parse(readBundledModule(renderBundledModule(back, ROOT))!.document!) as { shards: Record<string, string> };
    expect(Object.keys(doc.shards)).toEqual(flatShards.map((s) => s.file).sort());
    expect(sha(doc.shards[infiniti.file])).toBe(infiniti.raw_sha256);
  });

  it("the capture holds every request it sent and hashes to its recorded content hash", () => {
    const cap = readCapture(CAPTURE);
    expect(cap.limits).toEqual({ concurrency: 2, spacingMs: 250, timeoutMs: 10000, retries: 2, maxRequests: 800 });
    expect(sha(canonical(cap.responses))).toBe(cap.content_sha256);
    expect(requestSummary(cap)).toMatchObject({ attempts: 801, stalled: 0, outcomes: { ok: 800, http_400: 1, budget_exhausted: 172 } });
  });

  const SOURCE = process.env.REFERENCE_NHTSA_SOURCE ?? "/tmp/claude-0/-home-user-autolables-74375bef/4bd5b04c-fe84-5e26-8567-dd019c94e8b0/scratchpad/refdata/Safercar_data.csv";
  it.skipIf(!existsSync(SOURCE))("rebuilds byte-identical shards for both revisions from the flat file and the capture", () => {
    const root = temp();
    const at = m.datasets.nhtsa_ncap.revisions[FLAT].retrieved_at;
    const flat = buildNhtsaRevision({ root, source: SOURCE, retrievedAt: at });
    expect(flat.id).toBe(FLAT);
    expect(flat.entry.shards).toEqual(m.datasets.nhtsa_ncap.revisions[FLAT].shards);
    const mm = loadManifest(root);
    activate(mm, "nhtsa_ncap", FLAT);
    saveManifest(root, mm);
    const merged = buildNhtsaRevision({ root, source: SOURCE, retrievedAt: at, supplements: [CAPTURE] });
    expect(merged.id).toBe(MERGED);
    expect(merged.entry.shards).toEqual(m.datasets.nhtsa_ncap.revisions[MERGED].shards);
  });
});
