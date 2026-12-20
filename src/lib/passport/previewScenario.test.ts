import { describe, expect, it } from "vitest";
import { previewParams, previewQuery, previewScenarioFrom } from "./previewScenario";

describe("preview scenario", () => {
  it("accepts only known scenarios", () => {
    expect(previewScenarioFrom("?preview=1&scenario=new2026")).toBe("new2026");
    expect(previewScenarioFrom("?preview=1&scenario=<script>")).toBeNull();
    expect(previewScenarioFrom("")).toBeNull();
  });

  it("builds nothing outside preview", () => {
    expect(previewParams("?scenario=new2026")).toBe("");
    expect(previewQuery("", "?")).toBe("");
  });

  it("carries preview and the scenario together", () => {
    expect(previewQuery("?preview=1&scenario=usedfee&returnTo=%2Fv%2Fdemo", "?")).toBe("?preview=1&scenario=usedfee");
    expect(previewQuery("?preview=1", "&")).toBe("&preview=1");
  });
});
