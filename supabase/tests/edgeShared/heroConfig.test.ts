import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  deriveHeroConfiguration, heroIdentityMaterial, PRODUCTION_RULES, CATALOG_VERSION_CODES, type HeroConfigInput,
} from "../../functions/autofilm-feed/heroConfig.ts";
import { mergeFeedMcAttributes } from "../../functions/_shared/mcAttributesMerge.ts";
import { detailVersion } from "../../functions/_shared/lotFeedRow.ts";
import { QX80_PARTIAL_BUILD_SPECS } from "./__fixtures__/neovinResponses.ts";
import { qx60Payload, qx65Payload, qx80Payload, scenario, TEST_RULES, TENANT } from "./__fixtures__/heroConfigFixtures.ts";

const T = (s: ReturnType<typeof scenario>, extra: Partial<HeroConfigInput> = {}) =>
  deriveHeroConfiguration({ ...s, rules: TEST_RULES, ...extra });

describe("production rules fail closed", () => {
  it("never verifies: no proven version, roof, wheel or appearance source", async () => {
    const b = await deriveHeroConfiguration(scenario(qx80Payload()));
    expect(PRODUCTION_RULES.versionCodeField).toBeNull();
    expect(b.configurationVerified).toBe(false);
    expect(b.versionCode).toBeNull();
    expect(b.roofCode).toBeNull();
    expect(b.wheelCode).toBeNull();
    expect(b.appearanceCodes).toBeNull();
    for (const f of ["versionCode", "roofCode", "wheelCode", "appearanceCodes"]) {
      expect(b.evidence.fields[f].status).toBe("unproven_source");
    }
    expect(b.paintCode).toBe("KCN");
    expect(b.drivetrain).toBe("4WD");
    expect(b.evidence.blockers).toEqual([]);
    expect(b).toMatchObject({ modelYear: 2027, make: "INFINITI", model: "QX80", trim: "AUTOGRAPH", condition: "new" });
  });

  it("the audited partial QX80 response is unverified and says why", async () => {
    const b = await deriveHeroConfiguration(scenario({ ...QX80_PARTIAL_BUILD_SPECS }));
    expect(b.configurationVerified).toBe(false);
    expect(b.evidence.blockers).toContain("provider_record_partial");
    expect(b.drivetrain).toBeNull();
    expect(b.evidence.fields.drivetrain.status).toBe("missing");
  });
});

