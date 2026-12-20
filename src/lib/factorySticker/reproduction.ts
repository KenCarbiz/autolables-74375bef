// Mandatory reproduction identification for every generated window sticker.
//
// These documents are reproductions assembled from vehicle data, never the
// manufacturer-issued Monroney label. The banner and disclosure are painted
// by the layout engine itself on every page so no caller can omit them, and
// DISCLOSURE_VERSION participates in the generation fingerprint so a wording
// change produces a new document version instead of silently reusing one.

export const DISCLOSURE_VERSION = "repro-2026-10-31-v1";

export const REPRODUCTION_BANNER =
  "REPRODUCTION WINDOW STICKER — NOT AN ORIGINAL MANUFACTURER LABEL";

export const REPRODUCTION_DISCLOSURE =
  "Reproduction window sticker prepared by AutoLabels from available vehicle data. " +
  "This document is not the original manufacturer-issued Monroney label and is not issued or " +
  "certified by the vehicle manufacturer. Equipment, pricing, ratings and origin information are " +
  "shown only where supported by the cited sources and may be incomplete. Verify details against " +
  "original manufacturer records.";

export const FACTORY_BUILD_UNVERIFIED = "Original factory build specifications have not been verified.";

// Printed QR panel branding (owner handoff, 7 Dec 2026). One place, so every
// template prints the same words. The QR target is unchanged: the public
// /v/{slug} page, which serves MarketPASS where the rooftop has it on.
export const QR_PANEL_HEADING = "MarketPASS";
export const PASSPORT_QR_CAPTION = "Go beyond the window sticker.";
export const QR_PANEL_POWERED_PREFIX = "Powered by ";
export const QR_PANEL_POWERED_MARK = ["auto", "FILM"] as const;

// The QR payload uses the public customer host, never the origin of whoever
// generated the sticker (an admin preview domain would print a dead link).
export const PASSPORT_PUBLIC_BASE = "https://autolabels.io";

/** Shortest canonical Vehicle Passport URL; the slug is unique per listing. */
export function canonicalPassportUrl(slug: string): string {
  const s = slug.trim();
  return s ? `${PASSPORT_PUBLIC_BASE}/v/${encodeURIComponent(s)}` : "";
}

/**
 * Evidence that the build data came from authenticated original factory
 * build specifications. A decode's confidence score is not this evidence:
 * only an explicit verified flag with a named source earns the stronger
 * provenance sentence.
 */
export interface FactoryBuildProvenance {
  verified: boolean;
  source: string | null;
}

export function provenanceSentence(provenance: FactoryBuildProvenance | null | undefined): string {
  const source = provenance?.source?.trim();
  if (provenance?.verified === true && source) {
    return `Derived from original factory build specifications supplied by ${source}.`;
  }
  return FACTORY_BUILD_UNVERIFIED;
}

/** The full disclosure block, in print order. */
export function reproductionDisclosureLines(
  provenance: FactoryBuildProvenance | null | undefined,
): string[] {
  return [REPRODUCTION_DISCLOSURE, provenanceSentence(provenance)];
}
