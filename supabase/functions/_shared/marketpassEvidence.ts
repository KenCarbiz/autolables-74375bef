// Tenant/VIN-scoped stored evidence the MarketPass assessment and the page
// revision read. Reads only AutoLabels tables; never a provider.
import {
  summarizeRecon, summarizeSignedInspection,
  type ReconEvidence, type SignedInspectionEvidence,
} from "./factorySticker/lib/intelligence/marketPass/rowEvidence.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

export interface StoredVehicleEvidence {
  signedInspection: SignedInspectionEvidence | null;
  recon: ReconEvidence | null;
  /** Dated markers for the page revision; never shipped. */
  markers: Record<string, unknown>;
}

const first = <T>(r: { data?: unknown } | null | undefined): T | null =>
  (Array.isArray(r?.data) ? (r!.data as T[])[0] : null) ?? null;

export async function loadStoredVehicleEvidence(admin: Admin, tenantId: string, vin: string): Promise<StoredVehicleEvidence> {
  const vinU = vin.toUpperCase();
  const [insp, est, prep, detail, value] = await Promise.all([
    admin.from("safety_inspections").select("id, result, signed_at, checklist, updated_at")
      .eq("vin", vinU).eq("tenant_id", tenantId).eq("status", "signed")
      .order("signed_at", { ascending: false }).limit(1),
    admin.from("recon_estimates").select("id, status, updated_at")
      .eq("vin", vinU).eq("tenant_id", tenantId).neq("status", "voided")
      .order("updated_at", { ascending: false }).limit(1),
    admin.from("prep_sign_offs").select("signed_at").eq("vin", vinU).eq("tenant_id", tenantId)
      .order("signed_at", { ascending: false }).limit(1),
    admin.from("detail_signoffs").select("signed_at").eq("vin", vinU).eq("tenant_id", tenantId)
      .order("signed_at", { ascending: false }).limit(1),
    admin.from("vehicle_value_history").select("captured_at").eq("vin", vinU)
      .order("captured_at", { ascending: false }).limit(1),
  ].map((p: Promise<unknown>) => p.then((r) => r as { data?: unknown }, () => null)));

  const inspRow = first<{ id?: string; result?: string; signed_at?: string; checklist?: unknown; updated_at?: string }>(insp);
  const estRow = first<{ id?: string; status?: string; updated_at?: string }>(est);
  let lines: { approval_status?: string }[] = [];
  if (estRow?.id) {
    const res = await admin.from("recon_estimate_lines").select("approval_status").eq("estimate_id", estRow.id).eq("tenant_id", tenantId)
      .then((r: { data?: unknown }) => r, () => null);
    lines = Array.isArray(res?.data) ? res.data : [];
  }
  return {
    signedInspection: summarizeSignedInspection(inspRow),
    recon: summarizeRecon(estRow, lines),
    markers: {
      inspection: inspRow ? [inspRow.id, inspRow.signed_at, inspRow.updated_at, inspRow.result] : null,
      recon: estRow ? [estRow.id, estRow.status, estRow.updated_at, lines.length] : null,
      prep: first<{ signed_at?: string }>(prep)?.signed_at ?? null,
      detail: first<{ signed_at?: string }>(detail)?.signed_at ?? null,
      value: first<{ captured_at?: string }>(value)?.captured_at ?? null,
    },
  };
}
