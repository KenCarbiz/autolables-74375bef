import { describe, expect, it, vi } from "vitest";
import {
  confirmableVin, fakeVinOcrEngine, lazyVinOcr, readVin, readingFromTesseract, vinOcrCandidates, type OcrReading, type VinOcrEngine,
} from "./vinOcr";
import { FIXTURE_OCR_TEXT, READY_VIN } from "./fixtures/backend";

const VIN = "1HGCM82633A004352";
const text = (t: string, confidence = 85): OcrReading => ({ text: t, confidence });

describe("vinOcrCandidates", () => {
  it("passes a clean read through with its check digit confirmed", () => {
    const [top] = vinOcrCandidates(text(VIN));
    expect(top).toMatchObject({ vin: VIN, checkDigit: "passed", corrections: [] });
  });

  it("folds I, O and Q to 1, 0 and 0 and says where", () => {
    const [top] = vinOcrCandidates(text("IHGCM82633AOO4352"));
    expect(top.vin).toBe(VIN);
    expect(top.corrections).toEqual([
      { position: 1, read: "I", as: "1", kind: "fold" },
      { position: 12, read: "O", as: "0", kind: "fold" },
      { position: 13, read: "O", as: "0", kind: "fold" },
    ]);
    expect(vinOcrCandidates(text("1HGCM82633AQ04352"))[0]).toMatchObject({ vin: VIN, corrections: [{ position: 12, read: "Q", as: "0" }] });
  });

  it("keeps only the VIN alphabet and finds the VIN after a label, across a gap and inside noise", () => {
    expect(vinOcrCandidates(text(`VIN: ${VIN}`))[0]).toMatchObject({ vin: VIN, labelled: true });
    expect(vinOcrCandidates(text("1HGCM8263 3A004352"))[0].vin).toBe(VIN);
    expect(vinOcrCandidates(text(`MFD 05/03 ${VIN}  GVWR 2245KG`))[0].vin).toBe(VIN);
    expect(vinOcrCandidates(text(`*${VIN.toLowerCase()}*`))[0].vin).toBe(VIN);
  });

  it("ranks a passing check digit above a non-North-American reading above a failed one", () => {
    const ranked = vinOcrCandidates({ text: "", confidence: 80, lines: [
      { text: "1HGCM82643A004352", confidence: 95 },
      { text: "JN1BJ1CW0LW000029", confidence: 60 },
      { text: VIN, confidence: 60 },
    ] });
    expect(ranked.map((c) => c.checkDigit).slice(0, 2)).toEqual(["passed", "not_applicable"]);
    expect(ranked[0].vin).toBe(VIN);
    expect(ranked.find((c) => c.vin === "1HGCM82643A004352")?.checkDigit).toBe("failed");
  });

  it("offers a look-alike swap only when the check digit fails, below any reading that needs none", () => {
    const misread = "1HGCM8Z633A004352";
    const ranked = vinOcrCandidates(text(misread));
    const repaired = ranked.find((c) => c.vin === VIN);
    expect(repaired?.corrections).toEqual([{ position: 7, read: "Z", as: "2", kind: "repair" }]);
    expect(ranked.find((c) => c.vin === misread)?.checkDigit).toBe("failed");
    const both = vinOcrCandidates({ text: "", confidence: 80, lines: [{ text: misread, confidence: 80 }, { text: VIN, confidence: 80 }] });
    expect(both[0]).toMatchObject({ vin: VIN, corrections: [] });
    expect(vinOcrCandidates(text(VIN)).some((c) => c.corrections.some((f) => f.kind === "repair"))).toBe(false);
  });

  it("prefers the swap at the character the engine doubted most", () => {
    const misread = "1HGCM8Z633A004352";
    const symbols = misread.split("").map((ch, i) => ({ text: ch, confidence: i === 6 ? 30 : 95 }));
    const ranked = vinOcrCandidates({ text: misread, confidence: 90, lines: [{ text: misread, confidence: 90, words: [{ text: misread, confidence: 90, symbols }] }] });
    expect(ranked[0].vin).toBe(VIN);
  });

  it("returns nothing for text with no 17-character run", () => {
    expect(vinOcrCandidates(text("INFINITI QX60 2026"))).toEqual([]);
    expect(vinOcrCandidates(text(""))).toEqual([]);
  });

  it("reads the fixture screen's canned dashboard text as the ready VIN", () => {
    const [top, second] = vinOcrCandidates(text(FIXTURE_OCR_TEXT));
    expect(top).toMatchObject({ vin: READY_VIN, checkDigit: "passed", labelled: true });
    expect(top.corrections.map((c) => c.read)).toEqual(["I", "O", "O", "O"]);
    expect(second.checkDigit).toBe("not_applicable");
  });
});

describe("confirmableVin", () => {
  it("accepts only what instant-vin would accept", () => {
    expect(confirmableVin("1hgcm82633a004352")).toEqual({ ok: true, vin: VIN, checkDigit: "passed" });
    expect(confirmableVin("JN1BJ1CW0LW000029")).toMatchObject({ ok: true, checkDigit: "not_applicable" });
    expect(confirmableVin("1HGCM82643A004352")).toEqual({ ok: false, reason: "check_digit" });
    expect(confirmableVin("1HGCM82633AO04352")).toEqual({ ok: false, reason: "characters" });
    expect(confirmableVin("1HGCM82633A00435")).toEqual({ ok: false, reason: "length" });
  });
});

describe("readVin and lazyVinOcr", () => {
  it("reads the tight crop first and the whole frame only when the crop held no VIN", async () => {
    const seen: unknown[] = [];
    const engine = fakeVinOcrEngine((image) => { seen.push(image); return text(image === "crop" ? "NO VIN HERE" : VIN); });
    const read = await readVin(engine, ["crop", "frame"]);
    expect(read.candidates[0].vin).toBe(VIN);
    expect(seen).toEqual(["crop", "frame"]);
    const direct = await readVin(fakeVinOcrEngine(VIN), ["crop", "frame"]);
    expect(direct.text).toBe(VIN);
  });

  it("loads the engine once, on the first read, and terminates it on dispose", async () => {
    const terminate = vi.fn(async () => {});
    const engine: VinOcrEngine = { recognize: async () => text(VIN), terminate };
    const load = vi.fn(async () => engine);
    const reader = lazyVinOcr(load);
    expect(load).not.toHaveBeenCalled();
    expect(reader.ready()).toBe(false);
    await reader.read(["a"]);
    await reader.read(["b"]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(reader.ready()).toBe(true);
    await reader.dispose();
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it("tries the load again after it failed", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(fakeVinOcrEngine(VIN));
    const reader = lazyVinOcr(load);
    await expect(reader.read(["a"])).rejects.toThrow("offline");
    expect((await reader.read(["a"])).candidates[0].vin).toBe(VIN);
  });
});

describe("readingFromTesseract", () => {
  it("flattens blocks into lines, words and symbols", () => {
    const reading = readingFromTesseract({
      text: `VIN ${VIN}\n`, confidence: 88,
      blocks: [{ paragraphs: [{ lines: [{ text: `VIN ${VIN}\n`, confidence: 88, words: [
        { text: "VIN", confidence: 90, symbols: [] },
        { text: VIN, confidence: 87, symbols: VIN.split("").map((c) => ({ text: c, confidence: 87 })) },
      ] }] }] }],
    });
    expect(reading.lines?.[0]).toMatchObject({ text: `VIN ${VIN}`, words: [{ text: "VIN" }, { text: VIN }] });
    expect(vinOcrCandidates(reading)[0]).toMatchObject({ vin: VIN, labelled: true, confidence: 0.87 });
  });
});
