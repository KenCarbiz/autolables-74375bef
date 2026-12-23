// OEM template certification for Instant VIN, on SYNTHETIC records only. Each
// vehicle travels the real path: composeInstantVin (normalize, eligibility,
// template selection) and the real renderer.
//
// A passing run says the data reaches the page and no value is invented. It
// does NOT say the page looks like the manufacturer's label: the repository
// holds no authentic manufacturer label images to compare against.
//
// `it.fails` marks a known defect. It turns red when the defect is fixed, so
// the marker is then removed.
import { describe, expect, it } from "vitest";
import * as pdfLib from "pdf-lib";
import { BLOCKED_VARIANT_REQUESTS, TEMPLATE_CATALOG } from "../../../src/lib/factorySticker/oem/templateCatalog";
import { OEM_REGISTRY } from "../../../src/lib/factorySticker/oem/identity";
import { buildRenderLayout, productionLayoutKey, runRenderPipeline, type FactoryStickerRenderData, type FactoryStickerTheme } from "../../../src/lib/factorySticker/render/contract";
import { themeFor } from "../../../src/lib/factorySticker/render/__fixtures__/renderData";
import type { LayoutModel } from "../../../src/lib/factorySticker/render/layout";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";
import { CATALOG_SPECS, OTHER_SPECS, OPTIONS_TOTAL, PRICES, TOTAL, composeSynthetic, syntheticEpa, syntheticNhtsa, type ComposeOptions, type SyntheticSpec } from "./oemCert/synthetic";

/** Approved catalog templates whose make is not in OEM_REGISTRY, so selection refuses them. */
const UNREGISTERED = ["Alfa Romeo", "Aston Martin", "Bentley", "FIAT", "Lamborghini", "Maserati", "Mitsubishi", "Rolls-Royce"];

interface Rendered {
  composed: ReturnType<typeof composeSynthetic>;
  data: FactoryStickerRenderData;
  theme: FactoryStickerTheme;
  layout: LayoutModel;
  text: string;
}

