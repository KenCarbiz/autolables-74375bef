import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import StickerViewer from "../StickerViewer";
import { NO_FADE, StickerStandIn, VIEWER_HINT } from "./StickerFrame";

const SVG = readFileSync("data/instant-vin/v1/sticker-preview-ready.svg", "utf8");
const tokens = (el: Element | null) => new Set((el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));
const GEOMETRY = ["flex", "min-w-0", "flex-col", "gap-2", "flex-wrap", "items-center", "rounded-md", "rounded-[6px]", "border", "min-h-[40px]", "min-w-[40px]", "px-2", "max-sm:min-w-[44px]", "min-w-[56px]", "px-1", "text-[13px]", "text-[12px]", "leading-[18px]"];
const geometry = (el: Element | null) => GEOMETRY.filter((t) => tokens(el).has(t));

// The stand-in holds the sticker's place until the drawing arrives, so it must take
// exactly the room StickerViewer will: same toolbar, same viewport chrome, same hint.
describe("StickerStandIn mirrors StickerViewer", () => {
  it("has the viewer's toolbar, buttons, viewport chrome and hint", () => {
    const actions = <button type="button" className="min-h-[36px]">Download PDF</button>;
    const viewer = render(<StickerViewer svg={SVG} title="t" vin="v" actions={actions} />).container;
    const standIn = render(<StickerStandIn page={{ width: 792, height: 612 }} actions={actions} label="l" />).container;
    const v = viewer.querySelector("section")!;
    const s = standIn.querySelector("section")!;
    expect(geometry(s)).toEqual(geometry(v));
    const vBar = v.querySelector("[role='toolbar']")!;
    const sBar = s.firstElementChild!;
    expect(geometry(sBar)).toEqual(geometry(vBar));
    expect(sBar.children.length).toBe(vBar.children.length);
    for (let i = 0; i < vBar.children.length; i++) {
      expect(geometry(sBar.children[i]), `toolbar item ${i}`).toEqual(geometry(vBar.children[i]));
      const vb = [...vBar.children[i].querySelectorAll("button, output")];
      const sb = [...sBar.children[i].querySelectorAll("button, span[aria-hidden]")];
      if (vBar.children[i].tagName !== "BUTTON") expect(sb.map(geometry)).toEqual(vb.map(geometry));
    }
    const vPort = v.querySelector("[aria-roledescription='zoomable sticker']")!;
    const sPort = sBar.nextElementSibling!;
    expect(geometry(sPort)).toEqual(geometry(vPort));
    expect(tokens(sPort).has("border-adm-border") && tokens(sPort).has("bg-adm-preview")).toBe(true);
    const vHint = v.querySelector("p")!;
    const sHint = s.querySelector("p")!;
    expect(sHint.textContent).toBe(vHint.textContent);
    expect(sHint.textContent).toBe(VIEWER_HINT);
    expect([...tokens(sHint)]).toEqual([...tokens(vHint)].filter((t) => t !== "text-adm-muted").concat("text-adm-muted"));
  });

  it("sizes the page box to the page the VIN's maker prints on", () => {
    const { container } = render(<StickerStandIn page={{ width: 1224, height: 792 }} label="The sticker is on its way" />);
    const box = container.querySelector("[data-product-surface='document']") as HTMLElement;
    expect(box.style.aspectRatio).toBe("1224 / 792");
    expect(box.getAttribute("aria-label")).toBe("The sticker is on its way");
  });

  it("switches the viewer's fade off with a class the stylesheet can build", () => {
    expect(NO_FADE).toBe("[&_img]:!opacity-100 [&_img]:!transition-none");
  });
});
