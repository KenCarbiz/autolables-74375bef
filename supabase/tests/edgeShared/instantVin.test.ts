import { describe, expect, it } from "vitest";
import {
  composeInstantVin, decideDecode, toCents, vinVerdict, INSTANT_VIN_CONTRACT, INSTANT_VIN_STATES,
  type DecodeAdmissionInput,
} from "../../functions/instant-vin/contract.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaSafetyRecord } from "../../functions/_shared/nhtsaSafety.ts";
import type { EpaRecord } from "../../functions/_shared/epaLookup.ts";
import { AVAILABLE_ONLY, FACTS_ONLY, PACKAGES_AND_EDGE_PRICES, QX80_PARTIAL_BUILD_SPECS } from "./__fixtures__/neovinResponses.ts";

const NOW = "2026-12-22T00:00:00.000Z";
const EPA: EpaRecord = {
  vehicleId: 1, matchedOption: "2027 INFINITI QX80 4WD", city: 16, highway: 21, combined: 18, annualFuelCost: 3350,
  co2TailpipeGpm: 491, ghgScore: 3, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
  matchBasis: { matcher_version: "epa-match-v7", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "3.5", candidates: 1 },
  matcherVersion: "epa-match-v7", source: "fueleconomy.gov", checkedAt: NOW,
};
const nhtsa = (over: Partial<NhtsaSafetyRecord>): NhtsaSafetyRecord => ({
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
  ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
  safetyConcerns: [], vehicleIds: [20001], vehicleDescriptions: ["2027 INFINITI QX80 SUV 4WD"], matchEvidence: "single_variant",
  ...over,
} as NhtsaSafetyRecord);

// The shared fixtures carry invented VINs; a North American one must still pass its check digit here.
const VALID = "1HGCM82633A004352";
const onValidVin = <T extends object>(payload: T) => ({ year: "2025", make: "NISSAN", model: "Pathfinder", trim: "Platinum", ...payload, vin: VALID });

const admit = (over: Partial<DecodeAdmissionInput> = {}): DecodeAdmissionInput => ({
  entryKind: "vin", vin: vinVerdict("1HGCM82633A004352"), inventory: "confirmed_miss", authorized: true,
  masterEnabled: true, rooftopEnabled: true, automaticMissEnabled: true, ...over,
});

describe("vinVerdict", () => {
  it("passes a North American VIN whose check digit matches", () => {
    expect(vinVerdict("1HGCM82633A004352")).toEqual({ ok: true, vin: "1HGCM82633A004352", checkDigit: "passed" });
  });
  it("refuses a North American VIN whose check digit fails", () => {
    expect(vinVerdict("1HGCM82643A004352")).toEqual({ ok: false, reason: "check_digit" });
  });
  it("does not apply the check digit outside WMI 1-5", () => {
    expect(vinVerdict("JN8AZ3BEXV9730011")).toMatchObject({ ok: true, checkDigit: "not_applicable" });
  });
  it("refuses I, O and Q instead of folding them", () => {
    expect(vinVerdict("1HGCM82633AO04352")).toEqual({ ok: false, reason: "characters" });
  });
  it("refuses a wrong length", () => {
    expect(vinVerdict("1HGCM82633A00435")).toEqual({ ok: false, reason: "length" });
  });
});

