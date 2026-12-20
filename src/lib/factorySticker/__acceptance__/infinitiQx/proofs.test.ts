// Reproduction proofs for the ten INFINITI QX informational copies, through
// the production path (NeoVIN decode -> build sheet -> normalize -> plan ->
// render). The EPA and NHTSA rows are the values each copy prints, standing
// in for the fueleconomy.gov / NHTSA rows production saves for the car.
// INFINITI_QX_PROOF_DIR=<dir> also writes each PDF there for side-by-side review.

import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { newStore, runOrchestrate } from "../harness";
import { dealerSettings, referenceListing } from "./fixture";
import { INFINITI_QX_REFERENCES } from "./references";

const OUT = process.env.INFINITI_QX_PROOF_DIR;

// Decoder line items that disagree with the copy (13 Dec 2026 comparison):
// the itemized total misses the copy by this much, so the sticker must hold.
const DECODER_LINE_GAP: Record<string, number> = {
  // N96 cargo scuff plates $470 decoded where the copy prints kick plates $630.
  "5N1AL1F99VC350574": -160,
  // PAS-i ProPILOT Assist 2.1 $3,300 is flagged dealer-installed (dio) by the decoder; the copy prints it as a manufacturer option.
  "JN8AZ3BE9V9730002": -3300,
  // B95/M93/B92 decoded at 1,080/840/425; the copy prints 1,085/870/430.
  "JN8AZ3DB4V9470496": -40,
};

describe.each(INFINITI_QX_REFERENCES.map((r) => [`${r.titleYear} ${r.model} ${r.titleTrim} ${r.vin}`, r] as const))("%s", (_label, ref) => {
  it("renders one Letter page that reconciles to the copy's total", async () => {
    const out = await runOrchestrate(referenceListing(ref), newStore(), { dealerSettings: dealerSettings(ref) });
    expect(out.kind === "filed" || out.kind === "one_page_review_required", out.kind).toBe(true);
    if (out.kind !== "filed" && out.kind !== "one_page_review_required") return;
    expect(out.normalized.baseMsrp).toBe(ref.baseMsrp);
    expect(out.normalized.destinationCharge).toBe(ref.destination);
    const gap = DECODER_LINE_GAP[ref.vin] ?? 0;
    expect(out.plan.reconciliation.audit.calculatedTotal).toBe(ref.total + gap);
    if (gap) expect(out.status).toBe("REVIEW_REQUIRED");
    if (out.kind !== "filed") return;
    const doc = await PDFDocument.load(out.rendered.pdfBytes);
    expect(doc.getPageCount()).toBe(1);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(792);
    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(join(OUT, `${ref.vin}-decode-only.pdf`), out.rendered.pdfBytes);
    }
  });

  it.each([null, "w-oem-board"])("with the reviewed label copy (branding %s): publishes on the copy's own lines", async (branding) => {
    const out = await runOrchestrate(referenceListing(ref, true), newStore(), {
      dealerSettings: dealerSettings(ref), marketpassBranding: branding,
    });
    expect(out.kind, out.kind).toBe("filed");
    if (out.kind !== "filed") return;
    expect(out.status).toBe("PUBLISHED");
    expect(out.plan.reconciliation.audit.calculatedTotal).toBe(ref.total);
    const s = out.rendered.layout.drawnStrings.join(" | ");
    expect(s).toContain(`${ref.titleYear} INFINITI ${ref.model}`);
    expect(s).toContain(ref.titleTrim);
    for (const o of ref.options) expect(s).toContain(o.name.toUpperCase().slice(0, 20));
    for (const c of ref.options.flatMap((o) => o.contents)) expect(s).toContain(c.slice(0, 18));
    expect(s).toContain(`MDL: ${ref.modelLine}`);
    if (ref.partsContent) expect(s).toMatch(new RegExp(`CANADIAN[^|]*\\|? ?[^|]*${ref.partsContent.usCanadian}`));
    else expect(s).toContain("DELIVERY");
    expect(s.includes("MID-YEAR CHANGE")).toBe(ref.midYearChange);
    expect(s).toContain(`$${ref.epa.fiveYearSpend.toLocaleString("en-US")}`);
    expect(s).toContain(`$${ref.epa.annualFuelCost.toLocaleString("en-US")}`);
    const qrs = out.model.pages[0].primitives.filter((p) => p.kind === "qr");
    expect(qrs).toHaveLength(1);
    expect(qrs[0]).toMatchObject({ payload: out.passportUrl });
    if (branding) expect(out.model.marketpassBranding).toMatchObject({ requested: branding, applied: true });
    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      const name = branding ? `${ref.vin}-${branding}` : ref.vin;
      writeFileSync(join(OUT, `${name}.pdf`), out.rendered.pdfBytes);
      writeFileSync(join(OUT, `${name}.json`), JSON.stringify({
        status: out.status, branding: out.model.marketpassBranding ?? null, passportUrl: out.passportUrl,
        reviewReason: out.assessment.decision.reviewReason,
      }, null, 2));
    }
  });
});
