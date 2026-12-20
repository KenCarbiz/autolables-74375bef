import { describe, expect, it } from "vitest";
import { STUDIO_VIEWS } from "./viewMatrix";

describe("Demo Studio 29-view acceptance matrix", () => {
  it("tracks 15 admin and 14 dealer views with unique ids", () => {
    expect(STUDIO_VIEWS.filter((v) => v.group === "admin")).toHaveLength(15);
    expect(STUDIO_VIEWS.filter((v) => v.group === "dealer")).toHaveLength(14);
    expect(new Set(STUDIO_VIEWS.map((v) => v.id)).size).toBe(29);
  });
  it("draws every view from the fixture route", () => {
    for (const v of STUDIO_VIEWS) expect(v.path.startsWith("/autospy-studio-fixture"), v.id).toBe(true);
  });
});
