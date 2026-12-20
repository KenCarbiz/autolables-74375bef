import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRenderLayout, type FactoryStickerRenderData } from "../contract";
import { textBBox, type LayoutModel, type QrPrimitive } from "../layout";
import { bmwFixture, chevroletFixture, themeFor, toyotaFixture } from "../__fixtures__/renderData";
import { qx60ReferenceMatchData } from "../__fixtures__/letterMasters";
import { MARKETPASS_BRANDING_ART, MARKETPASS_BRANDING_VARIANTS } from "./catalog.generated";
import { DEFAULT_MARKETPASS_QR_PROFILE, LEGACY_MARKETPASS_PANEL, planMarketpassBranding } from "./paint";

const root = join(__dirname, "../../../../..");
const freeOrigin = (d: FactoryStickerRenderData): FactoryStickerRenderData => ({
  ...d, assembly: { plant: null, city: null, country: null }, partsContent: null,
});
const withBranding = (d: FactoryStickerRenderData, variantId: string, dealerName: string | null = "Harte INFINITI"): FactoryStickerRenderData =>
  ({ ...d, marketpassBranding: { variantId, dealerName } });
const qrs = (m: LayoutModel): QrPrimitive[] =>
  m.pages[0].primitives.filter((p): p is QrPrimitive => p.kind === "qr" && p.payload.startsWith("https://autolabels.io/"));
const strings = (m: LayoutModel): string[] =>
  m.pages[0].primitives.flatMap((p) => (p.kind === "text" ? [p.str] : []));

// Letter master (the supplied QX50 proof layout) with the approved 0.5in QR floor.
const LETTER_PRINTS = new Set([
  "v-oem-admin", "v-modern-admin", "v-national-admin", "v-dealer-admin",
  "v-oem-proof", "v-modern-proof", "v-national-proof", "v-minimal-proof",
  "s-oem", "s-modern", "s-national", "s-dealer", "s-minimal",
  "w-oem-board", "w-modern-board", "w-national-board", "w-dealer-board",
]);

describe("MarketPASS Branding catalog", () => {
  it("has the 25 designs, 8 vertical, 5 square and 12 wide, each with three benefits", () => {
    expect(new Set(MARKETPASS_BRANDING_VARIANTS.map((v) => v.id)).size).toBe(25);
    const count = (s: string) => MARKETPASS_BRANDING_VARIANTS.filter((v) => v.shape === s).length;
    expect([count("vertical"), count("square"), count("wide")]).toEqual([8, 5, 12]);
    for (const v of MARKETPASS_BRANDING_VARIANTS) {
      expect(v.benefits).toHaveLength(3);
      expect(MARKETPASS_BRANDING_ART[v.id]).toBeDefined();
    }
  });

  it("serves the approved artwork byte for byte to the admin picker", () => {
    for (const v of MARKETPASS_BRANDING_VARIANTS) {
      const bytes = readFileSync(join(root, "public", v.preview));
      expect(createHash("sha256").update(bytes).digest("hex"), v.id).toBe(v.previewSha256);
      expect(bytes.toString("utf8")).not.toMatch(/<script|onload=|javascript:/i);
    }
  });

  it("matches the ids the settings table accepts", () => {
    const sql = readFileSync(join(root, "supabase/migrations/20261207170000_marketpass_branding_settings.sql"), "utf8");
    const allowed = [...sql.matchAll(/'([a-z]-[a-z-]+|legacy-panel)'/g)].map((m) => m[1]);
    expect(new Set(allowed)).toEqual(new Set([LEGACY_MARKETPASS_PANEL, ...MARKETPASS_BRANDING_VARIANTS.map((v) => v.id)]));
  });

  it("never carries the handoff's proof QR or sample identities into print art", () => {
    for (const [id, art] of Object.entries(MARKETPASS_BRANDING_ART)) {
      const text = art.ops.flatMap((o) => (o.k === "t" && !o.slot ? o.runs.map((r) => r.s) : [])).join(" ");
      expect(text, id).not.toMatch(/QR PROOF|PLACEHOLDER/i);
      expect(art.qr.x + art.qr.size).toBeLessThanOrEqual(art.w);
      expect(art.qr.y + art.qr.size).toBeLessThanOrEqual(art.h);
    }
  });
});

