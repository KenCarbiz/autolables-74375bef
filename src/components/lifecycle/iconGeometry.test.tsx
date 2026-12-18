import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import LifecycleDesignFixture from "@/pages/lifecycle/LifecycleDesignFixture";

// The approved icon geometry from the lifecycle handoff. Live wiring must never
// resize artwork; hit areas grow through the outer control instead.
const renderScreen = (id: string) =>
  render(
    <MemoryRouter initialEntries={[`/lifecycle/design-fixture/${id}`]}>
      <Routes>
        <Route path="/lifecycle/design-fixture/:screen" element={<LifecycleDesignFixture />} />
      </Routes>
    </MemoryRouter>,
  ).container;

const box = (el: Element) => {
  const s = (el as HTMLElement).style;
  return `${parseFloat(s.width)}x${parseFloat(s.height)}`;
};
const svgSize = (el: Element | null) => (el ? `${el.getAttribute("width")}x${el.getAttribute("height")}` : "none");

describe("lifecycle icon geometry", () => {
  it("page title tile 50 x 50 with a 27 glyph, row action 27 with 16, standard button 19, search 18", () => {
    const c = renderScreen("AutoLabels_Workspace_01_Inventory_Desk");
    const tile = c.querySelector("h1")!.parentElement!.previousElementSibling!;
    expect(box(tile)).toBe("50x50");
    expect(svgSize(tile.querySelector("svg"))).toBe("27x27");
    const rowAction = c.querySelector("td button span.h-\\[27px\\]")!;
    expect(rowAction.className).toContain("w-[27px]");
    expect(svgSize(rowAction.querySelector("svg"))).toBe("16x16");
    const review = [...c.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Review"))!;
    expect(svgSize(review.querySelector("svg"))).toBe("19x19");
    expect(svgSize(c.querySelector("svg.text-\\[\\#1d46ae\\]"))).toBe("18x18");
  });

  it("status check 11 and other status glyphs 14; selection glyphs 13 x 12 and 12 x 12 in 17 boxes", () => {
    const c = renderScreen("AutoLabels_Workspace_01_Inventory_Desk");
    const pills = [...c.querySelectorAll("td span.rounded-\\[18px\\]")];
    const sizes = new Set(pills.map((p) => svgSize(p.querySelector("svg"))));
    expect(sizes).toEqual(new Set(["11x11", "14x14"]));
    const head = c.querySelector("th span.h-\\[17px\\]")!;
    expect(head.className).toContain("w-[17px]");
    expect(svgSize(head.querySelector("svg"))).toBe("13x12");
    expect(svgSize(c.querySelector("td span.h-\\[17px\\] svg"))).toBe("12x12");
  });

  it("showroom metric 44 with 24", () => {
    const c = renderScreen("AutoLabels_Workspace_02_Showroom_Header");
    const metrics = [...c.querySelectorAll("div.grid-cols-3 > div > span")];
    expect(metrics).toHaveLength(3);
    for (const m of metrics) {
      expect(box(m)).toBe("44x44");
      expect(svgSize(m.querySelector("svg"))).toBe("24x24");
    }
  });

  it("print workbench tile 41 with 23, warning 19, attention items 13", () => {
    const c = renderScreen("AutoLabels_Workspace_03_Print_Workbench");
    const tile = [...c.querySelectorAll("span")].find((s) => box(s) === "41x41")!;
    expect(svgSize(tile.querySelector("svg"))).toBe("23x23");
    const warn = c.querySelector("div.bg-\\[\\#fff4d8\\]")!;
    expect(svgSize([...warn.children].find((e) => e.tagName.toLowerCase() === "svg") ?? null)).toBe("19x19");
    for (const s of warn.querySelectorAll("small svg")) expect(svgSize(s)).toBe("13x13");
  });

  it("installation proof actions 41 with 21", () => {
    const c = renderScreen("AutoLabels_Workspace_04_Installation_Proof");
    const icons = [...c.querySelectorAll("span.h-\\[41px\\]")];
    expect(icons.length).toBeGreaterThan(0);
    for (const i of icons) expect(svgSize(i.querySelector("svg"))).toBe("21x21");
  });

  it("lifecycle cards 34 with 19, phase marks 19, handoff CTA 24 with 19", () => {
    const c = renderScreen("AutoLabels_Lifecycle_03_Get_Ready");
    const squares = [...c.querySelectorAll("span")].filter((s) => box(s) === "34x34");
    expect(squares.length).toBeGreaterThan(0);
    for (const s of squares) expect(svgSize(s.querySelector("svg"))).toBe("19x19");
    const marks = c.querySelectorAll("ol[aria-label='Vehicle journey'] span.h-\\[19px\\].w-\\[19px\\]");
    expect(marks).toHaveLength(7);
    const cta = c.querySelector("span.h-\\[24px\\].w-\\[24px\\]")!;
    expect(svgSize(cta.querySelector("svg"))).toBe("19x19");
  });
});
