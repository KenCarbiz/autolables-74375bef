// How much evidence a comparable tier needs before vehicle-enrich stops
// widening the search.
//
// The ladder used to stop at the first tier that returned a single external
// listing, so one or two same-trim cars could end the search and become the
// whole market for a vehicle. This walks the same tiers and stops at the first
// one with enough usable listings. The choice depends only on counts; nothing
// here sees a price.
//
// Pure: no Deno globals, no network, no clock.

/**
 * Usable external listings a tier needs for the ladder to stop there. The
 * value engine cannot reach high confidence on fewer primary comparables
 * (HIGH_MIN_EFFECTIVE_PRIMARY in src/lib/market/confidence.ts), so a thinner
 * tier is widened while a wider one that keeps the model year exists.
 * Set to 1 to relax only when a tier returns nothing.
 */
export const COMP_MIN_EXTERNAL = 5;

export interface LadderTier {
  /**
   * A last resort, tried only while no earlier tier returned a usable listing.
   * The all-years tier is one: its rows are not the subject's model year, so
   * it must never displace a thin same-year sample.
   */
  onlyWhenEmpty?: boolean;
}

export interface LadderAttempt<T, R> {
  tier: T;
  result: R;
  /** Usable external listings this tier returned. */
  usable: number;
}

export interface LadderOutcome<T, R> {
  chosen: LadderAttempt<T, R> | null;
  /** Every tier that answered, in the order it was asked. */
  attempts: LadderAttempt<T, R>[];
  stoppedBy: "minimum_met" | "ladder_exhausted" | "no_answer";
}

/**
 * Walk the ladder tightest first and stop at the first tier with enough usable
 * external listings. When none reaches the minimum, the tier that returned the
 * most wins, the tightest on a tie; when every tier came back empty the last
 * one asked is kept, as before. A tier that does not answer (transport error,
 * budget refusal) ends the walk: what has answered so far is what there is.
 * The choice depends only on counts.
 */
export async function runCompLadder<T extends LadderTier, R>(
  tiers: T[],
  run: (tier: T) => Promise<R | null>,
  usable: (result: R) => number,
  minimum: number = COMP_MIN_EXTERNAL,
): Promise<LadderOutcome<T, R>> {
  const attempts: LadderAttempt<T, R>[] = [];
  let chosen: LadderAttempt<T, R> | null = null;
  for (const tier of tiers) {
    if (tier.onlyWhenEmpty && chosen && chosen.usable > 0) break;
    const result = await run(tier);
    if (!result) return { chosen, attempts, stoppedBy: "no_answer" };
    const attempt: LadderAttempt<T, R> = { tier, result, usable: usable(result) };
    attempts.push(attempt);
    if (!chosen || chosen.usable === 0 || attempt.usable > chosen.usable) chosen = attempt;
    if (attempt.usable >= minimum) return { chosen: attempt, attempts, stoppedBy: "minimum_met" };
  }
  return { chosen, attempts, stoppedBy: "ladder_exhausted" };
}
