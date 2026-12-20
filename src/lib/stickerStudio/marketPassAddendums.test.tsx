import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { StickerBranding, StickerData } from "./templates";
import {
  DEFAULT_MARKETPASS_ADDENDUM_ID, MARKETPASS_ADDENDUM_STYLES, MARKETPASS_QR_PRINT_INCHES,
  STUDIO_MARKETPASS_ADDENDUMS, marketPassTemplateFromConfig,
} from "./marketPassAddendums";
import { premiumTemplateFromConfig } from "./saturdayTemplates";
import { resolveLabelDefault } from "@/lib/labelDefaults";
import { checkQr } from "@/lib/qr/qrPayload";
import { decodeQrSvg, qrSvgs } from "@/test/decodeQrSvg";

const URL = "https://autolabels.io/v/2025-infiniti-qx60-5n1dl1fs4sc000001";
const DATA: StickerData = {
  vehicleTitle: "2025 INFINITI QX60 AUTOGRAPH", vin: "5N1DL1FS4SC000001", stock: "I22001",
  msrp: "67450", price: "64995", priceLabel: "Harte Price",
  installed: [{ name: "Door edge guards", price: "299" }, { name: "Splash guards" }],
  upgrades: [{ name: "Tire and wheel protection", price: "899" }],
  benefits: [{ name: "Lifetime Powertrain Coverage", note: "New vehicles only. See dealer for terms." }],
  qrUrl: URL,
};
const BRAND: StickerBranding = {
  dealerName: "Harte INFINITI", address: "Hartford, CT", phone: "(860) 555-0100", website: "harteinfiniti.com",
  showLogo: true, valueProp: "", disclaimer: "", accentColor: "#2563EB",
};
const html = (id: string, data: StickerData = DATA) => {
  const t = STUDIO_MARKETPASS_ADDENDUMS.find((x) => x.config.id === id)!;
  return renderToStaticMarkup(<t.Render config={t.config} data={data} branding={BRAND} />);
};

describe("MarketPASS addendums", () => {
  it("ships the four approved styles at 4.5 x 11", () => {
    expect(MARKETPASS_ADDENDUM_STYLES.map((s) => s.name)).toEqual(["Factory Clean", "Refined", "Premium Luxury", "Modern Retail"]);
    for (const t of STUDIO_MARKETPASS_ADDENDUMS) {
      expect([t.config.widthIn, t.config.heightIn, t.config.type]).toEqual([4.5, 11, "addendum"]);
    }
  });

  it("Factory Clean is the addendum default for both conditions until a dealer picks one", () => {
    expect(DEFAULT_MARKETPASS_ADDENDUM_ID).toBe("addendum-factory-clean");
    expect(resolveLabelDefault({}, "addendum_new")).toBe("studio:addendum-factory-clean");
    expect(resolveLabelDefault({}, "addendum_used")).toBe("studio:addendum-factory-clean");
    expect(resolveLabelDefault({ addendum_used: "studio:addendum-noir" }, "addendum_used")).toBe("studio:addendum-noir");
    expect(resolveLabelDefault({}, "addendum_used", { addendum: "addendum-modern" })).toBe("studio:addendum-modern");
  });

  for (const s of MARKETPASS_ADDENDUM_STYLES) {
    it(`${s.name}: real data only, optional items marked optional, QR scans at print size`, () => {
      const out = html(s.id);
      expect(out).toContain("2025 INFINITI QX60 AUTOGRAPH");
      expect(out).toContain("VIN 5N1DL1FS4SC000001");
      expect(out).toContain("Harte INFINITI");
      expect(out).toContain("Installed. Included in the price shown");
      expect(out).toContain("Optional. Not included in the price shown");
      expect(out).toContain("$899 if chosen");
      expect(out).toContain("$64,995");
      expect(out).toContain("Powered by MarketPASS");
      expect(out).not.toMatch(/DEMO|Example Vehicle|YOUR DEALERSHIP|QR SLOT|NOT FOR SALE/i);
      expect(out).toContain(`background-color:${s.band}`);
      const codes = qrSvgs(out);
      expect(codes).toHaveLength(1);
      const { text, quietZoneClear } = decodeQrSvg(codes[0]);
      expect(text).toBe(URL);
      expect(quietZoneClear).toBe(true);
      expect(out).toContain(`width:${MARKETPASS_QR_PRINT_INCHES}in`);
      expect(out).toMatch(/<svg[^>]*flex-shrink:0/);
    });
  }

  it("the printed QR is at least one inch and passes the module-size check", () => {
    expect(MARKETPASS_QR_PRINT_INCHES).toBeGreaterThanOrEqual(1);
    expect(checkQr(URL, { level: "M", printInches: MARKETPASS_QR_PRINT_INCHES }).ok).toBe(true);
  });

  it("never sums optional products into a total", () => {
    const out = html("addendum-factory-clean");
    expect(out).not.toMatch(/\$1,198|\$65,894|\$66,193/);
  });

  it("no URL means no QR, and an empty vehicle says so instead of inventing items", () => {
    const out = html("addendum-refined", { ...DATA, qrUrl: "", installed: [], upgrades: [], benefits: [] });
    expect(qrSvgs(out)).toEqual([]);
    expect(out).toContain("QR appears once published");
    expect(out).toContain("No dealer-installed equipment or optional products on this vehicle.");
    expect(out).not.toContain("Dealer benefit");
  });

  it("stored rows and copies resolve to the MarketPASS renderer", () => {
    const t = STUDIO_MARKETPASS_ADDENDUMS[2];
    expect(premiumTemplateFromConfig(t.config)?.Render).toBe(t.Render);
    expect(marketPassTemplateFromConfig({ ...t.config, id: "copy-1", copyOfTemplateId: t.config.id })?.Render).toBe(t.Render);
  });

  it("is in the built-in Studio catalog", () => {
    const src = readFileSync("src/lib/stickerStudio/useStickerCatalog.ts", "utf8");
    expect(src).toMatch(/BUILT_IN_TEMPLATES[^\n]*STUDIO_MARKETPASS_ADDENDUMS/);
  });
});