describe("A: identity with reviewed evidence (test-only rules)", () => {
  it.each([
    ["QX60", qx60Payload(), { versionCode: "84417", drivetrain: "AWD", paintCode: "TSTP", roofCode: "TROOF2", wheelCode: "TWHL20", appearanceCodes: ["TAPP1"] }],
    ["QX65", qx65Payload(), { versionCode: "85017", drivetrain: "AWD", paintCode: "TSTQ", roofCode: "TROOF3", wheelCode: "TWHL19", appearanceCodes: [] }],
    ["QX80", qx80Payload(), { versionCode: "83617", drivetrain: "4WD", paintCode: "KCN", roofCode: "TROOF1", wheelCode: "TWHL22", appearanceCodes: [] }],
  ])("exact %s resolves", async (_m, p, want) => {
    const b = await T(scenario(p));
    expect(b.evidence.blockers).toEqual([]);
    expect(b.conflicts).toEqual([]);
    expect(b).toMatchObject({ ...want, configurationVerified: true });
  });

  it("every catalog code is one of the 2027 codes in the handoff", () => {
    expect(Object.keys(CATALOG_VERSION_CODES["2027|INFINITI|QX60"]).sort()).toEqual(["84217", "84317", "84417", "84617"]);
    expect(Object.keys(CATALOG_VERSION_CODES["2027|INFINITI|QX65"]).sort()).toEqual(["85017", "85117", "85217"]);
    expect(Object.keys(CATALOG_VERSION_CODES["2027|INFINITI|QX80"]).sort()).toEqual(
      ["83017", "83117", "83217", "83317", "83417", "83617", "86017", "86117", "86217", "86317", "86417", "86617"]);
  });

  it.each([
    ["model year", { year: "2026" }],
    ["make", { make: "NISSAN" }],
    ["model (QX60 code on a QX80)", { manufacturer_code: "84617" }],
  ])("wrong %s falls back", async (_n, over) => {
    const b = await T(scenario(qx80Payload(over)));
    expect(b.configurationVerified).toBe(false);
    expect(b.versionCode).toBeNull();
    expect(b.evidence.fields.versionCode.status).toBe("unrecognized");
  });

  it("trim that disagrees with the version code is a conflict", async () => {
    const b = await T(scenario(qx80Payload({ trim: "Sport", version: "Sport 4WD" })));
    expect(b.configurationVerified).toBe(false);
    expect(b.conflicts).toContain("versionCode");
  });

  it("drivetrain that disagrees with the version code is a conflict", async () => {
    const b = await T(scenario(qx60Payload({ drivetrain: "FWD", version: "Sport" })));
    expect(b.conflicts).toContain("versionCode");
    expect(b.configurationVerified).toBe(false);
  });

  it("drivetrain disagreeing with decoded_facts, a feed conflict or the version label is a conflict", async () => {
    const a = await T(scenario(qx80Payload(), { mcOver: { decoded_facts: { drivetrain: "2WD" } } }));
    const f = await T(scenario(qx80Payload(), { mcOver: { field_conflicts: { drivetrain: { decoded: "4WD", feed: "AWD" } } } }));
    const v = await T(scenario(qx80Payload({ version: "Autograph 2WD" })));
    for (const b of [a, f, v]) { expect(b.conflicts).toContain("drivetrain"); expect(b.configurationVerified).toBe(false); }
  });

  it("an unrecognized drivetrain spelling is not normalized by guess", async () => {
    const b = await T(scenario(qx80Payload({ drivetrain: "Part-time 4x4ish", version: "Autograph" })));
    expect(b.drivetrain).toBeNull();
    expect(b.evidence.fields.drivetrain.status).toBe("unrecognized");
  });

  it("paint: low confidence with no installed paint row is unverified", async () => {
    const b = await T(scenario(qx80Payload({ exterior_color: { code: "KCN", name: "Dynamic Metal", confidence: "0.6" }, installed_options: [] })));
    expect(b.paintCode).toBeNull();
    expect(b.configurationVerified).toBe(false);
  });

  it("paint: full provider confidence alone never verifies; installed factory paint evidence is required", async () => {
    const b = await T(scenario(qx80Payload({ exterior_color: { code: "KCN", name: "Dynamic Metal", confidence: "1.0" }, installed_options: [] })));
    expect(b.paintCode).toBeNull();
    expect(b.evidence.fields.paintCode.status).toBe("missing");
    expect(b.roofCode).toBeNull();
    expect(b.configurationVerified).toBe(false);
  });

  it("paint: the audited saved QX80 shape (confidence 1.0, paint only as an option row) does not verify paint", async () => {
    const b = await deriveHeroConfiguration(scenario({ ...QX80_PARTIAL_BUILD_SPECS }));
    expect(b.paintCode).toBeNull();
    expect(b.evidence.fields.paintCode.status).toBe("missing");
  });

  it("paint: a paint row that is not installed (unverified and not in options_packages) is not evidence", async () => {
    const b = await T(scenario(qx80Payload({ installed_options: [{ code: "KCN", name: "Dynamic Metal", type: "Paint", verified: null }] })));
    expect(b.paintCode).toBeNull();
    expect(b.configurationVerified).toBe(false);
  });

  it("paint: an installed paint row listed in options_packages verifies the matching canonical code", async () => {
    const b = await T(scenario(qx80Payload({ options_packages: "N10,H92,E10,KCN", installed_options: [{ code: "KCN", name: "Dynamic Metal", type: "Paint", verified: null }] })));
    expect(b.paintCode).toBe("KCN");
    expect(b.evidence.fields.paintCode).toEqual({ status: "verified", source: "neovin_snapshot.exterior_color.code+installed_paint" });
  });

  it("paint: an installed paint row alone, with no canonical exterior code, does not verify", async () => {
    const b = await T(scenario(qx80Payload({ exterior_color: undefined })));
    expect(b.paintCode).toBeNull();
    expect(b.configurationVerified).toBe(false);
  });

  it("paint: an installed paint row with another code is a conflict", async () => {
    const b = await T(scenario(qx65Payload({ installed_options: [{ code: "OTHR", name: "Other", type: "Paint", verified: true }] })));
    expect(b.conflicts).toContain("paintCode");
    expect(b.configurationVerified).toBe(false);
  });

  it("missing roof or wheel evidence stays null, never a default", async () => {
    const rules = { ...TEST_RULES, codeMaps: { "2027|INFINITI|QX80": { roof: { "option:NONE": "R" }, wheel: { "option:NONE": "W" }, appearance: {} } } };
    const b = await deriveHeroConfiguration({ ...scenario(qx80Payload()), rules });
    expect(b.roofCode).toBeNull();
    expect(b.wheelCode).toBeNull();
    expect(b.evidence.fields.roofCode.status).toBe("missing");
    expect(b.configurationVerified).toBe(false);
  });

  it("available-not-installed never becomes installed", async () => {
    const rules = { ...TEST_RULES, codeMaps: { ...TEST_RULES.codeMaps, "2027|INFINITI|QX60": { roof: { "paint:TSTP": "R" }, wheel: { "option:TSTW": "W21" }, appearance: { "option:TSTW": "AW" } } } };
    const b = await deriveHeroConfiguration({ ...scenario(qx60Payload()), rules });
    expect(b.wheelCode).toBeNull();
    expect(b.appearanceCodes).toEqual([]);
    expect(b.configurationVerified).toBe(false);
  });

  it("empty appearance only with an affirmative, complete installed list", async () => {
    const noList = await T(scenario(qx80Payload({ options_packages: undefined })));
    expect(noList.appearanceCodes).toBeNull();
    const gap = await T(scenario(qx80Payload({ options_packages: "N10,H92,E10,ZZ9" })));
    expect(gap.appearanceCodes).toBeNull();
    const partial = await T(scenario(qx80Payload({ record_source: "partial_build_specs" })));
    expect(partial.appearanceCodes).toBeNull();
    for (const b of [noList, gap, partial]) expect(b.configurationVerified).toBe(false);
  });

  it("a mapped item the provider marks verified:false is a conflict, not installed", async () => {
    const p = qx60Payload({ installed_options_details: [{ code: "TST1", name: "Test Appearance Package", type: "P", verified: false }] });
    const b = await T(scenario(p));
    expect(b.conflicts).toContain("appearanceCodes");
    expect(b.configurationVerified).toBe(false);
  });

  it("a mapped row neither listed in options_packages nor verified is not proven installed", async () => {
    const p = qx60Payload({ installed_options_details: [
      { code: "TST1", name: "Test Appearance Package", type: "P", verified: true },
      { code: "TSTW", name: "Test Wheel Option", type: "O", verified: null },
    ] });
    const b = await T(scenario(p));
    expect(b.wheelCode).toBeNull();
    expect(b.evidence.fields.wheelCode.status).toBe("missing");
    expect(b.configurationVerified).toBe(false);
  });

  it("generic or non-strict decodes are unverified", async () => {
    const g = await T(scenario(qx80Payload({ is_generic: true })));
    expect(g.evidence.blockers).toContain("generic_build");
    const inc = await T(scenario(qx80Payload(), { requestTier: "neovin_include_generic" }));
    expect(inc.evidence.blockers).toContain("request_tier_not_strict");
    const basic = await T(scenario(qx80Payload(), { requestTier: "basic_decoder" }));
    for (const b of [g, inc, basic]) expect(b.configurationVerified).toBe(false);
  });

  it.each(["used", "cpo"])("%s is never verified and carries no codes", async (cond) => {
    const b = await T(scenario(qx80Payload(), { condition: cond }));
    expect(b.configurationVerified).toBe(false);
    expect(b.condition).toBe(cond);
    expect(b.evidence.blockers).toContain("condition_not_new");
    expect([b.paintCode, b.versionCode, b.drivetrain, b.modelYear]).toEqual([null, null, null, null]);
    expect(b.evidence.fields.paintCode.status).toBe("not_applicable");
  });

  it("unknown condition fails closed; mileage and age cannot make a car new", async () => {
    const u = await T(scenario(qx80Payload(), { condition: "", listingOver: { mileage: 0, year: 2027 } }));
    expect(u.condition).toBeNull();
    expect(u.evidence.blockers).toContain("condition_unknown");
    expect(u.configurationVerified).toBe(false);
  });

  it("listing identity that disagrees with the factory record is a conflict", async () => {
    const s = scenario(qx80Payload(), { file: { year: 2027, make: "INFINITI", model: "QX80", trim: "Luxe" } });
    const b = await T(s);
    expect(b.conflicts).toEqual(["trim"]);
    expect(b.configurationVerified).toBe(false);
  });

  it("VIN, tenant, snapshot and hash binding must all hold", async () => {
    const cases = [
      scenario(qx80Payload(), { snapshotOver: { vin: "JN8AZ3BEXV9739999" } }),
      scenario(qx80Payload(), { snapshotOver: { tenant_id: "00000000-0000-4000-8000-000000000000" } }),
      scenario(qx80Payload(), { snapshotOver: { id: "other" } }),
      scenario(qx80Payload(), { snapshotOver: { payload_hash: "0".repeat(64) } }),
    ];
    for (const s of cases) {
      const b = await T(s);
      expect(b.evidence.blockers).toContain("source_snapshot_mismatch");
      expect(b.configurationVerified).toBe(false);
      expect(b.paintCode).toBeNull();
    }
    const payloadVin = await T(scenario(qx80Payload(), { snapshotOver: { payload: qx80Payload({ vin: "JN8AZ3BEXV9739999" }) } }));
    expect(payloadVin.evidence.blockers).toContain("payload_vin_mismatch");
    const listingVin = await T(scenario(qx80Payload(), { listingOver: { vin: "JN8AZ3BEXV9739999" } }));
    expect(listingVin.evidence.blockers).toContain("listing_vin_mismatch");
    const unread = await T({ ...scenario(qx80Payload()), snapshot: null });
    expect(unread.evidence.blockers).toContain("source_snapshot_unreadable");
  });

  it("stale parser, unconfirmed capture, unlive listing and open truth conflicts all block", async () => {
    const stale = await T(scenario(qx80Payload(), { sheetOver: { parser_version: 1 } }));
    const cap = await T(scenario(qx80Payload(), { captureStatus: "failed" }));
    const sold = await T(scenario(qx80Payload(), { status: "sold" }));
    const truth = await T({ ...scenario(qx80Payload()), truth: { has_unresolved_conflicts: true, snapshot_version: 4 } });
    expect(stale.evidence.blockers).toContain("parser_revision_stale");
    expect(cap.evidence.blockers).toContain("source_capture_unconfirmed");
    expect(sold.evidence.blockers).toContain("listing_not_live");
    expect(truth.evidence.blockers).toContain("truth_record_has_unresolved_conflicts");
    for (const b of [stale, cap, sold, truth]) expect(b.configurationVerified).toBe(false);
  });

  it("binds to VIN, inventory instance, store, snapshot and parser revision", async () => {
    const s = scenario(qx80Payload());
    const b = await T(s);
    expect(b.inventoryInstanceId).toBe(s.listing.id);
    expect(b.evidence.binding).toMatchObject({
      tenantId: TENANT, vin: s.vin, inventoryInstanceId: s.listing.id, storeId: s.listing.owning_store_id,
      sourceSnapshotId: s.snapshot.id, payloadHash: s.snapshot.payload_hash, requestTier: "neovin_strict",
      captureStatus: "stored", parser: "neovin-sheet", parserVersion: 2, truthSnapshotVersion: 3,
    });
    expect(b.evidence.binding.rulesRevision).toContain("test-reviewed-1");
    // hero-2: paint needs installed evidence; the bump moves every detail_version once.
    expect(b.evidence.binding.rulesRevision).toMatch(/^hero-2;/);
  });
});

