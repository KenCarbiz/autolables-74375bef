import { describe, expect, it } from "vitest";
import { decideDrivetrain, isRatingMetadata, splitRatingMetadata } from "./sourceCorrections";
import { resolveReferenceVariant } from "./referenceVariants";
import { INFINITI_QX_REFERENCES } from "../__acceptance__/infinitiQx/references";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const base = { year: 2026, make: "INFINITI", model: "QX60", trim: "SPORT", source: "4WD" };

describe("recorded drivetrain corrections", () => {
  it("prints AWD for a 2026 QX60 SPORT whose feed says 4WD, keeping the source value and the manufacturer evidence", () => {
    const d = decideDrivetrain(base);
    expect(d.value).toBe("AWD");
    expect(d.sourceValue).toBe("4WD");
    expect(d.ruleId).toBe("infiniti-qx60-2026-awd-only-grades");
    expect(d.evidence?.url).toContain("infinitinews.com");
    expect(d.evidence?.quote).toMatch(/exclusively with Intelligent All-Wheel Drive/);
  });

  it("covers AUTOGRAPH and the long-form source spelling", () => {
    expect(decideDrivetrain({ ...base, trim: "Autograph", source: "Four Wheel Drive" }).value).toBe("AWD");
  });

  it("does not touch grades the manufacturer also sells with front-wheel drive", () => {
    for (const trim of ["PURE", "LUXE", "Luxe AWD", null]) {
      const d = decideDrivetrain({ ...base, trim });
      expect(d.value).toBe("4WD");
      expect(d.ruleId).toBeNull();
    }
  });

  it("is not a blanket 4WD = AWD equivalence", () => {
    expect(decideDrivetrain({ ...base, year: 2027 }).value).toBe("4WD");
    expect(decideDrivetrain({ ...base, model: "QX80" }).value).toBe("4WD");
    expect(decideDrivetrain({ ...base, make: "NISSAN", model: "PATHFINDER" }).value).toBe("4WD");
    expect(decideDrivetrain({ ...base, trim: "SPORT AUTOGRAPH" }).ruleId).toBeNull();
  });

  it("never invents a drivetrain and leaves other source values alone", () => {
    expect(decideDrivetrain({ ...base, source: null }).value).toBeNull();
    expect(decideDrivetrain({ ...base, source: "FWD" }).value).toBe("FWD");
    expect(decideDrivetrain({ ...base, source: "AWD" }).ruleId).toBeNull();
  });

  it("the corrected value now resolves the dedicated 2026 QX60 SPORT AWD layout", () => {
    const corrected = decideDrivetrain(base).value;
    const asIs = resolveReferenceVariant({ make: "INFINITI", modelYear: 2026, model: "QX60", trim: "SPORT", drivetrain: "4WD", fuelType: "Premium" });
    const fixed = resolveReferenceVariant({ make: "INFINITI", modelYear: 2026, model: "QX60", trim: "SPORT", drivetrain: corrected, fuelType: "Premium" });
    expect(asIs.status).not.toBe("matched");
    expect(fixed.status).toBe("matched");
  });
});

describe("2026 Hyundai Tucson: Hyundai sells it as FWD or AWD only", () => {
  const tucson = { year: 2026, make: "Hyundai", model: "Tucson", source: "4WD" };

  it("prints AWD for every gasoline grade whose feed says 4WD, with the Hyundai evidence", () => {
    for (const trim of ["SE", "SEL", "XRT", "Limited", "SEL Convenience", null]) {
      const d = decideDrivetrain({ ...tucson, trim });
      expect(d.value).toBe("AWD");
      expect(d.sourceValue).toBe("4WD");
      expect(d.ruleId).toBe("hyundai-tucson-2026-four-wheel-is-awd");
    }
    expect(decideDrivetrain({ ...tucson, trim: "SEL" }).evidence?.title).toMatch(/HTRAC AWD/);
  });

  it("leaves FWD, other years, other Hyundai models and the hybrid lines alone", () => {
    expect(decideDrivetrain({ ...tucson, trim: "SEL", source: "FWD" }).value).toBe("FWD");
    expect(decideDrivetrain({ ...tucson, trim: "SEL", year: 2027 }).value).toBe("4WD");
    expect(decideDrivetrain({ ...tucson, trim: "SEL", model: "Santa Fe" }).value).toBe("4WD");
    expect(decideDrivetrain({ ...tucson, trim: "SEL", model: "Tucson Hybrid" }).value).toBe("4WD");
    expect(decideDrivetrain({ ...tucson, trim: "Limited Hybrid" }).value).toBe("4WD");
    expect(decideDrivetrain({ ...tucson, trim: "SEL PHEV" }).value).toBe("4WD");
    expect(decideDrivetrain({ ...tucson, make: "Kia", model: "Tucson", trim: "SEL" }).value).toBe("4WD");
  });
});

