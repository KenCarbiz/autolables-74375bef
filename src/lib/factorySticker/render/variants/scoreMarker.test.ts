import { describe, expect, it } from "vitest";
import { Painter } from "../layout";
import { scale, scorePosition, stars } from "./shared";

describe("1-10 score marker", () => {
  it("centers by left + (right - left) * (score - 1) / 9", () => {
    expect(scorePosition(1, 10, 100)).toBe(10);
    expect(scorePosition(10, 10, 100)).toBe(100);
    expect(scorePosition(5, 10, 100)).toBeCloseTo(50);
  });
  it("rejects the -1 sentinel, zero, fractions and out-of-range values", () => {
    for (const v of [-1, 0, 11, 4.5, undefined, null, Number.NaN]) expect(scorePosition(v as number, 0, 90)).toBeNull();
  });
  it("draws the marker number on the track only for a valid score", () => {
    const withScore: string[] = [];
    scale(new Painter(withScore), 100, 100, 282, 5);
    expect(withScore).toContain("5");
    const without: string[] = [];
    scale(new Painter(without), 100, 100, 282, -1);
    expect(without).not.toContain("-1");
    expect(without.filter((s) => /^\d+$/.test(s))).toEqual(["1", "10"]);
  });
});

describe("safety stars", () => {
  it("always draws five slots, filled up to the rating", () => {
    const p = new Painter([]);
    stars(p, 0, 0, 4);
    const paths = p.primitives.filter((x) => x.kind === "path");
    expect(paths).toHaveLength(5);
    expect(paths.filter((x) => x.kind === "path" && x.fill !== null)).toHaveLength(4);
    expect(paths.filter((x) => x.kind === "path" && x.fill === null && x.stroke)).toHaveLength(1);
  });
});
