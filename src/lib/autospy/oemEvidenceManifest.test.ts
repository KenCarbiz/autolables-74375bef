import { describe, expect, it } from "vitest";
// @ts-expect-error plain ES module script without types
import { buildManifest, vinCheckDigitValid } from "../../../scripts/autospy-oem-evidence-manifest.mjs";

// Shape-only fixtures: synthetic VINs with valid check digits and in-memory
// bytes. They exercise the rules; they are never certification evidence.
const VINS = ["5N1AL1F9XVC000001", "5N1AL1F91VC000002", "5N1AL1F93VC000003", "5N1AL1F95VC000004"];
const files: Record<string, Buffer> = Object.fromEntries(VINS.flatMap((v) => [[`s/${v}.pdf`, Buffer.from("sticker " + v)], [`d/${v}.json`, Buffer.from("decoder " + v)]]));
const read = (p: string) => files[p] ?? null;
const sample = (vin: string, packages: string[], over: Record<string, unknown> = {}) => ({
  vin, model: "QX60", stickerFile: `s/${vin}.pdf`, stickerSource: "oem_original", decoderFile: `d/${vin}.json`,
  stickerTrim: "AUTOGRAPH", decoderTrim: "AUTOGRAPH", stickerPackages: packages, decoderPackages: packages,
  stickerMsrpCents: 6670500, decoderMsrpCents: 6670500, stickerDestinationCents: 139500, decoderDestinationCents: 139500, ...over,
});
const intake = (samples: unknown[]) => ({ oem: "INFINITI", decoderRevision: "neovin-2026-12", contractRef: "mc-contract", reviewer: "Reviewer", samples });

describe("OEM evidence manifest", () => {
  it("validates VIN check digits", () => {
    expect(vinCheckDigitValid("5N1AL1F95VC350605")).toBe(true);
    expect(vinCheckDigitValid("5N1AL1F94VC350605")).toBe(false);
    expect(vinCheckDigitValid("5N1AL1F95VC35060")).toBe(false);
  });
  it("binds hashed originals and derives expected mismatches from real equipment differences", () => {
    const r = buildManifest(intake([sample(VINS[0], ["PREMIUM"]), sample(VINS[1], ["PREMIUM"]), sample(VINS[2], ["PREMIUM", "TOW"])]), read);
    expect(r.manifest.expectedMatchVins).toBe(3);
    expect(r.manifest.expectedMismatches.length).toBe(2);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.manifest.samples[0].stickerSha256).toMatch(/^[0-9a-f]{64}$/);
    const again = buildManifest(intake([sample(VINS[0], ["PREMIUM"]), sample(VINS[1], ["PREMIUM"]), sample(VINS[2], ["TOW", "premium"])]), read);
    expect(again.sha256).toBe(r.sha256);
  });
  it("refuses generated stickers, missing files, bad or duplicate VINs and too few samples", () => {
    expect(() => buildManifest(intake([sample(VINS[0], ["A"], { stickerSource: "autolabels" }), sample(VINS[1], ["A"]), sample(VINS[2], ["B"])]), read)).toThrow(/stickerSource must be/);
    expect(() => buildManifest(intake([sample(VINS[0], ["A"], { stickerFile: "s/none.pdf" }), sample(VINS[1], ["A"]), sample(VINS[2], ["B"])]), read)).toThrow(/sticker file missing/);
    expect(() => buildManifest(intake([sample("5N1AL1F90VC000001", ["A"]), sample(VINS[1], ["A"]), sample(VINS[2], ["B"])]), read)).toThrow(/check digit/);
    expect(() => buildManifest(intake([sample(VINS[0], ["A"]), sample(VINS[0], ["A"]), sample(VINS[2], ["B"])]), read)).toThrow(/duplicate VIN/);
    expect(() => buildManifest(intake([sample(VINS[0], ["A"]), sample(VINS[1], ["A"])]), read)).toThrow(/three expected-match/);
    expect(() => buildManifest(intake([sample(VINS[0], ["A"]), sample(VINS[1], ["A"]), sample(VINS[2], ["A"])]), read)).toThrow(/at least one expected mismatch/);
  });
  it("records an INFINITI informational copy as such, never as an original", () => {
    const r = buildManifest(intake([sample(VINS[0], ["A"], { stickerSource: "oem_informational_copy" }), sample(VINS[1], ["A"]), sample(VINS[2], ["B"])]), read);
    expect(r.manifest.samples.map((x: { stickerSource: string }) => x.stickerSource)).toEqual(["oem_informational_copy", "oem_original", "oem_original"]);
  });
  it("certifies a narrower scope: package differences are reported, not gating, and mismatches must show in scope", () => {
    const scope = ["trim", "msrp", "destination"];
    const rows = [sample(VINS[0], ["A"], { decoderPackages: ["Z"] }), sample(VINS[1], ["A"]), sample(VINS[2], ["A"]),
      sample(VINS[3], ["B"], { stickerMsrpCents: 6000000, decoderMsrpCents: 6000000 })];
    const r = buildManifest({ ...intake(rows), scope }, read);
    expect(r.manifest.certifiedFields).toEqual(["destination", "msrp", "trim"]);
    expect(r.manifest.samples[0]).toMatchObject({ differences: ["packages"], outcome: "match" });
    expect(r.manifest.expectedMismatches.every((m: { stickerVin: string; decoderVin: string }) => [m.stickerVin, m.decoderVin].includes(VINS[3]))).toBe(true);
    expect(() => buildManifest({ ...intake([sample(VINS[0], ["A"]), sample(VINS[1], ["A"]), sample(VINS[2], ["B"])]), scope }, read)).toThrow(/at least one expected mismatch/);
    expect(() => buildManifest({ ...intake(rows), scope: ["packages"] }, read)).toThrow(/scope must/);
  });
  it("refuses a decoder that disagrees with its own sticker on trim, packages, MSRP or destination", () => {
    for (const [over, field] of [[{ decoderTrim: "SPORT" }, "trim"], [{ decoderPackages: ["A", "B"] }, "packages"],
      [{ decoderMsrpCents: 6670400 }, "msrp"], [{ decoderDestinationCents: 129500 }, "destination"]] as const) {
      expect(() => buildManifest(intake([sample(VINS[0], ["A"], over), sample(VINS[1], ["A"]), sample(VINS[2], ["A"]), sample(VINS[3], ["B"])]), read)).toThrow(new RegExp(field));
    }
  });
});
