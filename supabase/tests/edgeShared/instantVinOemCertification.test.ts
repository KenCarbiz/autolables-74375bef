// OEM template certification for Instant VIN, on SYNTHETIC records only. Each
// vehicle travels the real path: composeInstantVin (normalize, eligibility,
// template selection) and the real renderer.
//
// A passing run says the data reaches the page and no value is invented. It
// does NOT say the page looks like the manufacturer's label: the repository
// holds no authentic manufacturer label images to compare against.
//
// Every defect these tests once pinned with `it.fails` is fixed and asserted
// as a plain test; none is left pinned.
import { describe, expect, it } from "vitest";
import * as pdfLib from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BLOCKED_VARIANT_REQUESTS, TEMPLATE_CATALOG, isRoutable } from "../../../src/lib/factorySticker/oem/templateCatalog";
import { CATALOG_TEMPLATE_MAKES, OEM_REGISTRY } from "../../../src/lib/factorySticker/oem/identity";
import {
  MAKE_WIDE_MASTERS, MASTER_APPROVAL, RENDERER_VERSION, buildRenderLayout, masterFor, productionLayoutKey, routingFuelType, runRenderPipeline,
  type FactoryStickerRenderData, type FactoryStickerTheme,
} from "../../../src/lib/factorySticker/render/contract";
import { REFERENCE_VARIANTS } from "../../../src/lib/factorySticker/oem/referenceVariants";
import { TEMPLATE_CATALOG_VERSION } from "../../../src/lib/factorySticker/oem/templateCatalog";
import { sha256HexSync } from "../../../src/lib/factorySticker/fingerprint";
import { themeFor } from "../../../src/lib/factorySticker/render/__fixtures__/renderData";
import type { LayoutModel } from "../../../src/lib/factorySticker/render/layout";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";
import { INSTANT_VIN_DISCLOSURE, INSTANT_VIN_TEMPLATES_REVISION, composeInstantVin } from "../../functions/instant-vin/contract.ts";
import { CATALOG_SPECS, OTHER_SPECS, OPTIONS_TOTAL, PRICES, TOTAL, composeSynthetic, syntheticEpa, syntheticNhtsa, type ComposeOptions, type SyntheticSpec } from "./oemCert/synthetic";

