// @vitest-environment node
// The reference index against the ten INFINITI QX label copies
// (src/lib/factorySticker/__acceptance__/infinitiQx): each VIN's real NeoVIN
// decode is looked up exactly as instant-vin would, and the answer is
// compared with the NHTSA stars and EPA figures the copy prints.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { referenceEpa, referenceNhtsa } from "../../functions/instant-vin/reference/index.ts";
import { composeInstantVin } from "../../functions/instant-vin/contract.ts";
import { INFINITI_QX_REFERENCES, type Stars } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references.ts";

const DIR = resolve(__dirname, "../../../src/lib/factorySticker/__acceptance__/infinitiQx");
const PAYLOADS = JSON.parse(gunzipSync(readFileSync(join(DIR, "neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;
const printed = (s: Stars) => (s === null ? "not_rated" : s);

async function infinitiAgreement() {
  const rows = [];
  for (const ref of INFINITI_QX_REFERENCES) {
    const p = PAYLOADS[ref.vin];
    const [year, make, model] = [String(p.year), String(p.make), String(p.model)];
    const nhtsa = await referenceNhtsa({ year, make, model, drive: String(p.drivetrain), body: String(p.body_type ?? ""), doors: String(p.doors ?? ""), cab: String(p.cab_type ?? "") });
    const epa = await referenceEpa({ ymm: `${year} ${make} ${model}`, trim: String(p.trim), payload: p });
    const want = Object.fromEntries(Object.entries(ref.nhtsa).map(([k, v]) => [k, printed(v)]));
    const nhtsaVerdict = !nhtsa ? "not_covered"
      : nhtsa.ratings && JSON.stringify(nhtsa.ratings) === JSON.stringify(want) ? "agree" : "disagree";
    const epaVerdict = !epa ? "not_covered"
      : "error" in epa ? `refused:${epa.error}`
      : epa.city === ref.epa.city && epa.highway === ref.epa.highway && epa.combined === ref.epa.combined ? "agree" : "disagree";
    rows.push({
      vin: ref.vin, label: `${ref.titleYear} ${ref.model} ${ref.titleTrim}`, decode: `${year} ${make} ${model} ${p.trim} ${p.drivetrain}`,
      nhtsa: { verdict: nhtsaVerdict, status: nhtsa?.status ?? null, local: nhtsa?.ratings ?? null, printed: want, evidence: nhtsa?.vehicleDescriptions ?? [] },
      epa: { verdict: epaVerdict, local: epa && !("error" in epa) ? { city: epa.city, highway: epa.highway, combined: epa.combined } : null, printed: { city: ref.epa.city, highway: ref.epa.highway, combined: ref.epa.combined } },
    });
  }
  return rows;
}

describe("reference index on the ten INFINITI QX copies", () => {
  it("covers every copy for NHTSA (MY2026 from the flat file, MY2027 from the api.nhtsa.gov capture) and none for EPA until its download", async () => {
    const rows = await infinitiAgreement();
    expect(rows.map((r) => [r.vin, r.nhtsa.verdict, r.epa.verdict])).toEqual([
      ["5N1AC0EX8VC610764", "agree", "not_covered"],
      ["5N1AC0FX8VC613601", "agree", "not_covered"],
      ["5N1AC0JY4VC613899", "agree", "not_covered"],
      // Printed before NHTSA published the 2027 QX60 AWD's frontal and rollover stars; the index carries them now.
      ["5N1AL1F86VC331178", "disagree", "not_covered"],
      ["5N1AL1F99VC350574", "agree", "not_covered"],
      ["5N1AL1HZ6VC346379", "disagree", "not_covered"],
      ["5N1AL1HZ8VC350739", "agree", "not_covered"],
      ["JN8AZ3BE9V9730002", "agree", "not_covered"],
      // The only MY2026 copy: NHTSA lists the 2026 QX80 AWD untested, as the copy prints.
      ["JN8AZ3CC5T9624253", "agree", "not_covered"],
      ["JN8AZ3DB4V9470496", "agree", "not_covered"],
    ]);
    expect(rows[8].nhtsa).toMatchObject({ status: "not_rated", evidence: ["2026 INFINITI QX80 SUV AWD"] });
    expect(rows[3].nhtsa).toMatchObject({ status: "verified", evidence: ["2027 INFINITI QX60 SUV ICE AWD"], local: { frontalDriver: 4, frontalPassenger: 4, rollover: 4 } });
  });

  it("feeds composeInstantVin unchanged", async () => {
    const vin = "JN8AZ3CC5T9624253";
    const p = PAYLOADS[vin];
    const nhtsa = await referenceNhtsa({ year: String(p.year), make: String(p.make), model: String(p.model), drive: String(p.drivetrain), body: String(p.body_type ?? ""), doors: String(p.doors ?? ""), cab: String(p.cab_type ?? "") });
    const epa = await referenceEpa({ ymm: `${p.year} ${p.make} ${p.model}`, trim: String(p.trim), payload: p });
    const out = composeInstantVin({ vin, payload: p, epa, nhtsa, now: "2026-12-22T00:00:00.000Z" });
    expect(out.result.nhtsa).toEqual({ status: "not_rated", reason: "nhtsa_lists_variant_unrated" });
    expect(out.result.epa).toEqual({ status: "not_requested", reason: "epa_not_requested" });
    expect(out.result.contract).toBe("instant-vin/1");
  });
});
