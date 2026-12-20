export type CheckState = "met" | "blocked" | "unknown";

export interface RetailFacts {
  listingVisible: boolean | null;
  labelOnVehicle: boolean | null;
  priceValidated: boolean | null;
  safetyEvidenceCurrent: boolean | null;
  /** The clearance the server computed (vehicle_delivery_clearance), never derived here. */
  serverClearance: "cleared" | "blocked" | null;
}

export interface RetailCheck {
  key: "marketing" | "label" | "price" | "safety" | "clearance";
  label: string;
  state: CheckState;
  owner: string;
  route: string;
}

const state = (v: boolean | null): CheckState => (v === null ? "unknown" : v ? "met" : "blocked");

/**
 * Five independent statuses. Marketing visibility never implies clearance, and
 * clearance is read from the server's record, so this view cannot loosen a gate.
 */
export function retailChecks(f: RetailFacts, vehicleId: string): RetailCheck[] {
  return [
    { key: "marketing", label: "Marketing visibility", state: state(f.listingVisible), owner: "Merchandising", route: `/vehicle-file/${vehicleId}` },
    { key: "label", label: "Lot label on vehicle", state: state(f.labelOnVehicle), owner: "Lot / addendum", route: `/print-center/${vehicleId}` },
    { key: "price", label: "Validated price", state: state(f.priceValidated), owner: "Sales manager", route: `/vehicle-file/${vehicleId}` },
    { key: "safety", label: "Safety evidence", state: state(f.safetyEvidenceCurrent), owner: "Service", route: `/get-ready-command/${vehicleId}` },
    {
      key: "clearance",
      label: "Retail clearance",
      state: f.serverClearance === null ? "unknown" : f.serverClearance === "cleared" ? "met" : "blocked",
      owner: "Sales manager",
      route: `/get-ready-command/${vehicleId}`,
    },
  ];
}

export interface SignedDocument {
  documentId: string;
  signedVersion: number;
  signedAt: string;
}

export type SignatureStanding = "current" | "reconsent_required" | "unsigned";

/** A signature stays bound to the version it was given on; a newer version needs fresh consent. */
export function signatureStanding(sig: SignedDocument | null, currentVersion: number): SignatureStanding {
  if (!sig) return "unsigned";
  return sig.signedVersion === currentVersion ? "current" : "reconsent_required";
}

export interface HandoverInput {
  clearance: "cleared" | "blocked" | null;
  signatures: SignatureStanding[];
  actor: string | null;
  occurredAt: string | null;
  receiptId: string | null;
}

export type HandoverDecision = { ok: true } | { ok: false; reason: string };

export function canRecordHandover(h: HandoverInput): HandoverDecision {
  if (h.clearance !== "cleared") return { ok: false, reason: h.clearance === null ? "Delivery clearance could not be read" : "Delivery clearance is not met" };
  if (h.signatures.length === 0 || h.signatures.some((s) => s !== "current")) return { ok: false, reason: "A signed document needs current consent" };
  if (!h.actor || !h.occurredAt || !h.receiptId) return { ok: false, reason: "Handover needs the actor, time and receipt" };
  return { ok: true };
}