describe("2026-2027 INFINITI QX80: INFINITI's own label copies say 4WD", () => {
  const qx80 = { make: "INFINITI", model: "QX80", source: "AWD" };

  it("prints 4WD where the decoder says AWD, keeping the source value and citing the label copies", () => {
    for (const [year, trim, ruleId] of [
      [2026, "Autograph", "infiniti-qx80-2026-labelled-4wd"], [2027, "Luxe", "infiniti-qx80-2027-labelled-4wd"],
      [2027, "Sport", "infiniti-qx80-2027-labelled-4wd"], [2027, null, "infiniti-qx80-2027-labelled-4wd"],
    ] as const) {
      const d = decideDrivetrain({ ...qx80, year, trim });
      expect(d.value).toBe("4WD");
      expect(d.sourceValue).toBe("AWD");
      expect(d.ruleId).toBe(ruleId);
    }
    expect(decideDrivetrain({ ...qx80, year: 2027, trim: "Sport" }).evidence?.url).toBe("label-copy:JN8AZ3BE9V9730002");
    expect(decideDrivetrain({ ...qx80, year: 2026, trim: "Autograph" }).evidence?.quote).toBe("2026 QX80 AUTOGRAPH 4WD");
    expect(decideDrivetrain({ ...qx80, year: 2026, trim: "Luxe", source: "All-Wheel Drive" }).value).toBe("4WD");
  });

  it("rests on the label copies it cites: every QX80 copy prints 4WD and its decode says AWD", () => {
    const decodes = JSON.parse(gunzipSync(readFileSync(join(__dirname, "../__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, { year: number; drivetrain: string }>;
    const qx80s = INFINITI_QX_REFERENCES.filter((r) => r.model === "QX80");
    expect(qx80s.length).toBe(3);
    for (const r of qx80s) {
      expect(r.titleTrim.endsWith(" 4WD")).toBe(true);
      expect(decodes[r.vin].drivetrain).toBe("AWD");
      expect(decideDrivetrain({ ...qx80, year: decodes[r.vin].year, trim: r.titleTrim.split(" ")[0] }).value).toBe("4WD");
    }
    for (const year of [2026, 2027]) {
      const cited = decideDrivetrain({ ...qx80, year, trim: null }).evidence!.url.replace("label-copy:", "");
      expect(qx80s.find((r) => r.vin === cited)?.titleYear.startsWith(String(year))).toBe(true);
    }
  });

  it("leaves two-wheel drive, other years and other INFINITI models alone", () => {
    expect(decideDrivetrain({ ...qx80, year: 2027, trim: "Luxe", source: "RWD" }).value).toBe("RWD");
    expect(decideDrivetrain({ ...qx80, year: 2027, trim: "Luxe", source: "2WD" }).value).toBe("2WD");
    expect(decideDrivetrain({ ...qx80, year: 2025, trim: "Luxe" }).value).toBe("AWD");
    expect(decideDrivetrain({ ...qx80, year: 2028, trim: "Luxe" }).value).toBe("AWD");
    expect(decideDrivetrain({ ...qx80, year: 2027, model: "QX60", trim: "Luxe" }).value).toBe("AWD");
    expect(decideDrivetrain({ ...qx80, year: 2027, make: "NISSAN", model: "Armada", trim: "SL" }).value).toBe("AWD");
  });
});

describe("decoder rating metadata is not equipment", () => {
  it("recognises the NeoVIN crash-rating rows", () => {
    for (const s of ["Standard-NHTSA", "Overall-5", "Side Impact-5", "Rollover Rating-4", "Frontal Crash Rating-4", "NHTSA", "Standard IIHS",
      "Standard-IIHS", "Side Impact-Good", "Moderate Overlap Front Test-Good", "Small Overlap Front - Driver-Good", "Small Overlap Front - Passenger-Good",
      "Test Revision-Updated", "Headlights-Good", "Latch-Good", "Seat Belt Reminder-Good"]) {
      expect(isRatingMetadata(s)).toBe(true);
    }
  });

  it("keeps real equipment that mentions the same words", () => {
    for (const s of ["Side Impact Beams", "Rollover Sensor", "Overall Length", "Remote Engine Starter", "Side Impact Airbags-Front", "LED Headlights-Low Beam", "Headlights", "Front Seat belts Pre-Tensioners", "Latch Preparation"]) {
      expect(isRatingMetadata(s)).toBe(false);
    }
  });

  it("splits them out of the standard list without dropping anything else", () => {
    const r = splitRatingMetadata({ STANDARD: ["Heated Seats", "Standard-NHTSA", "Overall-5", "Side Impact-5", "AWD"], SAFETY: ["Overall-5"] });
    expect(r.equipment).toEqual({ STANDARD: ["Heated Seats", "AWD"] });
    expect(r.ratingMetadata).toEqual(["Standard-NHTSA", "Overall-5", "Side Impact-5", "Overall-5"]);
  });
});
