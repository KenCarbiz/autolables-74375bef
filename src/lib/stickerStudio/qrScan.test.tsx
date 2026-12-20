import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { STUDIO_TEMPLATES, type StickerBranding, type StickerData, type StudioTemplate } from "./templates";
import { STUDIO_SATURDAY_TEMPLATES } from "./saturdayTemplates";
import { STUDIO_MARKETPASS_ADDENDUMS } from "./marketPassAddendums";
import { decodeQrSvg, qrSvgs } from "@/test/decodeQrSvg";

const URL = "https://autolabels.io/v/2027-infiniti-qx60-5n1al1f87vc331335";
const DATA: StickerData = {
  vehicleTitle: "2027 INFINITI QX60 LUXE", vin: "5N1AL1F87VC331335", stock: "I21567",
  mileage: "17000", msrp: "62335", price: "58835",
  installed: [{ name: "AWD" }], upgrades: [], benefits: [{ name: "Loaners" }], notes: "", qrUrl: URL,
};
const BRAND: StickerBranding = {
  dealerName: "Harte Infiniti", address: "Hartford, CT", phone: "(860) 555-0100", website: "harteinfiniti.com",
  logoUrl: "", showLogo: true, valueProp: "", disclaimer: "See dealer for details.", accentColor: "#2563EB",
};
const render = (t: StudioTemplate, data: StickerData) =>
  renderToStaticMarkup(<t.Render config={t.config} data={data} branding={BRAND} options={{}} />);

const ALL = [...STUDIO_MARKETPASS_ADDENDUMS, ...STUDIO_TEMPLATES, ...STUDIO_SATURDAY_TEMPLATES];

describe("sticker and addendum QR codes scan", () => {
  it("covers the template catalog", () => {
    expect(ALL.length).toBeGreaterThan(10);
  });

  for (const t of ALL) {
    it(`${t.config.id}: every QR decodes to the vehicle URL; none without a URL`, () => {
      const codes = qrSvgs(render(t, DATA));
      for (const svg of codes) {
        const { text, quietZoneClear } = decodeQrSvg(svg);
        expect(text).toBe(URL);
        expect(quietZoneClear).toBe(true);
      }
      expect(qrSvgs(render(t, { ...DATA, qrUrl: "" }))).toEqual([]);
    });
  }

  it("at least one template renders a QR", () => {
    expect(ALL.filter((t) => qrSvgs(render(t, DATA)).length > 0).length).toBeGreaterThan(5);
  });
});