describe("MarketPASS Branding on the Letter master", () => {
  const base = freeOrigin(qx60ReferenceMatchData());
  const legacy = buildRenderLayout(base, themeFor("infiniti"));

  for (const v of MARKETPASS_BRANDING_VARIANTS) {
    it(`${v.id} ${LETTER_PRINTS.has(v.id) ? "prints with one live QR" : "is refused with a reason"}`, () => {
      const m = buildRenderLayout(withBranding(base, v.id), themeFor("infiniti"));
      expect(m.fit.ok).toBe(true);
      expect(m.marketpassBranding?.requested).toBe(v.id);
      expect(m.marketpassBranding?.applied).toBe(LETTER_PRINTS.has(v.id));
      const q = qrs(m);
      expect(q).toHaveLength(1);
      expect(q[0].payload).toBe(base.passportUrl);
      if (!LETTER_PRINTS.has(v.id)) {
        expect(m.marketpassBranding?.reason).toBe("qr_below_print_profile");
        expect(m.pages[0].primitives).toEqual(legacy.pages[0].primitives);
        return;
      }
      expect(q[0].size).toBeGreaterThanOrEqual(DEFAULT_MARKETPASS_QR_PROFILE.minTilePt);
      const s = strings(m);
      expect(s.join(" ")).not.toMatch(/QR PROOF|PLACEHOLDER|Dealership name/);
      expect(s).not.toContain("MANUFACTURER");
      if (v.id.includes("dealer")) expect(s).toContain("Harte INFINITI");
      if (v.id === "v-oem-admin" || v.id === "s-oem") expect(s).toContain("INFINITI");
      // No text or barcode touches the QR square, and nothing is drawn over it.
      const after = m.pages[0].primitives.slice(m.pages[0].primitives.indexOf(q[0]) + 1);
      for (const p of after) {
        if (p.kind === "text") continue;
        const w = p.kind === "qr" ? p.size : p.w;
        const h = p.kind === "qr" ? p.size : p.h;
        const over = Math.min(p.x + w, q[0].x + q[0].size) - Math.max(p.x, q[0].x) > 0.01 &&
          Math.min(p.y + h, q[0].y + q[0].size) - Math.max(p.y, q[0].y) > 0.01;
        expect(over, p.kind).toBe(false);
      }
      for (const p of m.pages[0].primitives) {
        if (p.kind !== "text") continue;
        const b = textBBox(p);
        const overlaps = Math.min(b.x1, q[0].x + q[0].size) - Math.max(b.x0, q[0].x) > 0.01 &&
          Math.min(b.y1, q[0].y + q[0].size) - Math.max(b.y0, q[0].y) > 0.01;
        expect(overlaps, p.str).toBe(false);
      }
    });
  }

  it("keeps every protected fact of the sticker when a design prints", () => {
    const m = buildRenderLayout(withBranding(base, "v-oem-admin"), themeFor("infiniti"));
    const without = new Set(strings(legacy));
    const kept = new Set(strings(m));
    const panelOnly = ["MarketPASS", "Market", "PASS", "Go beyond the window sticker.", "Powered by ", "Powered by", "auto", "FILM"];
    for (const s of without) if (!panelOnly.includes(s)) expect(kept.has(s), s).toBe(true);
  });

  it("refuses a vertical design where verified origin facts fill its box, and prints the facts", () => {
    const m = buildRenderLayout(withBranding(qx60ReferenceMatchData(), "v-oem-admin"), themeFor("infiniti"));
    expect(m.marketpassBranding).toMatchObject({ applied: false, reason: "shape_not_supported" });
    expect(m.pages[0].primitives).toEqual(buildRenderLayout(qx60ReferenceMatchData(), themeFor("infiniti")).pages[0].primitives);
  });

  it("refuses a dealer design when no dealer name is on file", () => {
    const m = buildRenderLayout(withBranding(base, "v-dealer-admin", null), themeFor("infiniti"));
    expect(m.marketpassBranding).toMatchObject({ applied: false, reason: "identity_missing" });
  });

  it("prints the longest supported vehicle URL inside the profile or refuses it", () => {
    const long = { ...base, passportUrl: `https://autolabels.io/v/${"x".repeat(60)}` };
    const m = buildRenderLayout(withBranding(long, "v-oem-proof"), themeFor("infiniti"));
    expect(qrs(m)).toHaveLength(1);
    if (m.marketpassBranding?.applied) expect(m.marketpassBranding.qrModuleMm!).toBeGreaterThanOrEqual(0.33);
    else expect(m.marketpassBranding?.reason).toBe("qr_below_print_profile");
  });

  it("renders exactly as before when no design is chosen", () => {
    expect(buildRenderLayout({ ...base, marketpassBranding: null }, themeFor("infiniti"))).toEqual(legacy);
    expect(legacy.marketpassBranding).toBeUndefined();
  });
});