describe("sanitization", () => {
  it("carries no raw response, prices, option names, endpoint or listing price", async () => {
    const b = await T(scenario(qx80Payload()));
    const json = JSON.stringify(b);
    const nums: number[] = [];
    const walk = (v: unknown) => { if (typeof v === "number") nums.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
    walk(b);
    expect(nums.sort()).toEqual([2, 2027, 3]);
    for (const bad of ["94590", "98205", "101505", "123457", "msrp", "price", "Kick Plates", "Premium Paint",
      "Dynamic Metal", "installed_options", "features", "warranty", "provider.example", "endpoint", "api_key", "sale_price"]) {
      expect(json, bad).not.toContain(bad);
    }
    expect(Object.keys(b).sort()).toEqual(["appearanceCodes", "condition", "configurationVerified", "conflicts", "detailVersion",
      "drivetrain", "evidence", "inventoryInstanceId", "make", "model", "modelYear", "paintCode", "roofCode", "schemaVersion",
      "trim", "versionCode", "vin", "wheelCode"]);
  });
});

describe("nightly sync preserves the verified configuration", () => {
  it("re-derives the identical block after mergeFeedMcAttributes", async () => {
    const s = scenario(qx80Payload());
    const before = await T(s);
    const prior = s.listing.mc_attributes as Record<string, unknown>;
    const feed = { drivetrain: "4WD", exterior_color: "Gray", trim: "Autograph", price: 1, options: ["feed copy"] };
    const merged = mergeFeedMcAttributes(prior, feed, "2026-12-10T03:00:00.000Z");
    const after = await T({ ...s, listing: { ...s.listing, mc_attributes: merged, price: 88888, mileage: 9 } });
    expect(after).toEqual(before);
    expect(after.configurationVerified).toBe(true);
  });

  it("a feed that rebuilds mc_attributes without the build sheet does not lose it", () => {
    const s = scenario(qx80Payload());
    const merged = mergeFeedMcAttributes(s.listing.mc_attributes as Record<string, unknown>, { trim: "x" }, "2026-12-10T03:00:00.000Z");
    expect(merged.build_sheet).toEqual((s.listing.mc_attributes as Record<string, unknown>).build_sheet);
  });
});

describe("detailVersion invalidation", () => {
  it("is stable for the same inputs", async () => {
    expect((await T(scenario(qx80Payload()))).detailVersion).toBe((await T(scenario(qx80Payload()))).detailVersion);
  });

  it("moves when the normalized configuration moves", async () => {
    const base = (await T(scenario(qx80Payload()))).detailVersion;
    const paint = (await T(scenario(qx80Payload({ exterior_color: { code: "KAD", confidence: "1.0" } })))).detailVersion;
    const rules = (await deriveHeroConfiguration(scenario(qx80Payload()))).detailVersion;
    const cond = (await T(scenario(qx80Payload(), { condition: "used" }))).detailVersion;
    const listing = (await T(scenario(qx80Payload(), { file: { year: 2027, make: "INFINITI", model: "QX80", trim: "Luxe" } }))).detailVersion;
    expect(new Set([base, paint, rules, cond, listing]).size).toBe(5);
  });

  it("the row-level detail_version moves on a listing identity or store change that the row hash alone misses", async () => {
    const row = { mc_attributes: { a: 1 }, condition: "new", owning_store_id: "s1" };
    const file = { year: 2027, make: "INFINITI", model: "QX80", trim: "Autograph" };
    const v = await detailVersion(row, null, heroIdentityMaterial(row, file));
    expect(await detailVersion(row, null, heroIdentityMaterial(row, { ...file, trim: "Luxe" }))).not.toBe(v);
    expect(await detailVersion(row, null, heroIdentityMaterial({ ...row, owning_store_id: "s2" }, file))).not.toBe(v);
    expect(await detailVersion(row, null, heroIdentityMaterial({ ...row, price: 1 }, file))).toBe(v);
  });
});

describe("autofilm-feed wiring", () => {
  const feed = readFileSync(join(__dirname, "../../functions/autofilm-feed/index.ts"), "utf8");
  it("serves the block on the detail call, both addressing forms", () => {
    expect(feed).toMatch(/verified_hero_configuration,\n\s*\}\);/);
    expect(feed).toMatch(/pathVin \|\| url\.searchParams\.get\("vin"\)/);
  });
  it("reads the saved response tenant-, VIN- and id-scoped, and only the one the sheet names", () => {
    expect(feed).toMatch(/from\("neovin_snapshots"\)\.select\("id, tenant_id, vin, payload, payload_hash"\)\s*\.eq\("tenant_id", tenantId\)\.eq\("vin", detailVin\)\.eq\("id", String\(ss\.id\)\)/);
  });
  it("list and detail fold the same identity material into detail_version", () => {
    expect(feed.match(/heroIdentityMaterial\(/g)?.length).toBe(2);
  });
  it("cannot fail the detail call", () => {
    expect(feed).toMatch(/derivation_failed/);
  });
});
