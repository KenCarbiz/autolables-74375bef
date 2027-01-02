import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { runCompLadder, COMP_MIN_EXTERNAL } from "../../../supabase/functions/vehicle-enrich/compLadder.ts";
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

  it("counts usable listings with the same rule that stores them", () => {
    expect(body).toContain("await runCompLadder(");
    expect(body).toContain("(attempt) => buildStoredSample(attempt.rows).market.length");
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