/** Approved masters with no catalog entry, and a record each one serves. */
const MASTER_SPECS: Record<string, SyntheticSpec> = {
  "hyundai-2026-santa-fe-hybrid-se-awd": OTHER_SPECS["hyundai-santa-fe-hybrid"],
  "jeep-2024-grand-cherokee-4xe-phev": OTHER_SPECS["jeep-grand-cherokee-4xe"],
  "infiniti-2026-qx60-sport-awd": CATALOG_SPECS["infiniti_2026_qx60_sport"],
  "nissan-2026-pathfinder-platinum-4wd": CATALOG_SPECS["nissan_2026_pathfinder_platinum"],
};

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
    it(`${id}: Instant VIN selects the ${spec.make} template revision`, () => {
      const c = composeSynthetic(spec);
      expect(c.result.template).toMatchObject({ status: "selected", approved_route: { key: expected } });
      const tpl = c.result.template as { template_key: string | null; theme_version: string };
      expect(tpl.theme_version.replace(/_/g, "-").startsWith(`${c.render!.theme.canonicalOemId}-us-`), tpl.theme_version).toBe(true);
      expect(productionLayoutKey(c.render!.data, c.render!.theme)).toBe(expected);
    });
  }

  it("registers every catalog brand, and registers a make only for an approved, routable catalog template", () => {
    const registered = new Set(Object.values(OEM_REGISTRY).map((o) => upper(o.displayName).replace(/[^A-Z]/g, "")));
    const missing = [...new Set(TEMPLATE_CATALOG.map((t) => t.brand))].filter((b) => !registered.has(upper(b).replace(/[^A-Z]/g, "")));
    expect(missing).toEqual([]);
    // Approval evidence for the eight makes added for their templates: each one's catalog entry is owner-approved with an approved layout.
    expect([...CATALOG_TEMPLATE_MAKES].sort()).toEqual(["ALFA_ROMEO", "ASTON_MARTIN", "BENTLEY", "FIAT", "LAMBORGHINI", "MASERATI", "MITSUBISHI", "ROLLS_ROYCE"]);
    for (const id of CATALOG_TEMPLATE_MAKES) {
      const own = TEMPLATE_CATALOG.filter((t) => t.canonicalMake === OEM_REGISTRY[id].displayName.toUpperCase().replace(/[^A-Z0-9]/g, ""));
      expect(own.length, id).toBeGreaterThan(0);
      expect(own.every(isRoutable), id).toBe(true);
    }
  });

  it("never gives an unknown or unsupported make another manufacturer's design", () => {
    for (const key of ["jaguar-f-pace", "lucid-air"]) {
      const c = composeSynthetic(OTHER_SPECS[key]);
      expect(c.result.template.status, key).toBe("unsupported");
      expect(c.render).toBeNull();
      expect(c.result.state).toBe("unsupported");
    }
  });

  it("refuses a registered make no approved template serves with no_approved_template, never the generic layout (FID-1)", () => {
    for (const key of ["acura-mdx", "bmw-x5", "audi-q5", "mazda-cx5", "vw-atlas", "porsche-macan", "land-rover-defender", "tesla-model-y"]) {
      const c = composeSynthetic(OTHER_SPECS[key]);
      expect(c.result.template, key).toMatchObject({ status: "unsupported", reason: "no_approved_template" });
      expect((c.result.template as { missing_templates: string[] }).missing_templates.length, key).toBeGreaterThan(0);
      expect(c.render, key).toBeNull();
      expect(c.result.state, key).toBe("unsupported");
      // The renderer holds such a record too: nothing is drawn.
      const held = buildRenderLayout({ ...c.normalized!.data, approvedTemplateOnly: true }, themeFor(null));
      expect(held.fit, key).toMatchObject({ ok: false, reason: "no_approved_template" });
      expect(held.pages, key).toEqual([]);
    }
  });

  it("holds rather than falls back to the generic layout when a brand-wide approved template cannot hold the content", () => {
    const c = composeSynthetic({ make: "Toyota", model: "Certmodel", trim: "Base", year: 2024, body: "SUV", drivetrain: "AWD", fuel: "gasoline" }, { optionCount: 200 });
    expect(c.result.template).toMatchObject({ status: "selected", approved_route: { kind: "catalog_brand", key: "toyota_2026_4runner_trd_sport" } });
    const m = buildRenderLayout(c.render!.data, c.render!.theme);
    expect(m.fit).toMatchObject({ ok: false, reason: "one_page_fit_failed" });
    expect(m.pages).toEqual([]);
    // Without the instant flag the brand-wide route falls back to the generic page (production keeps its own gate).
    expect(buildRenderLayout({ ...c.render!.data, approvedTemplateOnly: undefined }, c.render!.theme).width).toBe(792);
  }, 120000);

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

      for (const [why, epa] of [["absent", null], ["unavailable", { error: "timeout_or_network" }]] as const) {
        it(`stays on its approved template and fabricates nothing when EPA is ${why} and NHTSA absent (FID-1)`, () => {
          const bare = render(spec, { epa, nhtsa: null });
          expect(bare.composed.result.template).toMatchObject({ status: "selected", approved_route: { key: t.existingMasterKey ?? id } });
          expect(productionLayoutKey(bare.data, bare.theme)).toBe(t.existingMasterKey ?? id);
          expect(bare.layout.fit.ok).toBe(true);
          expect(bare.text).not.toMatch(BAD_ARTIFACT);
          expect(bare.text).not.toMatch(INVENTED_ZERO);
          for (const figure of ["371", "$2,450", "1,750", "21 city", "29 hwy"]) expect(bare.text).not.toContain(figure);
          expect(bare.text).toMatch(/not available|n\/a|see dealer/i);
          expect(starSlots(bare.layout).filled).toBe(0);
          expect(bare.composed.result.missing).toEqual(expect.arrayContaining([epa ? "epa:source_unavailable" : "epa:not_requested", "nhtsa:not_requested"]));
        });
      }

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

  it("draws no total MSRP on any approved template when the lines do not add up to it, and says why in the result", () => {
    for (const s2 of [...Object.values(CATALOG_SPECS), ...Object.values(MASTER_SPECS)]) {
      const r = render(s2, { totalDelta: 750 });
      const label = `${s2.make} ${s2.model}`;
      expect(r.composed.render, label).not.toBeNull();
      expect(r.data.pricing.totalUnreconciled, label).toBe(true);
      expect(r.layout.fit.ok, label).toBe(true);
      expect(r.text, label).not.toContain(money(TOTAL + 750));
      expect(r.text, label).not.toContain(money(TOTAL));
      expect(r.text, label).not.toContain(money(TOTAL + 750).replace(/\.00$/, ""));
      expect(r.composed.result.pricing.reasons, label).toContain("total_msrp_unreconciled");
      expect(r.composed.result.missing, label).toContain("total_msrp_unreconciled");
      // The reconciled record still prints its total.
      expect(render(s2).text, label).toMatch(new RegExp(money(TOTAL).replace(/\.00$/, "").replace(/[$,.]/g, "\\$&")));
    }
  }, 120000);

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

  // 8887 / 24 combined MPG = 370: never printed.
  it("the generic layout prints no CO2 figure computed from MPG", () => {
    const t = noFigures(OTHER_SPECS["acura-mdx"]).text;
    expect(t).not.toContain("370 grams");
    expect(t).not.toMatch(/emits \d+ grams/);
  });
});