describe("decideDecode: only a confirmed, authorized, enabled, valid VIN miss buys a decode", () => {
  it("admits the one case", () => expect(decideDecode(admit())).toEqual({ admit: true }));
  const refusals: Array<[string, Partial<DecodeAdmissionInput>, string]> = [
    ["a stock-number miss", { entryKind: "stock" }, "stock_entry"],
    ["an invalid VIN", { vin: vinVerdict("1HGCM82643A004352") }, "invalid_vin"],
    ["a failed inventory lookup", { inventory: "lookup_failure" }, "inventory_unconfirmed"],
    ["an unchecked inventory", { inventory: "not_checked" }, "inventory_unconfirmed"],
    ["an ambiguous match", { inventory: "ambiguous_match" }, "inventory_ambiguous"],
    ["an inventory match", { inventory: "match" }, "inventory_match"],
    ["an unauthorized caller", { authorized: false }, "unauthorized"],
    ["the master switch off", { masterEnabled: false }, "disabled"],
    ["the rooftop switch off", { rooftopEnabled: false }, "disabled"],
    ["the automatic-miss switch off", { automaticMissEnabled: false }, "disabled"],
    ["a cancelled scan", { cancelled: true }, "cancelled"],
  ];
  for (const [name, over, reason] of refusals) {
    it(`refuses ${name}`, () => expect(decideDecode(admit(over))).toMatchObject({ admit: false, reason }));
  }
  it("names every refusal state from the published state list", () => {
    for (const [, over] of refusals) {
      const d = decideDecode(admit(over));
      if (!d.admit) expect(INSTANT_VIN_STATES).toContain(d.state);
    }
  });
});

describe("toCents", () => {
  it("converts without float drift and keeps unknown apart from zero", () => {
    expect(toCents("94590")).toBe(9459000);
    expect(toCents("1,234.5")).toBe(123450);
    expect(toCents("0.29")).toBe(29);
    expect(toCents("-1900")).toBe(-190000);
    expect(toCents("0")).toBe(0);
    expect(toCents("")).toBeNull();
    expect(toCents(null)).toBeNull();
    expect(toCents("12.345")).toBeNull();
  });
});

