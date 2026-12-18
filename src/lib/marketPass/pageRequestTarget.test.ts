import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolvePageRequestTarget } from "./pageViewHandler";

const q = (s: string) => resolvePageRequestTarget(new URLSearchParams(s));
const VIN = "JN8AZ3AF6R9000001";

describe("marketpass-assessment request target", () => {
  it("keeps the slug path exactly as before", () => {
    expect(q("slug=abc")).toEqual({ ok: true, slug: "abc", vin: null });
    expect(q("slug=abc&view=page&vin=" + VIN)).toEqual({ ok: true, slug: "abc", vin: null });
    expect(q("")).toEqual({ ok: false, error: "slug_required" });
    expect(q("slug=" + "x".repeat(121))).toEqual({ ok: false, error: "slug_required" });
  });

  it("accepts a VIN only for view=page", () => {
    expect(q(`vin=${VIN.toLowerCase()}&view=page`)).toEqual({ ok: true, slug: null, vin: VIN });
    expect(q(`vin=${VIN}`)).toEqual({ ok: false, error: "vin_requires_view_page" });
    expect(q(`vin=${VIN}&audience=dealer`)).toEqual({ ok: false, error: "vin_requires_view_page" });
  });

  it("refuses a malformed VIN", () => {
    expect(q("vin=SHORT&view=page")).toEqual({ ok: false, error: "vin_invalid" });
    expect(q("vin=JN8AZ3AF6R900000I&view=page")).toEqual({ ok: false, error: "vin_invalid" });
  });

  it("the edge function binds the VIN lookup to the tenant and runs the public read alongside", () => {
    const src = readFileSync(resolve(__dirname, "../../../supabase/functions/marketpass-assessment/index.ts"), "utf8");
    const lookup = src.slice(src.indexOf("if (target.vin)"), src.indexOf("const publicView"));
    expect(lookup).toContain('.eq("tenant_id", expectedTenantId as string)');
    expect(lookup).toContain('.eq("vin", target.vin)');
    expect(lookup).toContain('.is("archived_at", null)');
    // The tenant_id requirement for view=page is checked before any lookup.
    expect(src.indexOf("tenant_id_required")).toBeLessThan(src.indexOf("if (target.vin)"));
    expect(src).toContain("Promise.all([publicView!, docsRead])");
    expect(src).not.toMatch(/const viewRes = await fetch\(/);
  });
});
