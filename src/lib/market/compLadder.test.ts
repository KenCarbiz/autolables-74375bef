import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { runCompLadder, COMP_MIN_EXTERNAL } from "../../../supabase/functions/vehicle-enrich/compLadder.ts";
import { buildStoredSample } from "../../../supabase/functions/vehicle-enrich/compAcquisition.ts";
import { screenCohortRows } from "../../../supabase/functions/_shared/compScreening.ts";
import { HIGH_MIN_EFFECTIVE_PRIMARY } from "./confidence.ts";

interface Tier { tier: string; onlyWhenEmpty?: boolean }
const TIERS: Tier[] = [
  { tier: "trim_year_band" }, { tier: "year_band" }, { tier: "year" }, { tier: "model", onlyWhenEmpty: true },
];

/** Walk the ladder over canned per-tier answers: a count, or null for a tier that did not answer. */
const walk = async (answers: Record<string, number | null>, tiers: Tier[] = TIERS) => {
  const asked: string[] = [];
  const outcome = await runCompLadder(
    tiers,
    async (t) => { asked.push(t.tier); const n = answers[t.tier]; return n == null ? null : { n }; },
    (r) => r.n,
  );
  return { asked, chosen: outcome.chosen?.tier.tier ?? null, stoppedBy: outcome.stoppedBy, attempts: outcome.attempts.map((a) => [a.tier.tier, a.usable]) };
};

describe("comparable ladder stop rule", () => {
  it("asks for the number of comparables the value engine needs for high confidence", () => {
    expect(COMP_MIN_EXTERNAL).toBe(HIGH_MIN_EFFECTIVE_PRIMARY);
  });

  it("stops at the tightest tier when it already holds enough", async () => {
    expect(await walk({ trim_year_band: 12 })).toMatchObject({ asked: ["trim_year_band"], chosen: "trim_year_band", stoppedBy: "minimum_met" });
    expect(await walk({ trim_year_band: 5 })).toMatchObject({ asked: ["trim_year_band"], chosen: "trim_year_band" });
  });

  it("widens past a tier that returned one or two listings", async () => {
    expect(await walk({ trim_year_band: 2, year_band: 9 })).toMatchObject({
      asked: ["trim_year_band", "year_band"], chosen: "year_band", stoppedBy: "minimum_met",
      attempts: [["trim_year_band", 2], ["year_band", 9]],
    });
  });

  it("keeps the tier that returned the most when none reaches the minimum, the tightest on a tie", async () => {
    expect(await walk({ trim_year_band: 2, year_band: 4, year: 4 })).toMatchObject({
      asked: ["trim_year_band", "year_band", "year"], chosen: "year_band", stoppedBy: "ladder_exhausted",
    });
    expect(await walk({ trim_year_band: 3, year_band: 3, year: 3 })).toMatchObject({ chosen: "trim_year_band" });
    expect(await walk({ trim_year_band: 1, year_band: 2, year: 4 })).toMatchObject({ chosen: "year" });
  });

  it("never lets other model years displace a thin same-year sample", async () => {
    const thin = await walk({ trim_year_band: 0, year_band: 0, year: 1, model: 40 });
    expect(thin.asked).not.toContain("model");
    expect(thin.chosen).toBe("year");
  });

  it("asks the all-years tier only when every same-year tier came back empty", async () => {
    expect(await walk({ trim_year_band: 0, year_band: 0, year: 0, model: 7 })).toMatchObject({
      asked: ["trim_year_band", "year_band", "year", "model"], chosen: "model", stoppedBy: "minimum_met",
    });
    expect(await walk({ trim_year_band: 0, year_band: 0, year: 0, model: 2 })).toMatchObject({ chosen: "model", stoppedBy: "ladder_exhausted" });
  });

  it("keeps the last tier asked when nothing anywhere came back", async () => {
    expect(await walk({ trim_year_band: 0, year_band: 0, year: 0, model: 0 })).toMatchObject({ chosen: "model", stoppedBy: "ladder_exhausted" });
  });

  it("stops asking when a tier does not answer and keeps what has", async () => {
    expect(await walk({ trim_year_band: 3, year_band: null, year: 30 })).toMatchObject({
      asked: ["trim_year_band", "year_band"], chosen: "trim_year_band", stoppedBy: "no_answer",
    });
    expect(await walk({ trim_year_band: null, year_band: 30 })).toMatchObject({ asked: ["trim_year_band"], chosen: null, stoppedBy: "no_answer" });
  });

  it("makes no call when there is nothing to ask", async () => {
    expect(await walk({}, [])).toMatchObject({ asked: [], chosen: null, stoppedBy: "ladder_exhausted" });
  });

  it("can be told to relax only on an empty tier, as before", async () => {
    const asked: string[] = [];
    const outcome = await runCompLadder(TIERS, async (t) => { asked.push(t.tier); return { n: t.tier === "trim_year_band" ? 1 : 20 }; }, (r) => r.n, 1);
    expect(asked).toEqual(["trim_year_band"]);
    expect(outcome.chosen?.tier.tier).toBe("trim_year_band");
  });
});

