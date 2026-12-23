import { describe, it, expect } from "vitest";
import { expectedCheckDigit, normalizeScannedVin, vinCheckDigit } from "./vinScan";

describe("vinCheckDigit", () => {
  it("passes a North American VIN whose 9th character matches", () => {
    expect(vinCheckDigit("1HGCM82633A004352")).toBe("passed");
    expect(vinCheckDigit("5N1DL1FS7TC000017")).toBe("passed");
    expect(expectedCheckDigit("1HGCM82633A004352")).toBe("3");
  });

  it("fails a North American VIN with one character changed", () => {
    expect(vinCheckDigit("1HGCM82643A004352")).toBe("failed");
    expect(vinCheckDigit("5N1DL1FS5TC000017")).toBe("failed");
  });

  it("does not apply the rule outside North America", () => {
    expect(vinCheckDigit("JN1BJ1CW0LW000029")).toBe("not_applicable");
    expect(vinCheckDigit("WBA00000000000000")).toBe("not_applicable");
  });

  it("fails anything that is not 17 VIN characters", () => {
    expect(vinCheckDigit("1HGCM82633AO04352")).toBe("failed");
    expect(vinCheckDigit("1HGCM82633A00435")).toBe("failed");
    expect(expectedCheckDigit("1HGCM82633AO04352")).toBeNull();
  });

  it("computes X for a remainder of 10", () => {
    const base = "1M8GDM9A_KP042788";
    const expect10 = expectedCheckDigit(base.replace("_", "X"));
    expect(expect10).toBe("X");
  });
});

const VIN = "1HGCM82633A004352";
const JAPAN = "JN1BJ1CW0LW000029";

