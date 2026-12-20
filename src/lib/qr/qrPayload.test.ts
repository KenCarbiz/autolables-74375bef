import { describe, expect, it } from "vitest";
import { checkQr, normalizeQrUrl, qrVersionFor, scannableInk, QR_MAX_PAYLOAD_BYTES } from "./qrPayload";
import { encodeQrMatrix } from "@/lib/factorySticker/render/qrMatrix";

describe("qr payload rules", () => {
  it("agrees with the factory-sticker encoder on ECC M capacity for versions 1-6", () => {
    for (const len of [14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106]) {
      const s = "a".repeat(len);
      expect(qrVersionFor(len, "M")).toBe(encodeQrMatrix(s).version);
    }
  });

  it("encodes only real https links, never scripts, data, credentials or blanks", () => {
    expect(normalizeQrUrl("autolabels.io/v/abc")).toBe("https://autolabels.io/v/abc");
    expect(normalizeQrUrl(" https://x.io/sign/t ")).toBe("https://x.io/sign/t");
    expect(normalizeQrUrl("http://localhost:8080/v/a")).toBe("http://localhost:8080/v/a");
    for (const bad of ["", "   ", null, undefined, "https://", "javascript:alert(1)", "data:text/html,x",
      "http://autolabels.io/v/a", "https://user:pw@x.io/", "ftp://x.io/a"]) {
      expect(normalizeQrUrl(bad as string)).toBeNull();
    }
  });

  it("refuses payloads past the limit and flags prints too small to scan", () => {
    expect(checkQr("https://x.io/" + "a".repeat(QR_MAX_PAYLOAD_BYTES)).reasons).toEqual(["payload_too_long"]);
    expect(checkQr("https://autolabels.io/v/abc123", { printInches: 1 }).ok).toBe(true);
    expect(checkQr("https://autolabels.io/v/abc123", { printInches: 0.75 }).reasons).toContain("print_too_small");
    const long = "https://autolabels.io/v/" + "a".repeat(270);
    expect(checkQr(long, { printInches: 1 }).reasons).toContain("modules_too_small");
  });

  it("keeps dark inks and replaces light ones with black", () => {
    expect(scannableInk("#06194A")).toBe("#06194A");
    expect(scannableInk("#111827")).toBe("#111827");
    expect(scannableInk("#9ca3af")).toBe("#000000");
    expect(scannableInk("#ffffff")).toBe("#000000");
    expect(scannableInk("navy")).toBe("#000000");
  });
});
