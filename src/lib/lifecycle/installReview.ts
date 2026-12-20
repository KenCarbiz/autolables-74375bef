import { supabase } from "@/integrations/supabase/client";

export type ReviewState = "pending" | "verified" | "rejected";
export type ReviewDecision = "verify" | "reject";

export const REVIEW_REASON_MAX = 500;

// Codes raised by public.review_install_proof (20261217130000).
const REFUSALS: Record<string, string> = {
  not_authenticated: "Sign in again, then review the proof.",
  not_permitted: "Your role cannot review install proofs.",
  invalid_decision: "Choose verify or reject.",
  reason_required: "Say why the proof is rejected (up to 500 characters).",
  already_reviewed: "Another reviewer already decided this proof. Reload to see the decision.",
  proof_incomplete: "This proof has no photo or no installer signature, so it cannot be verified. Reject it with a reason instead.",
};

export function reviewRefusal(message: string | null | undefined): string {
  const msg = String(message || "");
  const code = Object.keys(REFUSALS).find((k) => msg.includes(k));
  return code ? REFUSALS[code] : "The review could not be recorded. Nothing was changed.";
}

export const reviewStateOf = (raw: unknown): ReviewState =>
  raw === "pending" || raw === "rejected" ? raw : "verified";

export async function reviewInstallProof(
  proofId: string,
  decision: ReviewDecision,
  reason?: string,
): Promise<{ ok: true; state: ReviewState } | { ok: false; reason: string }> {
  const why = (reason ?? "").trim();
  if (decision === "reject" && (!why || why.length > REVIEW_REASON_MAX)) return { ok: false, reason: REFUSALS.reason_required };
  const { data, error } = await (supabase as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
  }).rpc("review_install_proof", { p_proof_id: proofId, p_decision: decision, p_reason: why || null });
  if (error) return { ok: false, reason: reviewRefusal(error.message) };
  const res = (data ?? {}) as { ok?: boolean; review_state?: string };
  if (res.ok !== true) return { ok: false, reason: reviewRefusal(null) };
  return { ok: true, state: reviewStateOf(res.review_state) };
}
