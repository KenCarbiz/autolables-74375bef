import { describe, it, expect } from "vitest";
import { exteriorColorConflict } from "./paintConflict";

describe("decoded paint against the dealer feed", () => {
  it("holds the 2019 Q50's guessed Pure White when the feed says Graphite Shadow", () => {
    expect(exteriorColorConflict({ name: "Pure White", code: "QAW", confidence: "0.32" } as never, "Graphite Shadow"))
      .toEqual({ decoded: "Pure White", feed: "Graphite Shadow" });
  });
  it("prints a confident decode even when the feed differs", () => {
    expect(exteriorColorConflict({ name: "Pure White", confidence: "1.0" }, "White")).toBeNull();
    expect(exteriorColorConflict({ name: "Pure White", confidence: 0.9 }, "Graphite Shadow")).toBeNull();
  });
  it("prints a low-confidence decode the feed agrees with", () => {
    expect(exteriorColorConflict({ name: "Graphite Shadow", confidence: "0.32" }, "Graphite Shadow Metallic")).toBeNull();
  });
  it("does nothing without a feed color or a stated confidence", () => {
    expect(exteriorColorConflict({ name: "Pure White", confidence: "0.32" }, null)).toBeNull();
    expect(exteriorColorConflict({ name: "Pure White" }, "Graphite Shadow")).toBeNull();
  });
});
