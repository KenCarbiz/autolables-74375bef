// A decoded factory paint is printed only when the decoder is sure of it or the
// dealer's own feed agrees. NeoVIN marks a guessed color with low confidence
// (the 2019 Q50 JN1EV7AR2KM554877 decoded "Pure White" QAW at 0.32 while the
// feed and the original label say Graphite Shadow KAD); printing the guess
// puts the wrong paint on a document that claims the factory build.

export const PAINT_CONFIDENCE_FLOOR = 0.5;

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));

/** True when two color names share a distinctive word ("Graphite Shadow" vs "Graphite Shadow Metallic"). */
function sameColor(a: string, b: string): boolean {
  const wa = words(a);
  for (const w of words(b)) if (wa.has(w)) return true;
  return false;
}

export function exteriorColorConflict(
  decoded: { name?: unknown; confidence?: unknown } | null | undefined,
  feedColor: string | null | undefined,
): { decoded: string; feed: string } | null {
  const name = typeof decoded?.name === "string" ? decoded.name.trim() : "";
  const feed = (feedColor ?? "").trim();
  if (!name || !feed) return null;
  const c = Number(decoded?.confidence);
  if (Number.isFinite(c) && c >= PAINT_CONFIDENCE_FLOOR) return null;
  if (!Number.isFinite(c) && decoded?.confidence !== undefined) return null;
  if (decoded?.confidence === undefined) return null;
  return sameColor(name, feed) ? null : { decoded: name, feed };
}