describe("vehicle-enrich walks this ladder", () => {
  const src = readFileSync("supabase/functions/vehicle-enrich/index.ts", "utf8");
  const start = src.indexOf("async function fetchComps(");
  const body = src.slice(start, src.indexOf("\n}\n", start));

  it("counts the listings that survive screening, with the same rule that stores them", () => {
    expect(body).toContain("await runCompLadder(");
    expect(body).toContain("(attempt) => buildStoredSample(screenCohortRows(attempt.rows, screenedAt).rows).market.length");
    expect(body).toContain("const screen = screenCohortRows(r.rows, screenedAt);");
    expect(body).not.toMatch(/attempt\.rows\.length > 0\) break/);
  });

  it("marks only the all-years tier as a last resort and keeps the stored tier names", () => {
    const tiers = body.slice(body.indexOf("const tiers:"), body.indexOf("const ladder ="));
    expect(tiers.match(/onlyWhenEmpty: true/g)).toHaveLength(1);
    expect(tiers).toMatch(/tier: "model",[^\n]*onlyWhenEmpty: true/);
    expect([...tiers.matchAll(/tier: "([a-z_]+)"/g)].map((m) => m[1])).toEqual(["trim_year_band", "year_band", "year", "model"]);
  });

  it("records which tiers were asked and why the walk stopped", () => {
    expect(body).toContain("ladder: ladder.attempts.map((a) => ({ tier: a.tier.tier, usable: a.usable }))");
    expect(body).toContain("stopped_by: ladder.stoppedBy");
  });
});

describe("the ladder judges a tier on screened listings", () => {
  const NOW = Date.parse("2026-12-15T12:00:00.000Z");
  const seen = (daysAgo: number) => Math.round((NOW - daysAgo * 86_400_000) / 1000);
  const listing = (vin: string, daysAgo: number) => ({ vin, price: 25000, dom: 30, last_seen_at: seen(daysAgo), seller_type: "dealer" });
  const usable = (rows: unknown[]) => buildStoredSample(screenCohortRows(rows as Parameters<typeof screenCohortRows>[0], NOW).rows).market.length;

  it("widens past five listings when three of them are no longer seen for sale", async () => {
    const tight = [listing("A1", 1), listing("A2", 1), listing("A3", 40), listing("A4", 40), listing("A5", 40)];
    const wide = ["B1", "B2", "B3", "B4", "B5", "B6"].map((vin) => listing(vin, 1));
    expect(tight).toHaveLength(COMP_MIN_EXTERNAL);
    const outcome = await runCompLadder<Tier, { rows: unknown[] }>(
      TIERS.slice(0, 2),
      async (t) => ({ rows: t.tier === "trim_year_band" ? tight : wide }),
      (attempt) => usable(attempt.rows),
    );
    expect(outcome.attempts.map((a) => [a.tier.tier, a.usable])).toEqual([["trim_year_band", 2], ["year_band", 6]]);
    expect(outcome.chosen?.tier.tier).toBe("year_band");
    expect(outcome.stoppedBy).toBe("minimum_met");
  });
});
