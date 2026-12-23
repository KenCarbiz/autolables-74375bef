// @vitest-environment node
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCsv } from "../../../scripts/reference/lib/csv.mjs";
import { buildNhtsa, star } from "../../../scripts/reference/lib/nhtsa.mjs";
import { buildEpa } from "../../../scripts/reference/lib/epa.mjs";
import { activate, loadManifest, renderActiveModule, rollback, saveManifest } from "../../../scripts/reference/lib/manifest.mjs";
import { buildEpaRevision, buildNhtsaRevision, recordPending } from "../../../scripts/reference/build.mjs";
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
  ])("rejects %s", (_label, column, value, id = "49500") => {
    const { header, records } = epaFixture();
    const at = header.indexOf(column), idAt = header.indexOf("id");
    const bad = records.map((r) => (r[idAt] === id ? r.map((v, j) => (j === at ? value : v)) : r));
    const b = buildEpa(toCsv(header, bad), readFileSync(EPA_E, "utf8"), { requireEveryYear: false });
    expect(b.ok).toBe(false);
    expect(failed(b.checks)).toEqual(["figures_plausible"]);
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

describe("the committed index", () => {
  const m = loadManifest(ROOT);

  it("pins the validated NHTSA revision and leaves EPA pending its download", () => {
    const n = m.datasets.nhtsa_ncap;
    expect(n.active).toBe("ncap-20261222-db62cffd");
    expect(n.previous).toBeNull();
    const rev = n.revisions[n.active];
    expect(rev).toMatchObject({
      status: "active", rows: 17313, indexed_rows: 12439, model_years: [2011, 2026],
      sha256: "db62cffdad8cf8007c51448700802132ec4ecab7724f6f16e0bc54cf8238a89d",
      source_url: "https://static.nhtsa.gov/nhtsa/downloads/Safercar/Safercar_data.csv",
    });
    expect(rev.validation.ok).toBe(true);
    const e = m.datasets.epa_vehicles;
    expect(e.active).toBeNull();
    expect(Object.values(e.revisions).map((r) => (r as { status: string }).status)).toEqual(["pending_download"]);
  });

  it("every shard on disk is the one the manifest and active.ts pin", () => {
    const rev = m.datasets.nhtsa_ncap.revisions[m.datasets.nhtsa_ncap.active];
    expect(Object.keys(rev.shards)).toHaveLength(16);
    for (const s of Object.values(rev.shards) as { file: string; sha256: string; bytes: number }[]) {
      const bytes = readFileSync(join(ROOT, s.file));
      expect([bytes.length, sha(bytes)], s.file).toEqual([s.bytes, s.sha256]);
    }
    expect(readFileSync(join(REPO, "supabase/functions/instant-vin/reference/active.ts"), "utf8")).toBe(renderActiveModule(m));
  });

  const SOURCE = process.env.REFERENCE_NHTSA_SOURCE ?? "/tmp/claude-0/-home-user-autolables-74375bef/4bd5b04c-fe84-5e26-8567-dd019c94e8b0/scratchpad/refdata/Safercar_data.csv";
  it.skipIf(!existsSync(SOURCE))("rebuilds byte-identical shards from the source file", () => {
    const root = temp();
    const r = buildNhtsaRevision({ root, source: SOURCE, retrievedAt: m.datasets.nhtsa_ncap.revisions["ncap-20261222-db62cffd"].retrieved_at });
    expect(r.id).toBe("ncap-20261222-db62cffd");
    const want = m.datasets.nhtsa_ncap.revisions[r.id].shards;
    expect(r.entry.shards).toEqual(want);
  });
});
