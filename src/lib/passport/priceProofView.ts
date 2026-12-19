import { readPriceProof, type PublicPriceProof } from "../../../supabase/functions/_shared/priceProof";
import { verificationFamilyLabel, type ReportCheck } from "@/lib/passport/verificationSummary";

export type { PublicPriceProof };

const LOCALE = "en-US";

export const proofDateDisplay = (iso: string | null | undefined): string | null => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  return new Date(iso).toLocaleDateString(LOCALE, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/** The server-derived price proof on a public listing, narrowed; null when absent. */
export function listingPriceProof(listing: unknown): PublicPriceProof | null {
  if (!listing || typeof listing !== "object") return null;
  return readPriceProof((listing as Record<string, unknown>).price_proof);
}

/**
 * The one line printed under the price. Only a dated, matched check says
 * "checked"; an unverified price names its source and nothing more. No line
 * when there is no price to describe.
 */
export function priceProofLine(proof: PublicPriceProof | null): string | null {
  if (!proof) return null;
  if (proof.state === "verified" && proof.checked_at) {
    const when = proofDateDisplay(proof.checked_at);
    return when ? `Price checked ${when} against the ${lowerFirst(proof.source_label ?? "dealer's advertised price")}` : null;
  }
  if (proof.state === "unverified" && proof.source_label) return `Price source: ${proof.source_label}`;
  return null;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Source and date for one verification check, the same pair the Passport's
 * Verification Categories drawer prints: the check's own Source evidence (the
 * family name when it states none) and the source's own last-checked date.
 */
export function checkSourceDisplay(c: Pick<ReportCheck, "family" | "evidence" | "checkedAt">): { sourceLabel: string; checkedDisplay: string | null } {
  const stated = c.evidence.find((e) => e.label === "Source")?.value;
  return { sourceLabel: stated && stated.trim() ? stated : verificationFamilyLabel(c.family), checkedDisplay: proofDateDisplay(c.checkedAt) };
}
