import { describe, expect, it } from "vitest";
import { matchBuild, type BuildIdentity } from "./match";

// Ten INFINITI-issued informational window stickers ("Unofficial Copy", not the
// Monroney label) supplied by the owner on 2026-12-13, transcribed by eye, set
// against the NeoVIN decode of the same VIN pulled the same day. Only the
// compared fields are kept; the PDFs and raw decoder responses stay in private
// evidence storage. This pins what the decoder gets right and wrong so a
// certification can only cover the fields that hold on every sample.
interface Side {
  year: string; model: string; trim: string; drivetrain: string; modelCode: string; extColor: string;
  baseMsrp: number; destination: number; optionsTotal: number; totalMsrp: number; mpg: string; engine: string;
  /** Priced option codes and their prices, from the sticker OPT line and price column. */
  options: Record<string, number>;
}
type Sample = { vin: string; sticker: Side; decoder: Side };

const s = (year: string, model: string, trim: string, drivetrain: string, modelCode: string, extColor: string,
  baseMsrp: number, destination: number, options: Record<string, number>, mpg: string, engine: string): Side => {
  const optionsTotal = Object.values(options).reduce((a, b) => a + b, 0);
  return { year, model, trim, drivetrain, modelCode, extColor, baseMsrp, destination, optionsTotal, totalMsrp: baseMsrp + destination + optionsTotal, mpg, engine, options };
};
const QX60 = "21/27/24", QX65 = "20/26/22", QX80 = "16/19/17", I4 = "2.0L I4", V6 = "3.5L V6";

export const SAMPLES: Sample[] = [
  { vin: "5N1AC0EX8VC610764",
    sticker: s("2027", "QX65", "LUXE", "AWD", "85017", "KH3", 53990, 1575, { M92: 365, B10: 220 }, QX65, I4),
    decoder: s("2027", "QX65", "LUXE", "AWD", "85017", "KH3", 53990, 1575, { M92: 365, B10: 220 }, QX65, I4) },
  { vin: "5N1AC0FX8VC613601",
    sticker: s("2027", "QX65", "SPORT", "AWD", "85117", "KBY", 55690, 1575, { P01: 1800, B92: 490, M92: 365, B10: 220, E10: 695 }, QX65, I4),
    decoder: s("2027", "QX65", "SPORT", "AWD", "85117", "KBY", 55690, 1575, { P01: 1800, B92: 490, M92: 365, B10: 220, E10: 695 }, QX65, I4) },
  { vin: "5N1AC0JY4VC613899",
    sticker: s("2027", "QX65", "AUTOGRAPH", "AWD", "85217", "YCF", 62590, 1575, { F01: 3700, B92: 490, M92: 365, B10: 220, E08: 1695 }, QX65, I4),
    decoder: s("2027", "QX65", "AUTOGRAPH", "AWD", "85217", "DAT", 62590, 1575, { F01: 3700, B92: 490, M92: 365, B10: 220, E08: 1695 }, QX65, I4) },
  { vin: "5N1AL1F86VC331178",
    sticker: s("2027", "QX60", "LUXE", "AWD", "84217", "KCG", 59390, 1545, { M92: 455, B10: 250, E10: 695 }, QX60, I4),
    decoder: s("2027", "QX60", "LUXE", "AWD", "84216", "KCG", 59390, 1545, { M92: 455, B10: 250, E10: 695 }, QX60, I4) },
  { vin: "5N1AL1F99VC350574",
    sticker: s("2027", "QX60", "SPORT", "AWD", "84417", "KAD", 62390, 1575, { N94: 630, B94: 505, M93: 455, B10: 250 }, QX60, I4),
    // The decoder lists N96 ($470) for the N94 kick plates; its own options total is still 1,840.
    decoder: { ...s("2027", "QX60", "SPORT", "AWD", "84416", "KAD", 62390, 1575, { N96: 470, B94: 505, M93: 455, B10: 250 }, QX60, I4), optionsTotal: 1840, totalMsrp: 65805 } },
  { vin: "5N1AL1HZ6VC346379",
    sticker: s("2027", "QX60", "AUTOGRAPH", "AWD", "84617", "XKJ", 66890, 1575, { F01: 3150, B94: 505, N96: 470, M93: 455, B10: 250, E07: 1900 }, QX60, I4),
    decoder: s("2027", "QX60", "AUTOGRAPH", "AWD", "84816", "XKJ", 66890, 1575, { F02: 3150, B94: 505, N96: 470, M93: 455, B10: 250, E07: 1900 }, QX60, I4) },
  { vin: "5N1AL1HZ8VC350739",
    sticker: s("2027", "QX60", "AUTOGRAPH", "AWD", "84617", "XKJ", 66890, 1575, { B94: 505, N96: 470, M93: 455, B10: 250, E07: 1900 }, QX60, I4),
    decoder: s("2027", "QX60", "AUTOGRAPH", "AWD", "84816", "XKJ", 66890, 1575, { B94: 505, N96: 470, M93: 455, B10: 250, E07: 1900 }, QX60, I4) },
  { vin: "JN8AZ3BE9V9730002",
    sticker: s("2027", "QX80", "LUXE", "4WD", "83217", "QBE", 94590, 2245, { P01: 3300, N10: 580, H92: 95, E09: 900 }, QX80, V6),
    decoder: s("2027", "QX80", "LUXE", "AWD", "83217", "QBE", 94590, 2245, { "PAS-I": 3300, N10: 580, H92: 95, E09: 900 }, QX80, V6) },
  { vin: "JN8AZ3CC5T9624253",
    sticker: s("2026", "QX80", "AUTOGRAPH", "4WD", "83616", "XKJ", 111500, 2190, { M93: 845, B92: 425, E07: 1900 }, QX80, V6),
    decoder: s("2026", "QX80", "AUTOGRAPH", "AWD", "83616", "QBE", 111500, 2190, { M93: 845, B92: 425, E07: 1900 }, QX80, V6) },
  { vin: "JN8AZ3DB4V9470496",
    sticker: s("2027.5", "QX80", "SPORT", "4WD", "86417", "XLF", 102590, 2275, { B97: 1085, M93: 870, B92: 430, E08: 1695 }, QX80, V6),
    // Line prices sum to 4,040; the decoder's options total is 4,080, which matches the sticker.
    decoder: { ...s("2027", "QX80", "SPORT", "AWD", "83417", "KCN", 102590, 2275, { B95: 1080, M93: 840, B92: 425, E08: 1695 }, QX80, V6), optionsTotal: 4080, totalMsrp: 108945 } },
];

