import { printReleaseState } from "@/lib/commandCenter/printRelease";
import type { AddendumStatus, BatchCandidate } from "./lotAddendums";

export interface ListingRow {
  id: string;
  vin: string;
  ymm: string | null;
  trim?: string | null;
  condition: string | null;
  exterior_color?: string | null;
}

export interface AddendumDocRow {
  id: string;
  vehicle_id: string;
  document_type: string | null;
  document_status: string | null;
  version: number | null;
  pdf_url?: string | null;
  png_url?: string | null;
  online_url?: string | null;
  printed_at?: string | null;
  print_count?: number | null;
}

export interface ProofRow {
  vehicle_vin: string;
  verified_at: string | null;
  vehicle_instance_id?: string | null;
}

export interface LotFacts {
  stockByVin: Map<string, string>;
  docsByVehicle: Map<string, AddendumDocRow[]>;
  /** null: the evidence read failed, so proof-dependent statuses are unknown. */
  proofsByVin: Map<string, ProofRow[]> | null;
  /** null: the active-episode read failed or the table is absent. */
  activeInstanceByVin: Map<string, string> | null;
  /** null: the price-review flags could not be read. */
  priceReview: Set<string> | null;
  rooftopId: string;
}

export interface LotRow {
  candidate: BatchCandidate;
  title: string;
  detail: string;
  stock: string;
  vin: string;
  vinTail: string;
}

const RETIRED = new Set(["archived", "superseded", "void", "voided", "retired"]);
const isAddendum = (d: AddendumDocRow) => /addendum/i.test(String(d.document_type || ""));
const conditionLabel = (c: string | null) => {
  const v = String(c || "").toLowerCase();
  if (v === "cpo" || v === "certified") return "Certified pre-owned";
  if (v === "used") return "Used";
  if (v === "new") return "New";
  return "Condition unknown";
};

/**
 * One row per vehicle in the authorized rooftop. Evidence counts only for the
 * active inventory episode; when that episode cannot be read, a vehicle with
 * any proof is shown as unknown instead of borrowing a prior episode's proof.
 */
export function buildLotRow(listing: ListingRow, facts: LotFacts): LotRow {
  const docs = (facts.docsByVehicle.get(listing.id) || []).filter((d) => isAddendum(d) && !RETIRED.has(String(d.document_status || "")));
  const current = docs.reduce<AddendumDocRow | null>((best, d) => (!best || (d.version ?? 0) > (best.version ?? 0) ? d : best), null);
  const printedVersions = docs.filter((d) => printReleaseState(d) === "already_printed");
  const lastPrinted = printedVersions.reduce<AddendumDocRow | null>((b, d) => (!b || (d.version ?? 0) > (b.version ?? 0) ? d : b), null);
  const currentState = current ? printReleaseState(current) : null;

  let status: AddendumStatus;
  let needsRegeneration = false;
  const proofsRaw = facts.proofsByVin ? facts.proofsByVin.get(listing.vin) || [] : null;
  const instance = facts.activeInstanceByVin?.get(listing.vin) ?? null;
  const proofs = proofsRaw === null ? null : instance ? proofsRaw.filter((p) => p.vehicle_instance_id === instance) : proofsRaw.length ? null : [];

  if (facts.priceReview === null || proofs === null) status = "unknown";
  else if (facts.priceReview.has(listing.id)) status = "price_review";
  else if (proofs.some((p) => !p.verified_at)) status = "waiting_proof";
  else if (!current) status = "needs_document";
  else if (currentState === "releasable") status = lastPrinted && lastPrinted.id !== current.id ? "replacement_due" : "ready";
  else if (currentState === "already_printed") {
    const printedAt = current.printed_at ? Date.parse(current.printed_at) : null;
    const newer = proofs.some((p) => p.verified_at && printedAt !== null && Date.parse(p.verified_at) > printedAt);
    status = newer ? "replacement_due" : "printed";
    needsRegeneration = newer;
  } else status = "needs_document";

  const stock = facts.stockByVin.get(listing.vin) || "";
  return {
    candidate: {
      id: listing.id,
      rooftopId: facts.rooftopId,
      vehicleInstanceId: instance ?? listing.id,
      status,
      documentId: current?.id ?? null,
      documentVersion: current?.version ?? null,
      needsRegeneration,
    },
    title: [listing.ymm, listing.trim].filter(Boolean).join(" ").trim() || listing.vin,
    detail: [conditionLabel(listing.condition), listing.exterior_color].filter(Boolean).join(" · "),
    stock: stock || "No stock number",
    vin: listing.vin,
    vinTail: `...${listing.vin.slice(-6)}`,
  };
}
