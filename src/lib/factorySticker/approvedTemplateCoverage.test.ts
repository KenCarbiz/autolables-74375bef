import { describe, expect, it } from "vitest";
import { TEMPLATE_CATALOG } from "./oem/templateCatalog";
import { approvedTemplateRoute, buildRenderLayout, templateBlocker, type FactoryStickerRenderData } from "./render/contract";
import { infinitiBenchmark, themeFor } from "./render/__fixtures__/renderData";
import { layoutToSvg } from "./render/previewSvg";
import jsQR from "jsqr";

const BODY: Record<string, string> = {
  SUV: "Sport Utility", SEDAN: "Sedan", PICKUP: "Crew Cab Pickup", MINIVAN: "Minivan", COUPE: "Coupe",
  CONVERTIBLE: "Convertible", WAGON: "Wagon", HATCHBACK: "Hatchback", VAN: "Cargo Van",
};
const FUEL: Record<string, string> = {
  gasoline: "Premium Gasoline", hybrid: "Hybrid", phev: "Premium Gasoline and Electricity", ev: "Electricity", diesel: "Diesel",
};

const recordFor = (t: (typeof TEMPLATE_CATALOG)[number], year = t.source.modelYear): FactoryStickerRenderData => {
  const base = infinitiBenchmark();
  const fuel = t.match.fuelClasses[0];
  return {
    ...base,
    identity: { year: String(year), make: t.brand, model: t.source.model, trim: t.source.trim },
    bodyClass: BODY[t.match.bodyClasses[0]],
    mechanical: { engine: null, transmission: null, drivetrain: t.match.drivetrains?.[0] ?? "AWD" },
    epa: { ...base.epa!, fuelType: FUEL[fuel] },
    neovin: { ratingMetadata: [], madeIn: null, hybridDecode: fuel === "hybrid", ...(t.match.decodeGasolineFuel ? { fuelType: "Gasoline" } : {}) } as FactoryStickerRenderData["neovin"],
  };
};

describe("every OEM template in the catalog is honoured by the automatic route", () => {
  const theme = themeFor(null);
  for (const t of TEMPLATE_CATALOG) {
    it(`${t.id} (${t.approval})`, () => {
      const d = recordFor(t);
      const route = approvedTemplateRoute(d, theme);
      if (t.approval === "approved") {
        expect(route, templateBlocker(d).detail).not.toBeNull();
        expect([t.id, t.existingMasterKey].filter(Boolean)).toContain(route!.key);
        const layout = buildRenderLayout(d, theme);
        expect(layout.fit.ok && layout.fit.figmaMaster, JSON.stringify(layout.fit).slice(0, 300)).toBe(true);
      } else if (t.approval === "pending_owner_approval") {
        expect(route).toBeNull();
        expect(templateBlocker(d).detail).toContain(t.id);
      } else {
        expect(buildRenderLayout(d, theme).fit.ok).toBe(true);
        expect(route?.kind).toMatch(/^(exact_variant|make_master)$/);
      }
    });
  }

  for (const t of TEMPLATE_CATALOG.filter((x) => x.approval === "approved")) {
    const title = t.exactConfigurationOnly
      ? `${t.id}: an older same-fuel vehicle of the make is held rather than given the CARB-panel layout`
      : `${t.brand}: an older same-fuel vehicle of the make still gets the approved ${t.brand} design`;
    it(title, () => {
      const d = recordFor(t, 2021);
      const route = approvedTemplateRoute(d, theme);
      if (t.exactConfigurationOnly) {
        expect(route).toBeNull();
        expect(templateBlocker(d).detail).toContain(t.id);
        return;
      }
      expect(route, templateBlocker(d).detail).not.toBeNull();
      expect(route!.key.startsWith(t.id.split("_2026")[0].split("_2025")[0]) || route!.kind === "make_master").toBe(true);
    });
  }
});

const PASSPORT = "https://autolabels.io/v/stg-qr-check";
const luminance = (hex: string): number => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return NaN;
  const ch = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};

// Rasterises the QR group exactly as the sticker draws it (white ground, one
// rect per dark module) and decodes it like a phone camera would.
const decodeDrawnQr = (svg: string): string | null => {
  const g = /<g data-qr="1"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"[^>]*\/>([\s\S]*?)<\/g>/.exec(svg);
  if (!g) return null;
  const [x0, y0, size] = [Number(g[1]), Number(g[2]), Number(g[3])];
  const px = 360, k = px / size;
  const rgba = new Uint8ClampedArray(px * px * 4).fill(255);
  for (const r of g[4].matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
    const [rx, ry, rw, rh] = [Number(r[1]) - x0, Number(r[2]) - y0, Number(r[3]), Number(r[4])].map((v) => v * k);
    for (let y = Math.round(ry); y < Math.round(ry + rh); y++) for (let x = Math.round(rx); x < Math.round(rx + rw); x++) {
      const o = (y * px + x) * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = 0;
    }
  }
  return jsQR(rgba, px, px)?.data ?? null;
};

describe("every routable OEM template prints a Passport QR that scans on paper and through glass", () => {
  const theme = themeFor(null);
  for (const t of TEMPLATE_CATALOG.filter((x) => x.approval !== "pending_owner_approval")) {
    it(`${t.id}`, () => {
      const d = { ...recordFor(t), passportUrl: PASSPORT };
      const layout = buildRenderLayout(d, theme);
      const qrs = layout.pages.flatMap((pg) => pg.primitives).filter((q) => q.kind === "qr");
      expect(qrs).toHaveLength(1);
      const qr = qrs[0] as { size: number; payload: string; color: string };
      expect(qr.payload).toBe(PASSPORT);
      // 0.90in including the quiet zone: about 0.55mm modules, readable from
      // a phone held outside the window.
      expect(qr.size / 72).toBeGreaterThanOrEqual(0.9 - 1e-6);
      // Window glass dims and tints the code; require dark-on-white contrast
      // of at least 10:1 rather than the 3:1 a bare scanner tolerates.
      const L = luminance(qr.color);
      expect(Number.isFinite(L), qr.color).toBe(true);
      expect(1.05 / (L + 0.05)).toBeGreaterThanOrEqual(10);
      expect(decodeDrawnQr(layoutToSvg(layout))).toBe(PASSPORT);
    });
  }

  it("omits the QR rather than printing an empty or placeholder code", () => {
    const t = TEMPLATE_CATALOG.find((x) => x.approval === "approved")!;
    const layout = buildRenderLayout({ ...recordFor(t), passportUrl: "" }, theme);
    expect(layout.pages.flatMap((pg) => pg.primitives).filter((q) => q.kind === "qr")).toHaveLength(0);
  });
});
