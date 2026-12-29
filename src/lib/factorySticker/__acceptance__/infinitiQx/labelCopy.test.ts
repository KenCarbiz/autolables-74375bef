import { describe, expect, it } from "vitest";
import { normalizeForSticker } from "../../../../../supabase/functions/factory-sticker-orchestrate/normalize.ts";
import { OEM_LABEL_COPY_NOTE, oemLabelCopyOf } from "../../../../../supabase/functions/factory-sticker-orchestrate/oemLabelCopy.ts";
import { labelCopyOf, referenceListing } from "./fixture";
import { INFINITI_QX_REFERENCES } from "./references";

const byVin = (vin: string) => INFINITI_QX_REFERENCES.find((r) => r.vin === vin)!;
const HARTFORD_AUTOGRAPH = byVin("5N1AL1HZ6VC346379");
const WHITE_PLAINS_AUTOGRAPH = byVin("5N1AL1HZ8VC350739");
const normalize = (listing: Record<string, unknown>) => normalizeForSticker(listing, {}, "https://autolabels.io/v/x", "t");

describe("oemLabelCopyOf", () => {
  const copy = labelCopyOf(HARTFORD_AUTOGRAPH);

  it("reads a reviewed copy of the same VIN", () => {
    expect(oemLabelCopyOf(copy, HARTFORD_AUTOGRAPH.vin)).toMatchObject({ titleYear: "2027", total: 75195, modelLine: "84617-346379 XKJ-P" });
  });

  it("never applies a copy to another VIN, even one of the same year, model, trim and drive", () => {
    expect(oemLabelCopyOf(copy, WHITE_PLAINS_AUTOGRAPH.vin)).toBeNull();
  });

  it("ignores a copy with no source hash, no review time, or lines that do not add up to its total", () => {
    expect(oemLabelCopyOf({ ...copy, source_sha256: "" }, HARTFORD_AUTOGRAPH.vin)).toBeNull();
    expect(oemLabelCopyOf({ ...copy, reviewed_at: null }, HARTFORD_AUTOGRAPH.vin)).toBeNull();
    expect(oemLabelCopyOf({ ...copy, total: 75196 }, HARTFORD_AUTOGRAPH.vin)).toBeNull();
  });
});

describe("normalizeForSticker with a label copy", () => {
  it("prints the copy's own lines in its order, with contents, and says where they came from", () => {
    const n = normalize(referenceListing(HARTFORD_AUTOGRAPH, true));
    expect(n.data.packages).toEqual([]);
    expect(n.data.options.map((o) => o.name)).toEqual(HARTFORD_AUTOGRAPH.options.map((o) => o.name));
    expect(n.data.options[0].contents).toEqual(HARTFORD_AUTOGRAPH.options[0].contents);
    expect(n.data.disclaimers).toContain(OEM_LABEL_COPY_NOTE);
    expect(n.data.labelCopy?.sourceSha256).toBe(HARTFORD_AUTOGRAPH.sourceSha256);
  });

  it("keeps the decode's lines for the other Autograph: one VIN's Technology Package never moves to another", () => {
    const listing = referenceListing(WHITE_PLAINS_AUTOGRAPH);
    (listing.mc_attributes as Record<string, unknown>).oem_label_copy = labelCopyOf(HARTFORD_AUTOGRAPH);
    const n = normalize(listing);
    expect(n.data.labelCopy).toBeUndefined();
    expect(n.data.options.some((o) => /tech/i.test(o.name))).toBe(false);
    expect(n.data.packages.some((p) => /tech/i.test(p.name))).toBe(false);
  });

  it("holds the sticker when the copy's totals disagree with the decode's", () => {
    const listing = referenceListing(HARTFORD_AUTOGRAPH, true);
    const mc = listing.mc_attributes as Record<string, unknown>;
    mc.oem_label_copy = { ...labelCopyOf(HARTFORD_AUTOGRAPH), base_msrp: 66790, total: 75095 };
    const n = normalize(listing);
    expect(n.missing).toContain("oem_label_copy_price_conflict");
    expect(n.data.options.some((o) => o.name === "TECHNOLOGY PACKAGE")).toBe(false);
  });

  it("changes nothing for a vehicle without a copy", () => {
    const n = normalize(referenceListing(HARTFORD_AUTOGRAPH));
    expect(n.data.labelCopy).toBeUndefined();
    expect(n.data.disclaimers).not.toContain(OEM_LABEL_COPY_NOTE);
  });
});