describe("normalizeScannedVin", () => {
  it("passes a clean 17-character read straight through, with its check digit", () => {
    const out = normalizeScannedVin(VIN, "barcode");
    expect(out).toMatchObject({ ok: true, vin: VIN, trimmed: false, corrected: false, checkDigit: "passed" });
  });

  it("uppercases and drops the punctuation a reader adds", () => {
    expect(normalizeScannedVin(` *${VIN.toLowerCase()}* `, "barcode")).toMatchObject({ ok: true, vin: VIN });
    expect(normalizeScannedVin("1HG-CM826 33A0 04352", "typed")).toMatchObject({ ok: true, vin: VIN });
  });

  it("finds the VIN inside a door-jamb payload that carries a leading delimiter", () => {
    expect(normalizeScannedVin(`I${VIN}`, "barcode")).toMatchObject({
      ok: true, vin: VIN, trimmed: true, dropped: { before: "I", after: "" },
    });
  });

  it("finds the VIN inside a payload that carries a trailing check character", () => {
    expect(normalizeScannedVin(`${VIN}7`, "barcode")).toMatchObject({ ok: true, vin: VIN, trimmed: true, dropped: { before: "", after: "7" } });
  });

  it("uses the one window whose check digit passes, not the first that is spelled like a VIN (COR-05)", () => {
    // Offset 0 (X1HGCM82633A00435) is VIN-shaped but cannot be checked; offset 1 passes.
    expect(normalizeScannedVin(`X${VIN}`, "typed")).toMatchObject({ ok: true, vin: VIN, trimmed: true, dropped: { before: "X", after: "" } });
    // A doubled first digit no longer reports a bad check digit for the VIN inside it.
    expect(normalizeScannedVin(`1${VIN}`, "typed")).toMatchObject({ ok: true, vin: VIN, checkDigit: "passed" });
    expect(normalizeScannedVin(`${VIN}1`, "typed")).toMatchObject({ ok: true, vin: VIN });
  });

  it("asks when more than one window passes, and lists them", () => {
    const out = normalizeScannedVin(`${VIN}5N1DL1FS7TC000017`.slice(0, 40), "typed");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("ambiguous");
    expect(out.proposals.map((p) => p.vin)).toEqual(expect.arrayContaining([VIN, "5N1DL1FS7TC000017"]));
    expect(out.proposals.every((p) => p.checkDigit === "passed")).toBe(true);
    expect(out.message).toContain(VIN);
  });

  it("asks rather than guesses when nothing longer than a VIN can be checked", () => {
    const typed = normalizeScannedVin(`${JAPAN}7`, "typed");
    expect(typed).toMatchObject({ ok: false, reason: "ambiguous" });
    if (typed.ok) return;
    expect(typed.proposals.map((p) => p.vin)).toEqual([JAPAN, "N1BJ1CW0LW0000297"]);
    expect(typed.proposals.every((p) => p.checkDigit === "not_applicable")).toBe(true);
    // Same for a barcode with two VIN-shaped windows.
    expect(normalizeScannedVin(`${JAPAN}7`, "barcode")).toMatchObject({ ok: false, reason: "ambiguous" });
  });

  it("takes a non-North-American VIN from a barcode only when it is the payload's one valid window", () => {
    expect(normalizeScannedVin(`I${JAPAN}`, "barcode")).toMatchObject({ ok: true, vin: JAPAN, checkDigit: "not_applicable" });
    // Typed, the same entry is put to the person as the one VIN it could be, marked unverified.
    const typed = normalizeScannedVin(`I${JAPAN}`, "typed");
    expect(typed).toMatchObject({ ok: false, reason: "unverified" });
    if (typed.ok) return;
    expect(typed.proposals.map((p) => [p.vin, p.checkDigit])).toEqual([[JAPAN, "not_applicable"]]);
    expect(typed.message).not.toMatch(/More than one/);
  });

  it("refuses a longer entry none of whose windows passes the check digit", () => {
    const out = normalizeScannedVin("11HGCM82643A004352", "typed");
    expect(out).toMatchObject({ ok: false, reason: "check_digit", proposals: [] });
  });

  it("proposes I, O and Q as 1, 0 and 0 for typed text, and never applies it on its own", () => {
    const out = normalizeScannedVin("IHGCM82633AOO4352", "typed");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("needs_confirmation");
    expect(out.message).toContain(VIN);
    expect(out.proposals).toEqual([{
      vin: VIN,
      checkDigit: "passed",
      corrections: [{ position: 1, read: "I", as: "1" }, { position: 12, read: "O", as: "0" }, { position: 13, read: "O", as: "0" }],
      dropped: { before: "", after: "" },
    }]);
    // Once the person picks the proposal, it is exactly what is read back.
    expect(normalizeScannedVin(out.proposals[0].vin, "typed")).toMatchObject({ ok: true, vin: VIN, corrected: false });
  });

  it("never second-guesses a barcode: an I, O or Q in it is a bad read, not a typo", () => {
    const out = normalizeScannedVin("1HGCM82633AOO4352", "barcode");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("characters");
    expect(out.message).toMatch(/I, O or Q/);
    expect(out.proposals).toEqual([]);
  });

  it("prefers an exact window over a folded one", () => {
    // Offset 0 would only be a VIN after I to 1; offset 1 is the real VIN.
    expect(normalizeScannedVin(`I${VIN}`, "typed")).toMatchObject({ ok: true, vin: VIN, corrected: false });
  });

  it("reports a failed check digit on exactly 17 characters for the caller to refuse", () => {
    expect(normalizeScannedVin("1HGCM82643A004352", "typed")).toMatchObject({ ok: true, checkDigit: "failed" });
  });

  it("says how much it actually read when the scan is short", () => {
    const out = normalizeScannedVin("1HGCM826", "barcode");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("too_short");
    expect(out.message).toContain("8 of the 17");
  });

  it("says nothing was read rather than failing silently", () => {
    const out = normalizeScannedVin("   ", "barcode");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("empty");
    expect(out.message).toMatch(/door jamb/);
  });

  it("rejects a payload that swallowed more than one barcode", () => {
    const out = normalizeScannedVin(`${VIN}${VIN}${VIN}`, "barcode");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("too_long");
  });
});