// Where selection refuses the make, the template itself is still exercised on
// the normalizer's own output; the refusal is asserted separately.
function render(spec: SyntheticSpec, o: ComposeOptions = {}): Rendered {
  const composed = composeSynthetic(spec, o);
  const data = composed.render?.data ?? composed.normalized!.data;
  const theme = composed.render?.theme ?? themeFor(spec.make.toLowerCase());
  const layout = buildRenderLayout(data, theme);
  return { composed, data, theme, layout, text: layout.drawnStrings.join(" ").replace(/\s+/g, " ") };
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const upper = (s: string) => s.toUpperCase();
const starSlots = (m: LayoutModel) => {
  const paths = m.pages.flatMap((p) => p.primitives).flatMap((p) => (p.kind === "path" && /^M[\d.]+ 0(\.00)? /.test(p.d) && p.w === p.h ? [p] : []));
  return { slots: paths.length, filled: paths.filter((p) => p.fill !== null).length };
};
const BAD_ARTIFACT = /\b(undefined|null|NaN)\b|\[object/;
const INVENTED_ZERO = /\$0(\.00)?\b|(^| )0 (MPG|MPGe|miles|city|highway)\b/;

const catalogIds = TEMPLATE_CATALOG.map((t) => t.id);

describe("the synthetic records cover the registry", () => {
  it("has one record per catalog template", () => {
    expect(catalogIds.length).toBeGreaterThan(25);
    expect(Object.keys(CATALOG_SPECS).sort()).toEqual([...catalogIds].sort());
  });
});

describe("automatic manufacturer and template selection", () => {
  for (const id of catalogIds) {
    const spec = CATALOG_SPECS[id];
    const t = TEMPLATE_CATALOG.find((x) => x.id === id)!;
    const expected = t.existingMasterKey ?? id;
    it(`${id}: the normalized record routes to ${expected}`, () => {
      const r = render(spec);
      expect(productionLayoutKey(r.data, themeFor(spec.make.toLowerCase()))).toBe(expected);
    });
    if (UNREGISTERED.includes(spec.make)) {
      it(`${id}: Instant VIN currently refuses ${spec.make} (make missing from OEM_REGISTRY)`, () => {
        const c = composeSynthetic(spec);
        expect(c.result.template).toMatchObject({ status: "unsupported" });
        expect(c.render).toBeNull();
      });
      it.fails(`DEFECT ${id}: an approved ${spec.make} template should be selectable`, () => {
        expect(composeSynthetic(spec).result.template.status).toBe("selected");
      });
    } else {
      it(`${id}: Instant VIN selects the ${spec.make} template revision`, () => {
        const c = composeSynthetic(spec);
        expect(c.result.template).toMatchObject({ status: "selected" });
        const tpl = c.result.template as { template_key: string | null; theme_version: string };
        expect(tpl.theme_version.replace(/_/g, "-").startsWith(`${c.render!.theme.canonicalOemId}-us-`), tpl.theme_version).toBe(true);
        expect(productionLayoutKey(c.render!.data, c.render!.theme)).toBe(expected);
      });
    }
  }

  it("lists exactly the unregistered makes among catalog brands", () => {
    const registered = new Set(Object.values(OEM_REGISTRY).map((o) => upper(o.displayName).replace(/[^A-Z]/g, "")));
    const missing = [...new Set(TEMPLATE_CATALOG.map((t) => t.brand))].filter((b) => !registered.has(upper(b).replace(/[^A-Z]/g, "")));
    expect(missing.map(upper).sort()).toEqual(UNREGISTERED.map(upper).sort());
  });

  it("never gives an unknown or unsupported make another manufacturer's design", () => {
    for (const key of ["jaguar-f-pace", "lucid-air"]) {
      const c = composeSynthetic(OTHER_SPECS[key]);
      expect(c.result.template.status, key).toBe("unsupported");
      expect(c.render).toBeNull();
      expect(c.result.state).toBe("unsupported");
    }
  });

  it("serves a registered make without a catalog template on the generic layout", () => {
    for (const key of ["acura-mdx", "bmw-x5", "audi-q5", "mazda-cx5", "vw-atlas", "porsche-macan", "land-rover-defender", "tesla-model-y"]) {
      const r = render(OTHER_SPECS[key]);
      expect(r.composed.result.template.status, key).toBe("selected");
      expect(productionLayoutKey(r.data, r.theme), key).toBeNull();
      expect(r.layout.fit.ok, key).toBe(true);
    }
  });

  it("keeps the gas heavy-duty variants without an approved layout off the diesel design", () => {
    expect(BLOCKED_VARIANT_REQUESTS.length).toBeGreaterThan(0);
    for (const b of BLOCKED_VARIANT_REQUESTS) {
      const r = render({ make: b.brand, model: b.source.model, trim: "XLT", year: 2026, body: "Pickup", drivetrain: "4WD", fuel: "gasoline" });
      expect(productionLayoutKey(r.data, r.theme), b.id).not.toBe(b.dieselTemplateId);
    }
  });
});

describe("what each catalog template prints", () => {
  for (const id of catalogIds) {
    const spec = CATALOG_SPECS[id];
    describe(id, () => {
      const r = render(spec);
      const t = TEMPLATE_CATALOG.find((x) => x.id === id)!;
      const carb = !/\b(MPG|MPGe)\b/.test(r.text) && /California Air Resources Board/i.test(r.text);

      it("lays out on one page, fitted, with no artifact strings", () => {
        expect(r.layout.fit.ok, JSON.stringify(r.layout.fit)).toBe(true);
        expect(r.layout.pages).toHaveLength(1);
        if (!t.existingMasterKey) expect([r.layout.width, r.layout.height]).toEqual([t.page.widthPt, t.page.heightPt]);
        expect(r.text).not.toMatch(BAD_ARTIFACT);
        expect(r.text).not.toMatch(INVENTED_ZERO);
        expect(r.text).toContain("NOT AN ORIGINAL MANUFACTURER LABEL");
      });

      it("prints factory options, standard equipment and a reconciled MSRP", () => {
        const hay = upper(r.text);
        for (const [name, , price] of PRICES.options) {
          expect(hay).toContain(upper(name));
          expect(hay).toContain(money(price));
        }
        for (const line of ["Forward Emergency Braking", "Blind Spot Warning", "Synthetic 12 Inch Display", "LED Headlights", "Heated Front Seats"]) {
          expect(hay, line).toContain(upper(line));
        }
        expect(PRICES.base + OPTIONS_TOTAL + PRICES.destination).toBe(TOTAL);
        for (const v of [PRICES.base, PRICES.destination, TOTAL]) expect(r.text).toContain(money(v));
        expect(r.composed.normalized!.msrpAudit.calculatedTotal).toBe(TOTAL);
      });

      it(`prints the ${spec.fuel} fuel-economy and environment panel`, () => {
        if (carb) {
          // Heavy-duty and medium-duty designs carry a CARB panel, not EPA figures.
          expect(["diesel", "gasoline", "ev"]).toContain(spec.fuel);
          expect(r.text).not.toMatch(/\bMPG\b|\bMPGe\b/);
          return;
        }
        if (spec.fuel === "ev") {
          expect(r.text).toMatch(/Electric Vehicle/i);
          expect(r.text).toMatch(/MPGe/);
          expect(r.text).toContain("93");
          expect(r.text).toContain("312");
          expect(r.text).not.toMatch(/Gasoline Vehicle|gallons per 100 miles/);
        } else if (spec.fuel === "phev") {
          expect(r.text).toMatch(/Plug-In Hybrid/i);
          expect(r.text).toContain("33");
        } else {
          expect(r.text).toMatch(/\bMPG\b/);
          for (const v of ["24", "21", "29"]) expect(r.text).toContain(v);
          expect(r.text).not.toMatch(/Electric Vehicle|MPGe|Plug-In/);
          expect(r.text).toContain("371");
        }
      });

      it("prints NHTSA stars equal to the supplied ratings, when the design has a safety panel", () => {
        if (!/5-STAR/i.test(r.text)) return;
        expect(starSlots(r.layout)).toEqual({ slots: 30, filled: 26 });
      });

      it("fabricates nothing when EPA and NHTSA are absent", () => {
        const bare = render(spec, { epa: null, nhtsa: null });
        expect(bare.layout.fit.ok).toBe(true);
        expect(bare.text).not.toMatch(BAD_ARTIFACT);
        expect(bare.text).not.toMatch(INVENTED_ZERO);
        expect(bare.text).not.toContain("371");
        expect(bare.text).not.toMatch(/Annual (fuel|energy) cost/i);
        expect(starSlots(bare.layout).filled).toBe(0);
        expect(bare.composed.result.missing).toEqual(expect.arrayContaining(["epa:not_requested", "nhtsa:not_requested"]));
      });

      it("keeps a very long equipment list on one page or holds it, never clips", () => {
        const long = render(spec, { standardCount: 160, optionCount: 8 });
        expect(long.layout.pages).toHaveLength(1);
        if (!long.layout.fit.ok) return; // Instant VIN answers "unsupported" and draws nothing.
        const counts = long.layout.fit.equipmentCounts!;
        expect(counts.total).toBe(160);
        if (counts.printed < counts.total) {
          expect(long.layout.fit.equipmentScope).toBe("selected");
          expect(long.text).toContain("Selected standard equipment shown.");
        }
        for (let i = 1; i <= 8; i++) expect(upper(long.text)).toContain(`SYNTHETIC FACTORY OPTION NUMBER ${i}`);
      }, 60000);

      it("prints no stars for a vehicle NHTSA does not rate", () => {
        const nr = render(spec, { nhtsa: { ...(syntheticNhtsa(spec) as object), status: "not_rated", ratings: null } as never });
        expect(nr.data.nhtsaNotRated).toBe(true);
        expect(starSlots(nr.layout).filled).toBe(0);
      });
    });
  }
});

describe("MSRP disagreement and missing price data", () => {
  const spec = CATALOG_SPECS["toyota_2026_4runner_trd_sport"];

  it("marks a combined MSRP that does not add up as not MATCHED, and the result partial", () => {
    const c = composeSynthetic(spec, { totalDelta: 750 });
    expect(c.result.pricing.reconciliation).not.toBe("MATCHED");
    expect(c.result.pricing.stated_total_cents).toBe((TOTAL + 750) * 100);
    expect(c.result.pricing.calculated_total_cents).toBe(TOTAL * 100);
    expect(c.result.pricing.reasons.length).toBeGreaterThan(0);
    expect(c.result.state).toBe("partial");
  });

  it("still draws a sticker for that mismatch (the client must surface the reconciliation status)", () => {
    const c = composeSynthetic(spec, { totalDelta: 750 });
    expect(c.render).not.toBeNull();
    expect(buildRenderLayout(c.render!.data, c.render!.theme).fit.ok).toBe(true);
  });

  it.fails("DEFECT: a page whose printed lines do not add up to its printed total should be held or say so", () => {
    const r = render(spec, { totalDelta: 750 });
    expect(r.text).not.toContain(money(TOTAL + 750));
  });

  for (const field of ["msrp", "combined_msrp"]) {
    it(`draws no sticker without ${field}`, () => {
      const c = composeSynthetic(spec, { omit: [field] });
      expect(c.result.template.status).toBe("ineligible");
      expect(c.render).toBeNull();
    });
  }

  it("prints no destination amount when the decode has none", () => {
    const r = render(spec, { omit: ["delivery_charges"] });
    expect(r.composed.result.pricing.destination_cents).toBeNull();
    expect(r.text).not.toContain(money(PRICES.destination));
    expect(r.text).not.toMatch(INVENTED_ZERO);
  });

  it("omits colours and country of assembly the decode lacks", () => {
    const r = render(spec, { omit: ["exterior_color", "interior_color", "made_in", "country"] });
    expect(r.text).not.toMatch(/SYNTHETIC GRAPHITE|SYNTHETIC BLACK|ASSEMBLY: USA/i);
    expect(r.text).not.toMatch(BAD_ARTIFACT);
  });
});

describe("environment figures EPA did not supply", () => {
  const noFigures = (spec: SyntheticSpec) => render(spec, { epa: { ...(syntheticEpa(spec) as object), co2TailpipeGpm: null, ghgScore: null, smogScore: null } as never });

  it("are not derived on the catalog templates", () => {
    for (const id of catalogIds) {
      const spec = CATALOG_SPECS[id];
      if (spec.fuel !== "gasoline" && spec.fuel !== "diesel") continue;
      expect(noFigures(spec).text, id).not.toMatch(/\b370\b/);
    }
  });

  // 8887 / 24 combined MPG = 370.
  it.fails("DEFECT: the generic layout prints a CO2 figure computed from MPG as this vehicle's emissions", () => {
    expect(noFigures(OTHER_SPECS["acura-mdx"]).text).not.toContain("370 grams");
  });
});

describe("hybrid and plug-in powertrains", () => {
  const hybridSienna = OTHER_SPECS["toyota-rav4-hybrid-unnamed"];

  it("keeps a hybrid with an EPA gasoline fuel name off a gasoline catalog design", () => {
    const r = render(hybridSienna);
    expect(r.composed.render!.data.neovin?.hybridDecode).toBe(true);
    expect(productionLayoutKey(r.data, r.theme)).toBeNull();
  });

  it.fails("DEFECT: a full hybrid on the generic layout should be tagged Hybrid Vehicle, not Gasoline Vehicle", () => {
    const r = render(hybridSienna);
    expect(r.text).not.toContain("Gasoline Vehicle");
  });

  it.fails("DEFECT: the approved Santa Fe hybrid master should serve a Santa Fe Hybrid with EPA's own fuel name", () => {
    const r = render(OTHER_SPECS["hyundai-santa-fe-hybrid"]);
    expect(productionLayoutKey(r.data, r.theme)).toBe("hyundai-2026-santa-fe-hybrid-se-awd");
  });

  it.fails("DEFECT: a full hybrid must not print on an approved gasoline make-wide master (INFINITI, Nissan)", () => {
    for (const make of ["INFINITI", "Nissan"]) {
      const r = render({ make, model: "Certmodel", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "hybrid" });
      expect(r.text).not.toContain("Gasoline Vehicle");
    }
  });

  // fueleconomy.gov writes plug-ins both as "... and Electricity" and "... Gas or Electricity".
  const phev = OTHER_SPECS["jeep-grand-cherokee-4xe"];
  const withFuel = (fuelType: string) => render(phev, { epa: { ...(syntheticEpa(phev) as object), fuelType } as never });

  it("labels the 'and Electricity' form as a plug-in hybrid", () => {
    expect(withFuel("Premium and Electricity").text).toMatch(/Plug-In Hybrid/i);
  });

  it("the 'Gas or Electricity' form prints as a plug-in hybrid, not Electric Vehicle", () => {
    expect(withFuel("Premium Gas or Electricity").text).not.toMatch(/Electric Vehicle/);
    expect(withFuel("Premium Gas or Electricity").text).toMatch(/Plug-In Hybrid/i);
    expect(withFuel("Regular Gas or Electricity").text).toMatch(/Plug-In Hybrid/i);
  });
});

describe("PDF output", () => {
  it("produces a one-page PDF at the template's size for every catalog template", async () => {
    for (const id of catalogIds) {
      const r = render(CATALOG_SPECS[id]);
      const out = await runRenderPipeline(r.data, r.theme, pdfLib as unknown as PdfLibModule);
      expect(new TextDecoder().decode(out.pdfBytes.slice(0, 5)), id).toBe("%PDF-");
      const doc = await pdfLib.PDFDocument.load(out.pdfBytes);
      expect(doc.getPageCount(), id).toBe(1);
      expect([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()], id).toEqual([r.layout.width, r.layout.height]);
      expect(out.previewSvg!.startsWith("<svg"), id).toBe(true);
    }
  }, 120000);
});