describe("MarketPASS Branding planner", () => {
  const box = { x: 0, y: 0, w: 300, h: 300 };
  it("only encodes the vehicle's public autolabels.io page", () => {
    for (const url of ["http://autolabels.io/v/a", "https://autolabels.io.evil.test/v/a", "https://u@autolabels.io/v/a", "https://autolabels.io/v/a#x", "https://autolabels.io/admin"]) {
      expect(planMarketpassBranding("v-oem-admin", box, url, { variantId: "v-oem-admin", manufacturerName: "INFINITI" }, ["vertical"]))
        .toMatchObject({ ok: false, reason: "destination_not_approved" });
    }
  });
  it("refuses unknown ids and shapes the template has no box for", () => {
    expect(planMarketpassBranding("x-bad", box, "https://autolabels.io/v/a", { variantId: "x-bad" }, ["vertical"])).toMatchObject({ ok: false, reason: "unknown_variant" });
    expect(planMarketpassBranding("w-oem-board", box, "https://autolabels.io/v/a", { variantId: "w-oem-board" }, ["vertical"])).toMatchObject({ ok: false, reason: "shape_not_supported" });
  });
  it("shrinks a long retailer name to fit and refuses one that cannot fit", () => {
    const sel = (dealerName: string) => ({ variantId: "s-dealer", dealerName });
    expect(planMarketpassBranding("s-dealer", box, "https://autolabels.io/v/a", sel("Harte Nissan of Hartford and Wethersfield"), ["square"]).ok).toBe(true);
    expect(planMarketpassBranding("s-dealer", { x: 0, y: 0, w: 130, h: 130 }, "https://autolabels.io/v/a", sel("W".repeat(80)), ["square"]))
      .toMatchObject({ ok: false, reason: "text_does_not_fit" });
  });
});

describe("MarketPASS Branding on other templates", () => {
  it("takes the Passport panel's place on the standard AutoLabels sticker", () => {
    for (const [mk, th] of [[bmwFixture, "bmw"], [chevroletFixture, "chevrolet"]] as const) {
      const m = buildRenderLayout(withBranding(mk(), "w-oem-board"), themeFor(th));
      expect(m.marketpassBranding).toMatchObject({ applied: true });
      expect(qrs(m)).toHaveLength(1);
    }
  });
  it("keeps a manufacturer template's own panel and records why", () => {
    const m = buildRenderLayout(withBranding(toyotaFixture(), "v-oem-admin"), themeFor("toyota"));
    expect(m.marketpassBranding).toBeUndefined();
    expect(m.pages[0].primitives).toEqual(buildRenderLayout(toyotaFixture(), themeFor("toyota")).pages[0].primitives);
  });
});