describe("hybrid and plug-in powertrains", () => {
  const hybridSienna = OTHER_SPECS["toyota-rav4-hybrid-unnamed"];

  it("keeps a hybrid with an EPA gasoline fuel name off a gasoline catalog design, and refuses it when no approved hybrid design exists", () => {
    const c = composeSynthetic(hybridSienna);
    expect(c.normalized!.data.neovin?.hybridDecode).toBe(true);
    expect(productionLayoutKey(c.normalized!.data, themeFor("toyota"))).toBeNull();
    expect(c.result.template).toMatchObject({ status: "unsupported", reason: "no_approved_template" });
    expect(c.render).toBeNull();
  });

  it("tags a full hybrid Hybrid Vehicle on the generic layout, not Gasoline Vehicle", () => {
    const r = render(hybridSienna);
    expect(r.text).not.toContain("Gasoline Vehicle");
    expect(r.text).toContain("Hybrid Vehicle");
  });

  it("serves a Santa Fe Hybrid with EPA's own fuel name (Regular Gasoline) on the approved Santa Fe hybrid master", () => {
    const c = composeSynthetic(OTHER_SPECS["hyundai-santa-fe-hybrid"]);
    expect(routingFuelType(c.render!.data)).toBe("Regular Gasoline Hybrid");
    expect(c.result.template).toMatchObject({ status: "selected", approved_route: { key: "hyundai-2026-santa-fe-hybrid-se-awd" } });
    expect(productionLayoutKey(c.render!.data, c.render!.theme)).toBe("hyundai-2026-santa-fe-hybrid-se-awd");
    // EPA's atvType alone is hybrid evidence too.
    const viaAtv = { ...c.render!.data, neovin: { ...c.render!.data.neovin!, hybridDecode: undefined }, decodeFuelType: null, epa: { ...c.render!.data.epa!, atvType: "Hybrid" } };
    expect(productionLayoutKey(viaAtv as FactoryStickerRenderData, c.render!.theme)).toBe("hyundai-2026-santa-fe-hybrid-se-awd");
  });

  it("never prints a full hybrid on an approved gasoline make-wide master (INFINITI, Nissan): Instant VIN refuses it", () => {
    for (const make of ["INFINITI", "Nissan"]) {
      const c = composeSynthetic({ make, model: "Certmodel", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "hybrid" });
      expect(c.result.template, make).toMatchObject({ status: "unsupported", reason: "no_approved_template" });
      expect(c.render, make).toBeNull();
      expect(masterFor({ ...c.normalized!.data, decodeFuelType: "Hybrid" }), make).toBeNull();
      // The gasoline car of the same make still gets the approved master.
      const gas = composeSynthetic({ make, model: "Certmodel", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" });
      expect(gas.result.template, make).toMatchObject({ status: "selected", approved_route: { kind: "make_master" } });
    }
  });

  it("refuses a vehicle whose fuel class no approved design of its make supports, rather than print the wrong fuel type", () => {
    for (const [make, fuel] of [["INFINITI", "ev"], ["Nissan", "phev"], ["Jeep", "ev"], ["Hyundai", "phev"], ["Toyota", "hybrid"], ["Kia", "ev"]] as const) {
      const c = composeSynthetic({ make, model: "Certmodel", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel });
      expect(c.result.template, `${make} ${fuel}`).toMatchObject({ status: "unsupported", reason: "no_approved_template" });
    }
  });

  it("routes a Jeep plug-in written 'Gas or Electricity' to the approved Jeep plug-in master, not as an EV", () => {
    for (const fuelType of ["Premium Gas or Electricity", "Regular Gas or Electricity", "Premium and Electricity"]) {
      const c = composeSynthetic(phev, { epa: { ...(syntheticEpa(phev) as object), fuelType } as never });
      expect(c.result.template, fuelType).toMatchObject({ status: "selected", approved_route: { key: "jeep-2024-grand-cherokee-4xe-phev" } });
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
      const out = await runRenderPipeline(r.data, r.theme, pdfLib as unknown as PdfLibModule, fontkit);
      expect(new TextDecoder().decode(out.pdfBytes.slice(0, 5)), id).toBe("%PDF-");
      const doc = await pdfLib.PDFDocument.load(out.pdfBytes);
      expect(doc.getPageCount(), id).toBe(1);
      expect([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()], id).toEqual([r.layout.width, r.layout.height]);
      expect(out.previewSvg!.startsWith("<svg"), id).toBe(true);
    }
  }, 120000);
});

describe("approved masters on the instant path", () => {
  for (const [key, spec] of Object.entries(MASTER_SPECS)) {
    it(`${key}: routes, fits one page and stays on the master when EPA is unavailable`, () => {
      for (const epa of [undefined, { error: "timeout_or_network" }, null] as const) {
        const r = render(spec, epa === undefined ? {} : { epa });
        expect(r.composed.result.template, `${key} ${JSON.stringify(epa)}`).toMatchObject({ status: "selected", approved_route: { key } });
        expect(r.layout.fit.ok, key).toBe(true);
        expect(r.layout.pages).toHaveLength(1);
        expect(r.text).not.toMatch(BAD_ARTIFACT);
      }
    });
  }

  it("serves every authentic INFINITI decode on the approved INFINITI master when EPA is unavailable, never the generic layout", () => {
    const payloads = JSON.parse(gunzipSync(readFileSync(join(__dirname, "../../../src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, unknown>;
    expect(Object.keys(payloads)).toHaveLength(10);
    for (const [vin, payload] of Object.entries(payloads)) {
      const c = composeInstantVin({ vin, payload, epa: { error: "timeout_or_network" }, nhtsa: null, now: "2026-12-22T00:00:00.000Z" });
      expect(c.result.template, vin).toMatchObject({ status: "selected", approved_master: true, approved_route: { key: "infiniti-2026-qx60-sport-awd", kind: "make_master" } });
      const m = buildRenderLayout(c.render!.data, c.render!.theme);
      expect(m.fit.ok, vin).toBe(true);
      expect(m.fit.ok && m.fit.figmaMaster, vin).toBe(true);
    }
  });
});

describe("instant reconstructed-document disclosure (FID-3)", () => {
  const norm = (x: string) => x.replace(/\s+/g, " ").trim().toUpperCase();
  const pageText = (m: LayoutModel, i: number) => norm(m.pages[i].primitives.flatMap((p) => (p.kind === "text" ? [p.str] : [])).join(" "));

  it("is the first render disclaimer, and every approved template prints it with the reproduction banner on every page of a one-page fit", () => {
    for (const s2 of [...Object.values(CATALOG_SPECS), ...Object.values(MASTER_SPECS)]) {
      const r = render(s2);
      const label = `${s2.make} ${s2.model}`;
      expect(r.data.disclaimers[0], label).toBe(INSTANT_VIN_DISCLOSURE);
      expect(r.layout.fit.ok, label).toBe(true);
      expect(r.layout.pages, label).toHaveLength(1);
      for (let i = 0; i < r.layout.pages.length; i++) {
        expect(pageText(r.layout, i), label).toContain(norm(INSTANT_VIN_DISCLOSURE));
        expect(pageText(r.layout, i), label).toContain("NOT AN ORIGINAL MANUFACTURER LABEL");
      }
    }
  });

  it("does not change the normalizer's own disclaimers", () => {
    const c = composeSynthetic(CATALOG_SPECS["kia_2026_sorento_lx"]);
    expect(c.normalized!.data.disclaimers).not.toContain(INSTANT_VIN_DISCLOSURE);
    expect(c.result.disclosure).toBe(INSTANT_VIN_DISCLOSURE);
  });
});

describe("templates revision (FID-9, AF-6)", () => {
  it("is RENDERER_VERSION plus a hash of the approved-template catalog", () => {
    const hash = sha256HexSync(JSON.stringify({
      catalog: TEMPLATE_CATALOG_VERSION, templates: TEMPLATE_CATALOG, masters: MASTER_APPROVAL, makeWide: MAKE_WIDE_MASTERS, variants: REFERENCE_VARIANTS,
    })).slice(0, 12);
    expect(INSTANT_VIN_TEMPLATES_REVISION).toBe(`${RENDERER_VERSION}+${hash}`);
    expect(INSTANT_VIN_TEMPLATES_REVISION).toMatch(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/);
  });

  it("changes when an approval changes", () => {
    const of = (masters: Record<string, string>) => sha256HexSync(JSON.stringify({
      catalog: TEMPLATE_CATALOG_VERSION, templates: TEMPLATE_CATALOG, masters, makeWide: MAKE_WIDE_MASTERS, variants: REFERENCE_VARIANTS,
    })).slice(0, 12);
    expect(of({ ...MASTER_APPROVAL, "chrysler-2024-pacifica-select-phev": "approved" })).not.toBe(INSTANT_VIN_TEMPLATES_REVISION.split("+")[1]);
  });
});
