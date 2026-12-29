import { describe, expect, it } from "vitest";
import { chooseRooftop, parseOpenableRooftops } from "./rooftopChoice";

const hartford = { id: "45cdc1e0-7e88-4b44-9d07-27369d74ab21", name: "Harte INFINITI", city: "Hartford", state: "CT" };
const wallingford = { id: "e400e636-0909-4b36-822e-caa2b5ae7381", name: "George Harte INFINITI", city: "Wallingford", state: "CT" };

describe("chooseRooftop", () => {
  it("waits for the server and shows nothing when no rooftop is openable", () => {
    expect(chooseRooftop(undefined, null, null)).toEqual({ kind: "loading" });
    expect(chooseRooftop(null, null, null)).toEqual({ kind: "none" });
    expect(chooseRooftop([], "x", "x")).toEqual({ kind: "none" });
  });
  it("uses the only openable rooftop even when the switcher names another store", () => {
    expect(chooseRooftop([hartford], wallingford.id, null)).toMatchObject({ kind: "chosen", rooftopId: hartford.id });
  });
  it("prefers the switcher store, then the saved pick, and otherwise asks", () => {
    const both = [hartford, wallingford];
    expect(chooseRooftop(both, wallingford.id, hartford.id)).toMatchObject({ rooftopId: wallingford.id });
    expect(chooseRooftop(both, "not-openable", hartford.id)).toMatchObject({ rooftopId: hartford.id });
    expect(chooseRooftop(both, null, "stale-id")).toEqual({ kind: "choose", options: both });
  });
  it("refuses a malformed server answer instead of guessing", () => {
    expect(parseOpenableRooftops({ rooftops: [hartford] })).toEqual([hartford]);
    expect(parseOpenableRooftops({ rooftops: [{ name: "no id" }] })).toBeNull();
    expect(parseOpenableRooftops({})).toBeNull();
  });
});
