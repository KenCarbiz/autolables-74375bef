import { describe, expect, it } from "vitest";
import { buildLotRow, type AddendumDocRow, type LotFacts } from "./lotAddendumRows";

const VIN = "5N1DL1FS0TC330815";
const listing = { id: "veh-1", vin: VIN, ymm: "2027 INFINITI QX60", trim: "SPORT", condition: "new", exterior_color: "Mineral Black" };
const doc = (over: Partial<AddendumDocRow>): AddendumDocRow => ({
  id: "d1", vehicle_id: "veh-1", document_type: "addendum", document_status: "approved", version: 1,
  pdf_url: "https://files.example.com/d1.pdf", printed_at: null, print_count: 0, ...over,
});
const facts = (over: Partial<LotFacts>): LotFacts => ({
  stockByVin: new Map([[VIN, "4664N"]]),
  docsByVehicle: new Map([["veh-1", [doc({})]]]),
  proofsByVin: new Map(),
  activeInstanceByVin: new Map([[VIN, "inst-2"]]),
  priceReview: new Set(),
  rooftopId: "harte",
  ...over,
});

describe("lot addendum rows", () => {
  it("shows an approved, never-printed addendum as ready with identity filled", () => {
    const r = buildLotRow(listing, facts({}));
    expect(r.candidate.status).toBe("ready");
    expect(r.stock).toBe("4664N");
    expect(r.vinTail).toBe("...330815");
    expect(r.detail).toBe("New · Mineral Black");
  });

  it("marks a verified install after the confirmed print as a replacement that needs regeneration", () => {
    const r = buildLotRow(listing, facts({
      docsByVehicle: new Map([["veh-1", [doc({ document_status: "printed", printed_at: "2026-12-16T16:07:00Z", print_count: 1 })]]]),
      proofsByVin: new Map([[VIN, [{ vehicle_vin: VIN, verified_at: "2026-12-16T16:20:00Z", vehicle_instance_id: "inst-2" }]]]),
    }));
    expect(r.candidate.status).toBe("replacement_due");
    expect(r.candidate.needsRegeneration).toBe(true);
  });

  it("releases a regenerated version as the replacement", () => {
    const r = buildLotRow(listing, facts({
      docsByVehicle: new Map([["veh-1", [
        doc({ document_status: "printed", printed_at: "2026-12-16T16:07:00Z", print_count: 1 }),
        doc({ id: "d2", version: 2 }),
      ]]]),
    }));
    expect(r.candidate).toMatchObject({ status: "replacement_due", documentId: "d2", documentVersion: 2, needsRegeneration: false });
  });

  it("ignores a prior episode's proof for a reacquired VIN", () => {
    const r = buildLotRow(listing, facts({
      docsByVehicle: new Map([["veh-1", [doc({ document_status: "printed", printed_at: "2026-12-16T16:07:00Z", print_count: 1 })]]]),
      proofsByVin: new Map([[VIN, [{ vehicle_vin: VIN, verified_at: "2026-12-16T16:20:00Z", vehicle_instance_id: "inst-1" }]]]),
    }));
    expect(r.candidate.status).toBe("printed");
  });

  it("stays unknown when proofs exist but the active episode cannot be read", () => {
    const r = buildLotRow(listing, facts({
      activeInstanceByVin: null,
      proofsByVin: new Map([[VIN, [{ vehicle_vin: VIN, verified_at: "2026-12-16T16:20:00Z", vehicle_instance_id: "inst-1" }]]]),
    }));
    expect(r.candidate.status).toBe("unknown");
  });

  it("puts an open price flag and an unverified proof on hold", () => {
    expect(buildLotRow(listing, facts({ priceReview: new Set(["veh-1"]) })).candidate.status).toBe("price_review");
    expect(buildLotRow(listing, facts({ proofsByVin: new Map([[VIN, [{ vehicle_vin: VIN, verified_at: null, vehicle_instance_id: "inst-2" }]]]) })).candidate.status).toBe("waiting_proof");
    expect(buildLotRow(listing, facts({ priceReview: null })).candidate.status).toBe("unknown");
  });

  it("needs a document when no addendum exists", () => {
    expect(buildLotRow(listing, facts({ docsByVehicle: new Map() })).candidate.status).toBe("needs_document");
  });
});
