import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  deriveHeroConfiguration, heroIdentityMaterial, PRODUCTION_RULES, CATALOG_VERSION_CODES, type HeroConfigInput,
  appearanceIdentitySha, IDENTITY_DOMAINS, HERO_CONFIG_SCHEMA, type ReviewedRules, type InteriorVisibility,
} from "../../functions/autofilm-feed/heroConfig.ts";
import { mergeFeedMcAttributes } from "../../functions/_shared/mcAttributesMerge.ts";
import { detailVersion } from "../../functions/_shared/lotFeedRow.ts";
import { extractNeovin } from "../../functions/_shared/neovinExtract.ts";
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

  it("a known appearance option cannot hide an installed code with missing detail", async () => {
    const p = qx60Payload({ options_packages: "TST1,UNKNOWN" });
    expect(extractNeovin(p).completeness.gaps).toContain("installed_code_without_detail");
    const b = await T(scenario(p));
    expect(b.appearanceCodes).toBeNull();
    expect(b.configurationVerified).toBe(false);
    expect(b.evidence.blockers).toContain("appearance_installed_list_incomplete");
    for (const identity of Object.values(b.identities)) expect(identity.sha).toBeNull();
  });

  it("a known appearance option still requires an affirmative installed list", async () => {
    const b = await T(scenario(qx60Payload({ options_packages: undefined })));
    expect(b.appearanceCodes).toBeNull();
    expect(b.configurationVerified).toBe(false);
    expect(b.evidence.blockers).toContain("appearance_installed_list_incomplete");
  });

  it("an unmapped installed item conflict cannot hide behind a known appearance option", async () => {
    const p = qx60Payload({
      options_packages: "TST1,OTHER",
      installed_options: [
        { code: "TSTP", name: "Test Paint", type: "Paint", verified: true },
        { code: "OTHER", name: "Other option", type: "O", verified: true, msrp: "100" },
        { code: "OTHER", name: "Other option", type: "O", verified: true, msrp: "200" },
      ],
    });
    expect(extractNeovin(p).completeness.gaps).toContain("installed_item_conflict");
    const b = await T(scenario(p));
    expect(b.appearanceCodes).toBeNull();
    expect(b.configurationVerified).toBe(false);
    expect(b.evidence.blockers).toContain("appearance_installed_list_incomplete");
  });

  it("a proven appearance item does not require a known price", async () => {
    const p = qx60Payload({ installed_options_details: [
      { code: "TST1", name: "Test Appearance Package", type: "P", verified: true },
    ] });
    expect(extractNeovin(p).completeness.gaps).toEqual(["installed_item_unpriced"]);
    const b = await T(scenario(p));
    expect(b.appearanceCodes).toEqual(["TAPP1"]);
    expect(b.configurationVerified).toBe(true);
    expect(b.evidence.blockers).toEqual([]);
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
      scenario(qx80Payload(), { snapshotOver: { tenant_id: null } }),
      scenario(qx80Payload(), { snapshotOver: { tenant_id: undefined } }),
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

  it("missing listing custody or failed identity reads cannot expose a verified configuration", async () => {
    const cases = [
      [scenario(qx80Payload(), { listingOver: { tenant_id: null } }), "listing_tenant_mismatch"],
      [scenario(qx80Payload(), { listingOver: { tenant_id: "other" } }), "listing_tenant_mismatch"],
      [scenario(qx80Payload(), { listingOver: { id: null } }), "inventory_instance_missing"],
      [scenario(qx80Payload(), { listingOver: { owning_store_id: null, store_id: null } }), "owning_store_missing"],
      [{ ...scenario(qx80Payload()), identityReadFailed: true }, "identity_read_failed"],
    ] as const;
    for (const [s, blocker] of cases) {
      const b = await T(s);
      expect(b.evidence.blockers).toContain(blocker);
      expect(b.configurationVerified).toBe(false);
      expect(b.paintCode).toBeNull();
      expect(Object.values(b.identities).every(i => i.status === "unverified" && i.sha === null)).toBe(true);
    }
  });

  it("contradictory request tiers cannot masquerade as a strict decode", async () => {
    const original = scenario(qx80Payload());
    const mc = original.listing.mc_attributes as Record<string, unknown>;
    const sheet = mc.build_sheet as Record<string, unknown>;
    const ss = sheet.source_snapshot as Record<string, unknown>;
    for (const [a, b] of [["neovin_strict", "basic_decoder"], ["neovin_include_generic", "neovin_strict"]]) {
      const candidate = scenario(qx80Payload(), { sheetOver: { request_tier: a, source_snapshot: { ...ss, request_tier: b } } });
      const result = await T(candidate);
      expect(result.evidence.blockers).toContain("request_tier_not_strict");
      expect(result.configurationVerified).toBe(false);
      expect(Object.values(result.identities).every(i => i.sha === null)).toBe(true);
    }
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
    // hero-4: complete installed appearance evidence invalidates cached detail once.
    expect(b.evidence.binding.rulesRevision).toMatch(/^hero-4;/);
  });
});

