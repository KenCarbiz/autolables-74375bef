import { describe, expect, it } from "vitest";
import { dropComboComponents } from "../../../supabase/functions/factory-sticker-orchestrate/normalize.ts";

const o = (name: string, msrp: number | null) => ({ name, msrp });

describe("dropComboComponents", () => {
  it("drops the parts a combined option already prices (2027 QX60 5N1AL1HZ6VC346379)", () => {
    const opts = [
      o("Cargo Package - Dark (PIO)", 455), o("Splash Guards", 250),
      o("Two-Tone + Super Premium Paint", 1900), o("Autograph Tech Package", 3150),
      o("Super Premium Paint", 900), o("Two-Tone Paint", 1000),
    ];
    const kept = dropComboComponents(opts);
    expect(kept.map((x) => x.name)).toEqual(["Cargo Package - Dark (PIO)", "Splash Guards", "Two-Tone + Super Premium Paint", "Autograph Tech Package"]);
    expect(kept.reduce((a, x) => a + (x.msrp ?? 0), 0)).toBe(5755);
  });

  it("keeps everything when the parts do not add up to the combined price", () => {
    const opts = [o("Two-Tone + Super Premium Paint", 1900), o("Super Premium Paint", 900), o("Two-Tone Paint", 1100)];
    expect(dropComboComponents(opts)).toEqual(opts);
  });

  it("keeps everything when a part has no separate option", () => {
    const opts = [o("Two-Tone + Super Premium Paint", 1900), o("Super Premium Paint", 900)];
    expect(dropComboComponents(opts)).toEqual(opts);
  });

  it("leaves a list with no combined option untouched", () => {
    const opts = [o("Splash Guards", 250), o("Two-Tone Paint", 1000)];
    expect(dropComboComponents(opts)).toBe(opts);
  });
});
