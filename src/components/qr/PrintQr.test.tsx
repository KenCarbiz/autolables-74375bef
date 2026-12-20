import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrintQr } from "./PrintQr";
import { decodeQrSvg } from "@/test/decodeQrSvg";

describe("PrintQr", () => {
  it("renders a code that decodes to the exact URL with a clear four-module quiet zone", () => {
    for (const url of ["https://autolabels.io/v/2026-qx80-a1b2c3", "https://autolabels.io/sign/6f1c2a4e-8b0d-4c1e-9f3a-2d5b7e9c0a11"]) {
      const svg = renderToStaticMarkup(<PrintQr value={url} size={96} fgColor="#06194A" />);
      const { text, quietZoneClear } = decodeQrSvg(svg);
      expect(text).toBe(url);
      expect(quietZoneClear).toBe(true);
      expect(svg).toContain('fill="#FFFFFF"');
    }
  });

  it("shows an honest empty state instead of a placeholder code", () => {
    for (const v of [undefined, "", "https://", "javascript:alert(1)"]) {
      const html = renderToStaticMarkup(<PrintQr value={v} size={84} />);
      expect(html).not.toContain("<svg");
      expect(html).toContain("QR code unavailable");
    }
  });

  it("forces light inks to black and sizes print in inches", () => {
    const svg = renderToStaticMarkup(<PrintQr value="https://autolabels.io/v/a" fgColor="#cbd5e1" printInches={1.25} />);
    expect(svg).toContain('fill="#000000"');
    expect(svg).toContain("width:1.25in");
    expect(svg).toContain('data-qr-status="ok"');
  });
});

describe("every QR goes through PrintQr", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|jsx?)$/.test(name) && !/\.test\./.test(name)) files.push(p);
    }
  };
  walk("src");

  it("finds the source tree", () => {
    expect(files.length).toBeGreaterThan(500);
    expect(files.some((f) => f.endsWith(join("components", "qr", "PrintQr.tsx")))).toBe(true);
  });

  it("no other file imports qrcode.react", () => {
    const offenders = files.filter((f) => !f.endsWith(join("components", "qr", "PrintQr.tsx")))
      .filter((f) => /from\s+["']qrcode\.react["']/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("no sticker or addendum falls back to a placeholder QR link", () => {
    const offenders = files.filter((f) => /saturday|stickerStudio/.test(f))
      .filter((f) => /qrUrl[^\n]*\|\|\s*["']https:\/\/autolabels\.io["']|:\s*["']https:\/\/autolabels\.io["'];/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
