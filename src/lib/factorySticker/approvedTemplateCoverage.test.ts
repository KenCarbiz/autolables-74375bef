import { describe, expect, it } from "vitest";
import { TEMPLATE_CATALOG } from "./oem/templateCatalog";
import { approvedTemplateRoute, buildRenderLayout, templateBlocker, type FactoryStickerRenderData } from "./render/contract";
import { infinitiBenchmark, themeFor } from "./render/__fixtures__/renderData";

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
    it(`${t.id}: ${t.exactConfigurationOnly ? "holds" : "serves"} an older same-fuel vehicle`, () => {
      const d = recordFor(t, 2021);
      const route = approvedTemplateRoute(d, theme);
      if (t.exactConfigurationOnly) {
        expect(route).toBeNull();
        return;
      }
      expect(route, templateBlocker(d).detail).not.toBeNull();
      expect(route!.key.startsWith(t.id.split("_2026")[0].split("_2025")[0]) || route!.kind === "make_master").toBe(true);
    });
  }
});