const FIELDS = ["year", "model", "trim", "drivetrain", "modelCode", "extColor", "baseMsrp", "destination", "optionsTotal", "totalMsrp", "mpg", "engine", "options"] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a, Object.keys((a ?? {}) as object).sort()) === JSON.stringify(b, Object.keys((b ?? {}) as object).sort());
const differences = (x: Sample) => FIELDS.filter((f) => !same(x.sticker[f], x.decoder[f]));
const build = (x: Side): BuildIdentity => ({ year: Number.parseInt(x.year, 10), make: "INFINITI", model: x.model, trim: x.trim, drivetrain: x.drivetrain, powertrain: x.engine, body: "SUV", options: Object.keys(x.options) });

describe("INFINITI NeoVIN decode against ten INFINITI informational stickers", () => {
  it("transcriptions add up to each sticker's printed total", () => {
    const printed: Record<string, number> = {
      "5N1AC0EX8VC610764": 56150, "5N1AC0FX8VC613601": 60835, "5N1AC0JY4VC613899": 70635, "5N1AL1F86VC331178": 62335,
      "5N1AL1F99VC350574": 65805, "5N1AL1HZ6VC346379": 75195, "5N1AL1HZ8VC350739": 72045, "JN8AZ3BE9V9730002": 101710,
      "JN8AZ3CC5T9624253": 116860, "JN8AZ3DB4V9470496": 108945,
    };
    expect(SAMPLES).toHaveLength(10);
    for (const x of SAMPLES) expect(x.sticker.totalMsrp, x.vin).toBe(printed[x.vin]);
  });

  it("pins every field the decoder gets wrong", () => {
    expect(Object.fromEntries(SAMPLES.map((x) => [x.vin, differences(x)]))).toEqual({
      "5N1AC0EX8VC610764": [],
      "5N1AC0FX8VC613601": [],
      "5N1AC0JY4VC613899": ["extColor"],
      "5N1AL1F86VC331178": ["modelCode"],
      "5N1AL1F99VC350574": ["modelCode", "options"],
      "5N1AL1HZ6VC346379": ["modelCode", "options"],
      "5N1AL1HZ8VC350739": ["modelCode"],
      "JN8AZ3BE9V9730002": ["drivetrain", "options"],
      "JN8AZ3CC5T9624253": ["drivetrain", "extColor"],
      "JN8AZ3DB4V9470496": ["year", "drivetrain", "modelCode", "extColor", "options"],
    });
  });

  it("holds on every sample only for trim, prices, fuel economy and engine", () => {
    const reliable = FIELDS.filter((f) => SAMPLES.every((x) => same(x.sticker[f], x.decoder[f])));
    expect(reliable).toEqual(["model", "trim", "baseMsrp", "destination", "optionsTotal", "totalMsrp", "mpg", "engine"]);
  });

  it("keeps the two QX60 Autograph builds apart (Technology Package, $3,150)", () => {
    const [hartford, whitePlains] = ["5N1AL1HZ6VC346379", "5N1AL1HZ8VC350739"].map((v) => SAMPLES.find((x) => x.vin === v)!);
    expect(matchBuild(build(hartford.sticker), build(whitePlains.sticker))).toEqual({ comparable: true, tier: "same_required_specs", reasons: ["options_differ"] });
    expect(matchBuild(build(hartford.decoder), build(whitePlains.decoder))).toEqual({ comparable: true, tier: "same_required_specs", reasons: ["options_differ"] });
    expect(hartford.decoder.totalMsrp - whitePlains.decoder.totalMsrp).toBe(3150);
  });

  it("decoder option codes are not sticker truth: a decoded car never exact-matches its own sticker on a miscoded option", () => {
    const hartford = SAMPLES.find((x) => x.vin === "5N1AL1HZ6VC346379")!;
    expect(matchBuild(build(hartford.sticker), build(hartford.decoder))).toMatchObject({ tier: "same_required_specs", reasons: ["options_differ"] });
  });

  it("QX80 drivetrain: sticker 4WD against decoder AWD refuses the comparison", () => {
    const qx80 = SAMPLES.find((x) => x.vin === "JN8AZ3BE9V9730002")!;
    expect(matchBuild(build(qx80.sticker), build(qx80.decoder))).toEqual({ comparable: false, reason: "drivetrain_differs" });
  });
});
