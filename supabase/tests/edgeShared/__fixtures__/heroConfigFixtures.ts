// Inputs for the VerifiedHeroConfiguration tests and the exported example
// responses. SYNTHETIC: payload shapes copy neovinResponses.ts (itself modelled
// on the saved production responses). Option codes, paint codes other than KCN,
// and every reviewed-map entry are invented test data, not factory facts.

import { structuredSheet } from "../../../functions/_shared/neovinSheet.ts";
import { QX80_PARTIAL_BUILD_SPECS } from "./neovinResponses.ts";
import type { ReviewedRules } from "../../../functions/autofilm-feed/heroConfig.ts";

export const TENANT = "11111111-2222-4333-8444-555555555555";
export const STORE = "66666666-7777-4888-8999-000000000000";

type Obj = Record<string, unknown>;

/** A strict, complete 2027 QX80 response: the audited shape with record_source made complete, drivetrain present and an
 *  installed factory paint row for KCN. The audited response itself has no such row (see "paint needs installed evidence"). */
export function qx80Payload(over: Obj = {}): Obj {
  return {
    ...QX80_PARTIAL_BUILD_SPECS,
    trim: "Autograph",
    version: "Autograph 4WD",
    drivetrain: "4WD",
    record_source: "build_specs",
    manufacturer_code: "83617",
    installed_options: [{ code: "KCN", name: "Dynamic Metal", type: "Paint", verified: true }],
    ...over,
  };
}

export function qx60Payload(over: Obj = {}): Obj {
  return {
    vin: "5N1DL1HS0VC000060", year: "2027", make: "INFINITI", model: "QX60", trim: "Sport", version: "Sport AWD",
    drivetrain: "AWD", manufacturer_code: "84417", record_source: "build_specs", msrp: "60000",
    options_packages: "TST1",
    installed_options_details: [{ code: "TST1", name: "Test Appearance Package", msrp: "1000", type: "P", verified: true }],
    available_options_details: [{ code: "TSTW", name: "Test Wheel Option", msrp: "900", type: "O" }],
    exterior_color: { code: "TSTP", name: "Test Paint", confidence: "1.0" },
    installed_options: [{ code: "TSTP", name: "Test Paint", type: "Paint", verified: true }],
    ...over,
  };
}

export function qx65Payload(over: Obj = {}): Obj {
  return {
    vin: "5N1DL1HS0VC000065", year: "2027", make: "INFINITI", model: "QX65", trim: "Luxe", version: "Luxe AWD",
    drivetrain: "All Wheel Drive", manufacturer_code: "85017", record_source: "build_specs", msrp: "55000",
    options_packages: "",
    installed_options_details: [],
    exterior_color: { code: "TSTQ", name: "Test Paint Two", confidence: "0.8" },
    installed_options: [{ code: "TSTQ", name: "Test Paint Two", type: "Paint", verified: true }],
    ...over,
  };
}

/** Test-only reviewed rules: proves the logic once evidence exists. Production ships PRODUCTION_RULES. */
export const TEST_RULES: ReviewedRules = {
  revision: "test-reviewed-1",
  versionCodeField: "manufacturer_code",
  codeMaps: {
    "2027|INFINITI|QX80": { roof: { "paint:KCN": "TROOF1" }, wheel: { "version:83617": "TWHL22" }, appearance: { "option:TAPX": "TAPX" } },
    "2027|INFINITI|QX60": { roof: { "paint:TSTP": "TROOF2" }, wheel: { "option:TSTW": "TWHL21", "version:84417": "TWHL20" }, appearance: { "option:TST1": "TAPP1" } },
    "2027|INFINITI|QX65": { roof: { "paint:TSTQ": "TROOF3" }, wheel: { "version:85017": "TWHL19" }, appearance: { "option:TAPZ": "TAPZ" } },
  },
};

export const SNAPSHOT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
export const PAYLOAD_HASH = "f".repeat(64);

/** The listing row and snapshot the endpoint reads, built the way marketcheck-specs stores them. */
export function scenario(payload: Obj, opts: {
  condition?: string; status?: string; requestTier?: string; captureStatus?: string; file?: Obj | null;
  snapshotOver?: Obj; listingOver?: Obj; mcOver?: Obj; sheetOver?: Obj;
} = {}) {
  const vin = String(payload.vin);
  const sheet = {
    ...structuredSheet(payload)!,
    request_tier: opts.requestTier ?? "neovin_strict",
    source_snapshot: {
      id: SNAPSHOT_ID, payload_hash: PAYLOAD_HASH, endpoint: "https://provider.example/neovin/" + vin,
      request_tier: opts.requestTier ?? "neovin_strict", fetched_at: "2026-12-01T00:00:00.000Z",
      capture_status: opts.captureStatus ?? "stored",
    },
    ...(opts.sheetOver ?? {}),
  };
  const listing: Obj = {
    id: "99999999-8888-4777-8666-555555555555", tenant_id: TENANT, vin, status: opts.status ?? "published",
    archived_at: null, condition: opts.condition ?? "new", owning_store_id: STORE, price: 123457, mileage: 5,
    mc_attributes: {
      build_sheet: sheet, specs_source: "neovin",
      decoded_facts: { drivetrain: payload.drivetrain ?? null, source: "neovin", source_snapshot_id: SNAPSHOT_ID, parser_version: 2, decoded_at: null },
      ...(opts.mcOver ?? {}),
    },
    ...(opts.listingOver ?? {}),
  };
  const file = opts.file === undefined
    ? { vin, year: payload.year, make: payload.make, model: payload.model, trim: payload.trim, stock_number: "S1" }
    : opts.file;
  const snapshot = { id: SNAPSHOT_ID, tenant_id: TENANT, vin, payload, payload_hash: PAYLOAD_HASH, ...(opts.snapshotOver ?? {}) };
  return { tenantId: TENANT, vin, listing, file, snapshot, truth: { has_unresolved_conflicts: false, snapshot_version: 3 }, detailVersion: "d".repeat(32) };
}