describe("sanitization", () => {
  it("carries no raw response, prices, option names, endpoint or listing price", async () => {
    const b = await T(scenario(qx80Payload()));
    const json = JSON.stringify(b);
    const nums: number[] = [];
    const walk = (v: unknown) => { if (typeof v === "number") nums.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
    walk(b);
    expect(nums.sort()).toEqual([1, 1, 1, 2, 2027, 3]);
    for (const bad of ["94590", "98205", "101505", "123457", "msrp", "price", "Kick Plates", "Premium Paint",
      "Dynamic Metal", "installed_options", "features", "warranty", "provider.example", "endpoint", "api_key", "sale_price"]) {
      expect(json, bad).not.toContain(bad);
    }
    expect(Object.keys(b).sort()).toEqual(["appearanceCodes", "condition", "configurationVerified", "conflicts", "detailVersion",
      "drivetrain", "evidence", "identities", "inventoryInstanceId", "make", "model", "modelYear", "paintCode", "roofCode", "schemaVersion",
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
  it("passes authoritative file and truth read failures into the fail-closed resolver", () => {
    expect(feed).toContain("identityReadFailed: Boolean(fileRes.error || snapRes.error)");
  });
  it("cannot fail the detail call", () => {
    expect(feed).toMatch(/derivation_failed/);
  });
});

describe("exterior-first appearance identities", () => {
  const Q80 = "2027|INFINITI|QX80";
  const rulesWith = (visibility: InteriorVisibility | null, interior = true): ReviewedRules => ({
    ...TEST_RULES,
    revision: "test-reviewed-appearance-1",
    appearance: {
      [Q80]: {
        ...(visibility ? { exteriorProfile: { profileId: "signature-nose-left-dusk-v1", approvalRef: "profile-review-1", interiorVisibility: visibility } } : {}),
        ...(interior ? { interior: {
          "interior:TGRA": { color: "Graphite", material: "Semi-aniline leather", seating: "7-seat", dashboard: "Graphite open-pore wood", approvalRef: "int-review-1" },
          "interior:TSAD": { color: "Saddle Brown", material: "Semi-aniline leather", seating: "7-seat", dashboard: "Graphite open-pore wood", approvalRef: "int-review-2" },
        } } : {}),
      },
    },
  });
  const car = (interior: string | null, vin = "JN8AZ3BEXV9730011") => scenario(qx80Payload({ vin, interior_color: interior ? { code: interior, name: interior } : null, base_int_color: null }));

  it("the block schema is version 2 and always carries all three identities", async () => {
    const b = await T(scenario(qx80Payload()));
    expect(HERO_CONFIG_SCHEMA).toBe("autolabels.verified-hero-configuration/2");
    expect(Object.keys(b.identities).sort()).toEqual(["exteriorAppearance", "fullConfiguration", "interiorAppearance"]);
    for (const [k, id] of Object.entries(b.identities)) {
      expect(id.domain).toBe(IDENTITY_DOMAINS[k as keyof typeof IDENTITY_DOMAINS]);
      expect(id.version).toBe(1);
    }
  });

  it("production and today's test rules: every identity is unverified with a null sha (nothing is inferred)", async () => {
    for (const b of [await deriveHeroConfiguration(car("TGRA")), await T(car("TGRA")), await T(scenario({ ...QX80_PARTIAL_BUILD_SPECS }))]) {
      for (const id of Object.values(b.identities)) {
        expect(id.status).toBe("unverified");
        expect(id.sha).toBeNull();
        expect(id.blockers.length).toBeGreaterThan(0);
      }
    }
    const t = await T(car("TGRA"));
    expect(t.identities.exteriorAppearance.blockers).toEqual(["camera_profile_unapproved"]);
    expect(t.identities.interiorAppearance.blockers).toEqual(["interior_source_unproven"]);
    expect((await deriveHeroConfiguration(car("TGRA"))).identities.exteriorAppearance.blockers).toEqual(["configuration_not_verified"]);
  });

  it("acceptance: two VINs differing only in non-visible upholstery share one exterior identity and keep different full configuration ids", async () => {
    const rules = rulesWith("not-material");
    const a = await T(car("TGRA", "JN8AZ3BEXV9730011"), { rules });
    const b = await T(car("TSAD", "JN8AZ3BEXV9730012"), { rules });
    expect(a.identities.exteriorAppearance.status).toBe("verified");
    expect(a.identities.exteriorAppearance.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(a.identities.exteriorAppearance.sha).toBe(b.identities.exteriorAppearance.sha);
    expect(a.identities.exteriorAppearance).toMatchObject({ profileId: "signature-nose-left-dusk-v1", approvalRef: "profile-review-1" });
    expect(a.identities.fullConfiguration.status).toBe("verified");
    expect(b.identities.fullConfiguration.status).toBe("verified");
    expect(a.identities.fullConfiguration.sha).not.toBe(b.identities.fullConfiguration.sha);
    expect(a.identities.interiorAppearance.sha).not.toBe(b.identities.interiorAppearance.sha);
  });

  it("visible upholstery (a profile that shows the interior) gives two different exterior identities", async () => {
    const rules = rulesWith("material");
    const a = await T(car("TGRA"), { rules });
    const b = await T(car("TSAD"), { rules });
    expect(a.identities.exteriorAppearance.status).toBe("verified");
    expect(a.identities.exteriorAppearance.sha).not.toBe(b.identities.exteriorAppearance.sha);
  });

  it("unknown interior visibility fails closed", async () => {
    const b = await T(car("TGRA"), { rules: rulesWith("unknown") });
    expect(b.identities.exteriorAppearance).toMatchObject({ status: "unverified", sha: null, blockers: ["interior_visibility_unknown"] });
  });

  it("a visible interior that is not verified fails closed for the exterior too", async () => {
    const b = await T(car("TZZZ"), { rules: rulesWith("material") });
    expect(b.identities.interiorAppearance.blockers).toEqual(["interior_code_unreviewed"]);
    expect(b.identities.exteriorAppearance).toMatchObject({ status: "unverified", sha: null, blockers: ["visible_interior_not_verified"] });
    expect(b.identities.fullConfiguration).toMatchObject({ status: "unverified", sha: null });
  });

  it("no interior code: interior and full configuration unverified; exterior still verified under a not-material profile", async () => {
    const b = await T(car(null), { rules: rulesWith("not-material") });
    expect(b.identities.interiorAppearance.blockers).toEqual(["interior_code_missing"]);
    expect(b.identities.fullConfiguration.sha).toBeNull();
    expect(b.identities.exteriorAppearance.status).toBe("verified");
  });

  it("different paint, wheels or roof give different exterior identities", async () => {
    const rules = rulesWith("not-material");
    const base = (await T(car("TGRA"), { rules })).identities.exteriorAppearance.sha;
    const wheel: ReviewedRules = { ...rules, codeMaps: { ...rules.codeMaps, [Q80]: { ...rules.codeMaps[Q80], wheel: { "version:83617": "TWHL23" } } } };
    const roof: ReviewedRules = { ...rules, codeMaps: { ...rules.codeMaps, [Q80]: { ...rules.codeMaps[Q80], roof: { "paint:KCN": "TROOF9" } } } };
    expect((await T(car("TGRA"), { rules: wheel })).identities.exteriorAppearance.sha).not.toBe(base);
    expect((await T(car("TGRA"), { rules: roof })).identities.exteriorAppearance.sha).not.toBe(base);
    const paintRules: ReviewedRules = { ...rules, codeMaps: { ...rules.codeMaps, [Q80]: { ...rules.codeMaps[Q80], roof: { "paint:KAD": "TROOF1" } } } };
    const otherPaint = await T(scenario(qx80Payload({ interior_color: { code: "TGRA" }, exterior_color: { code: "KAD", name: "Test Paint" }, installed_options: [{ code: "KAD", name: "Test Paint", type: "Paint", verified: true }] })), { rules: paintRules });
    expect(otherPaint.paintCode).toBe("KAD");
    expect(otherPaint.identities.exteriorAppearance.status).toBe("verified");
    expect(otherPaint.identities.exteriorAppearance.sha).not.toBe(base);
  });

  it("a different camera profile is a different exterior identity", async () => {
    const r1 = rulesWith("not-material");
    const r2: ReviewedRules = { ...r1, appearance: { [Q80]: { ...r1.appearance![Q80], exteriorProfile: { profileId: "retail-daylight-v1", approvalRef: "profile-review-2", interiorVisibility: "not-material" } } } };
    expect((await T(car("TGRA"), { rules: r1 })).identities.exteriorAppearance.sha).not.toBe((await T(car("TGRA"), { rules: r2 })).identities.exteriorAppearance.sha);
  });

  it("an unverified configuration (used, conflict, generic) never yields an identity even with reviewed appearance rules", async () => {
    const rules = rulesWith("not-material");
    for (const s of [scenario(qx80Payload({ interior_color: { code: "TGRA" } }), { condition: "used" }),
      scenario(qx80Payload({ interior_color: { code: "TGRA" }, version: "Autograph AWD" })),
      scenario(qx80Payload({ interior_color: { code: "TGRA" }, is_generic: true }), { requestTier: "neovin_include_generic" })]) {
      const b = await T(s, { rules });
      expect(b.configurationVerified).toBe(false);
      for (const id of Object.values(b.identities)) expect(id).toMatchObject({ status: "unverified", sha: null, blockers: ["configuration_not_verified"] });
    }
  });

  it("domain separation: the same material hashes differently per identity and per version", async () => {
    const m = { a: 1 };
    const shas = await Promise.all([appearanceIdentitySha("fullConfiguration", m), appearanceIdentitySha("exteriorAppearance", m), appearanceIdentitySha("interiorAppearance", m), appearanceIdentitySha("exteriorAppearance", m, 2)]);
    expect(new Set(shas).size).toBe(4);
    expect(await appearanceIdentitySha("exteriorAppearance", { b: [1, 2], a: { y: 1, x: 2 } })).toBe(await appearanceIdentitySha("exteriorAppearance", { a: { x: 2, y: 1 }, b: [1, 2] }));
  });

  it("each identity records its source revision; the evidence revision moving moves it", async () => {
    const rules = rulesWith("not-material");
    const b = await T(car("TGRA"), { rules });
    for (const id of Object.values(b.identities)) expect(id.sourceRevision).toBe(`${b.evidence.binding.rulesRevision}|${b.evidence.binding.sourceSnapshotId}`);
  });

  it("the identities move the block's detailVersion", async () => {
    const a = await T(car("TGRA"), { rules: rulesWith("not-material") });
    const b = await T(car("TGRA"), { rules: { ...rulesWith("not-material"), appearance: { [Q80]: { ...rulesWith("not-material").appearance![Q80], interior: {} } } } });
    expect(a.evidence.binding.rulesRevision).toBe(b.evidence.binding.rulesRevision);
    expect(a.detailVersion).not.toBe(b.detailVersion);
  });

  it("production ships no reviewed appearance evidence", () => {
    expect(PRODUCTION_RULES.appearance).toBeUndefined();
  });
});
