// GENERATED — do not edit.
// Mirror of src/lib/passport/priceProofView.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { readPriceProof, type PublicPriceProof } from "../../../priceProof.ts";
import { verificationFamilyLabel, type ReportCheck } from "./verificationSummary.ts";
export type { PublicPriceProof };
const LOCALE = "en-US";
export const proofDateDisplay = (iso: string | null | undefined): string | null => {
    if (!iso || !Number.isFinite(Date.parse(iso)))
        return null;
    return new Date(iso).toLocaleDateString(LOCALE, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
export function listingPriceProof(listing: unknown): PublicPriceProof | null {
    if (!listing || typeof listing !== "object")
        return null;
    return readPriceProof((listing as Record<string, unknown>).price_proof);
}
export function priceProofLine(proof: PublicPriceProof | null): string | null {
    if (!proof)
        return null;
    if (proof.state === "verified" && proof.checked_at) {
        const when = proofDateDisplay(proof.checked_at);
        return when ? `Price checked ${when} against the ${lowerFirst(proof.source_label ?? "dealer's advertised price")}` : null;
    }
    if (proof.state === "unverified" && proof.source_label)
        return `Price source: ${proof.source_label}`;
    return null;
}
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export function checkSourceDisplay(c: Pick<ReportCheck, "family" | "evidence" | "checkedAt">): {
    sourceLabel: string;
    checkedDisplay: string | null;
} {
    const stated = c.evidence.find((e) => e.label === "Source")?.value;
    return { sourceLabel: stated && stated.trim() ? stated : verificationFamilyLabel(c.family), checkedDisplay: proofDateDisplay(c.checkedAt) };
}
