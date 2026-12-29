import { supabase } from "@/integrations/supabase/client";

// Codes raised by public.record_vehicle_handover (20261217110000).
const REFUSALS: Record<string, string> = {
  not_authenticated: "Sign in again, then record the handover.",
  not_permitted: "Your role cannot record a vehicle handover. Ask a sales manager, finance or a manager.",
  receipt_required: "Enter the delivery receipt number (up to 200 characters).",
  vin_missing: "This addendum has no VIN, so the vehicle cannot be handed over.",
  not_signed: "The customer has not signed this addendum.",
  reconsent_required: "The customer must re-sign the current version of the deal before delivery.",
  superseded_revision: "A newer revision of this addendum exists. Deliver from the newest revision.",
  episode_closed: "This addendum belongs to an earlier stay of this vehicle in inventory.",
  clearance_not_met: "The vehicle is not cleared for delivery yet. Finish the safety inspection and retail clearance first.",
};

export const RECEIPT_MAX = 200;

export function handoverRefusal(message: string | null | undefined): string {
  const msg = String(message || "");
  const code = Object.keys(REFUSALS).find((k) => msg.includes(k));
  return code ? REFUSALS[code] : "The handover could not be recorded. Nothing was changed.";
}

export type HandoverResult =
  | { ok: true; replayed: boolean; deliveredAt: string | null }
  | { ok: false; reason: string };

export async function recordVehicleHandover(addendumId: string, receipt: string): Promise<HandoverResult> {
  const ref = receipt.trim();
  if (!ref || ref.length > RECEIPT_MAX) return { ok: false, reason: REFUSALS.receipt_required };
  const { data, error } = await (supabase as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
  }).rpc("record_vehicle_handover", { p_addendum_id: addendumId, p_receipt_ref: ref });
  if (error) return { ok: false, reason: handoverRefusal(error.message) };
  const res = (data ?? {}) as { ok?: boolean; replayed?: boolean; delivered_at?: string };
  if (res.ok !== true) return { ok: false, reason: handoverRefusal(null) };
  return { ok: true, replayed: res.replayed === true, deliveredAt: res.delivered_at ?? null };
}