describe("composeInstantVin", () => {
  const qx = composeInstantVin({ vin: "JN8AZ3BEXV9730011", payload: QX80_PARTIAL_BUILD_SPECS, epa: EPA, nhtsa: nhtsa({}), now: NOW, fixture: true });

  it("carries the contract, the reconstructed label and never claims persistence", () => {
    expect(qx.result.contract).toBe(INSTANT_VIN_CONTRACT);
    expect(qx.result.document_label).toBe("Reconstructed factory build report");
    expect(qx.result.disclosure).toMatch(/not the original manufacturer-issued Monroney/);
    expect(qx.result.persisted).toBe(false);
    expect(qx.result.provenance.decode.fixture).toBe(true);
  });

  it("prices in cents from the source and reports the reference difference without altering it", () => {
    expect(qx.result.pricing).toMatchObject({
      base_msrp_cents: 9459000, options_total_cents: 137000, destination_cents: 224500,
      stated_total_cents: 9820500, calculated_total_cents: 9820500, reconciliation: "REVIEW_REQUIRED",
    });
    expect(qx.result.pricing.reasons).toContain("provider_record_partial");
  });

  it("is partial, not complete, on a partial provider record", () => {
    expect(qx.result.state).toBe("partial");
    expect(qx.result.provenance.decode.partial).toBe(true);
  });

  it("selects an existing template and hands the renderer the existing render data", () => {
    expect(qx.result.template.status).toBe("selected");
    expect(qx.render?.data.vin).toBe("JN8AZ3BEXV9730011");
    expect(qx.render?.data.identity).toMatchObject({ year: "2027", make: "INFINITI", model: "QX80" });
  });

  it("prints matched EPA and rated NHTSA figures with their sources", () => {
    expect(qx.result.epa).toMatchObject({ status: "matched", label_basis: "current_epa_estimate" });
    expect(qx.result.nhtsa).toMatchObject({ status: "rated", vehicle_ids: [20001] });
    expect(qx.render?.data.safety).toMatchObject({ overall: 5, rollover: 4 });
  });

  it("keeps a credit negative, a zero at zero and an unknown price unknown", () => {
    const r = composeInstantVin({ vin: VALID, payload: onValidVin(PACKAGES_AND_EDGE_PRICES), epa: null, nhtsa: null, now: NOW });
    const byCode = Object.fromEntries(r.result.installed.map((i) => [i.code, i]));
    expect(byCode.U99.msrp_cents).toBe(-190000);
    expect(byCode["44H"].msrp_cents).toBe(0);
    expect(byCode.ALLL.msrp_cents).toBeNull();
    expect(byCode.P02).toMatchObject({ kind: "package", msrp_cents: 265000 });
  });

  it("never lists an available-only option as installed", () => {
    const r = composeInstantVin({ vin: VALID, payload: onValidVin(AVAILABLE_ONLY), epa: null, nhtsa: null, now: NOW });
    expect(r.result.installed).toEqual([]);
  });

  it("marks an ambiguous EPA match and an unavailable source apart from missing", () => {
    const a = composeInstantVin({ vin: "JN8AZ3BEXV9730011", payload: QX80_PARTIAL_BUILD_SPECS, epa: { error: "ambiguous_option" }, nhtsa: null, now: NOW });
    expect(a.result.epa).toEqual({ status: "ambiguous", reason: "ambiguous_option" });
    expect(a.render?.data.epa ?? null).toBeNull();
    const u = composeInstantVin({ vin: "JN8AZ3BEXV9730011", payload: QX80_PARTIAL_BUILD_SPECS, epa: { error: "timeout_or_network" }, nhtsa: null, now: NOW });
    expect(u.result.epa.status).toBe("source_unavailable");
    expect(a.result.missing).toContain("epa:ambiguous");
  });

  it("separates not rated, ambiguous, not yet available and unavailable NHTSA answers, with no stars for any", () => {
    const run = (rec: NhtsaSafetyRecord, now = NOW) =>
      composeInstantVin({ vin: "JN8AZ3BEXV9730011", payload: QX80_PARTIAL_BUILD_SPECS, epa: EPA, nhtsa: rec, now });
    const notRated = run(nhtsa({ status: "not_rated", ratings: { overall: "not_rated", frontalDriver: "not_rated", frontalPassenger: "not_rated", sideFront: "not_rated", sideRear: "not_rated", rollover: "not_rated" } }));
    expect(notRated.result.nhtsa.status).toBe("not_rated");
    expect(notRated.render?.data.safety).toBeUndefined();
    const disagree = run(nhtsa({ status: "manual_review", ratings: null, matchEvidence: "candidates_disagree" }));
    expect(disagree.result.nhtsa).toEqual({ status: "ambiguous", reason: "candidates_disagree" });
    expect(disagree.render?.data.safety).toBeUndefined();
    const pending = run(nhtsa({ status: "unmatched", ratings: null, matchEvidence: "no_variant" }));
    expect(pending.result.nhtsa.status).toBe("not_yet_available");
    const old = run(nhtsa({ status: "unmatched", ratings: null, matchEvidence: "no_variant" }), "2029-01-01T00:00:00.000Z");
    expect(old.result.nhtsa.status).toBe("ambiguous");
    const down = run(nhtsa({ status: "unavailable", ratings: null, matchEvidence: "request_failed" }));
    expect(down.result.nhtsa.status).toBe("source_unavailable");
  });

  it("answers unavailable, with no render, when the decode names no vehicle or build", () => {
    const r = composeInstantVin({ vin: "JN8AZ3BEXV9730011", payload: { vin: "JN8AZ3BEXV9730011" }, epa: null, nhtsa: null, now: NOW });
    expect(r.result.state).toBe("unavailable");
    expect(r.render).toBeNull();
    expect(r.result.pricing.base_msrp_cents).toBeNull();
  });

  it("refuses a payload for another VIN and an invalid VIN", () => {
    expect(() => composeInstantVin({ vin: "1HGCM82633A004352", payload: QX80_PARTIAL_BUILD_SPECS, epa: null, nhtsa: null, now: NOW })).toThrow("instant_vin_vin_mismatch");
    expect(() => composeInstantVin({ vin: "1HGCM82643A004352", payload: {}, epa: null, nhtsa: null, now: NOW })).toThrow("instant_vin_invalid_vin:check_digit");
  });

  it("holds facts-only decodes out of complete", () => {
    const r = composeInstantVin({ vin: VALID, payload: onValidVin(FACTS_ONLY), epa: null, nhtsa: null, now: NOW });
    expect(r.result.state).not.toBe("complete");
  });
});
