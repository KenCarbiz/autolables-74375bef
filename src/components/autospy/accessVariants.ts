import header1 from "@/assets/autospy/access/option-1-header.png";
import header2 from "@/assets/autospy/access/option-2-header.png";
import header3 from "@/assets/autospy/access/option-3-header.png";
import header4 from "@/assets/autospy/access/option-4-header.png";

// The four approved subscription-required designs. The header PNGs are the
// exact-source crops Ken approved (728x309, SHA-256 checked in the handoff
// manifest): drawn whole, scaled only proportionally, never cropped, filtered
// or regenerated. Headline and copy are native text, not part of the image.

export type AccessVariantId = "spy-gear" | "cover-blown" | "rooftop" | "mission-control";

export interface AccessVariant {
  id: AccessVariantId;
  option: 1 | 2 | 3 | 4;
  name: string;
  header: string;
  headline: string;
  copy: string;
}

export const ACCESS_VARIANTS: readonly AccessVariant[] = [
  { id: "spy-gear", option: 1, name: "Spy gear", header: header1, headline: "Your spy gear is on hold.", copy: "Activate auto(SPY) to see your competition." },
  { id: "cover-blown", option: 2, name: "Cover blown", header: header2, headline: "Your cover is blown.", copy: "This rooftop needs an active auto(SPY) subscription." },
  { id: "rooftop", option: 3, name: "Rooftop", header: header3, headline: "Great lookout. No access.", copy: "Get auto(SPY) before the neighbors notice." },
  { id: "mission-control", option: 4, name: "Mission control", header: header4, headline: "Houston, we need a subscription.", copy: "Your competitive intelligence mission starts here." },
];

export const accessVariant = (id: unknown): AccessVariant => ACCESS_VARIANTS.find((v) => v.id === id) ?? ACCESS_VARIANTS[0];
