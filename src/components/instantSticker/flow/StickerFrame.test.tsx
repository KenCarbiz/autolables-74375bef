import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fireEvent, render } from "@testing-library/react";
import StickerViewer from "../StickerViewer";
import { StickerFrame, StickerStandIn } from "./StickerFrame";

const SVG = readFileSync("data/instant-vin/v1/sticker-preview-ready.svg", "utf8");
const ENRICHED = readFileSync("src/lib/instantSticker/fixtures/phase2/sticker-preview-deferred-enriched.svg", "utf8");
const PAGE = { width: 792, height: 612 };
const TEXT_TAGS = new Set(["P", "SPAN", "OUTPUT", "BUTTON"]);

// Every element of the frame down to the page box: its depth, tag, classes and,
// for text elements, its text. Two frames with the same outline take the same room.
const outline = (root: Element): string[] => {
  const out: string[] = [];
  const walk = (el: Element, depth: number) => {
    const text = TEXT_TAGS.has(el.tagName) ? ` "${el.textContent}"` : "";
    out.push(`${depth} ${el.tagName.toLowerCase()}.${[...el.classList].sort().join(".")}${text}`);
    // Inside the page box the skeleton and the drawing differ by design; the box's own size is compared apart.
    if (el.matches("[data-product-surface='document']")) return;
    for (const child of el.children) walk(child, depth + 1);
  };
  walk(root, 0);
  return out;
};

const actions = <button type="button" className="min-h-[36px] px-3">Download PDF</button>;
const box = (root: ParentNode) => root.querySelector("[data-product-surface='document']") as HTMLElement;

describe("StickerStandIn mirrors StickerViewer", () => {
  it("is the viewer's own skeleton: toolbar, reproduction line, viewport, hint and page box all match the drawn viewer", () => {
    const drawn = render(<StickerViewer svg={SVG} title="2026 INFINITI QX60 Luxe" vin="5N1DL1FS7TC000017" actions={actions} />).container;
    const standIn = render(<StickerStandIn page={PAGE} actions={actions} label="The sticker is on its way" vin="5N1DL1FS7TC000017" />).container;
    const v = drawn.querySelector("section")!;
    const s = standIn.querySelector("section")!;
    expect(outline(s)).toEqual(outline(v));
    expect(outline(s).length).toBeGreaterThan(20);
    expect(s.querySelector("[data-viewer-disclosure]")!.textContent).toBe("Reconstructed factory build report: a reproduction, not the original manufacturer-issued window sticker.");
    expect(s.querySelector("[aria-roledescription='zoomable sticker']")!.className).toBe(v.querySelector("[aria-roledescription='zoomable sticker']")!.className);
    expect([box(s).style.width, box(s).style.height]).toEqual([box(v).style.width, box(v).style.height]);
    expect(s).toHaveAttribute("data-sticker-frame", "stand-in");
    expect(s).toHaveAttribute("aria-busy", "true");
    expect(v).toHaveAttribute("data-sticker-frame", "drawing");
  });

  it("holds every control in place but inert until the drawing is there", () => {
    const { container } = render(<StickerStandIn page={PAGE} label="The sticker is on its way" />);
    const controls = [...container.querySelectorAll("[role='toolbar'] button")];
    expect(controls).toHaveLength(5);
    for (const b of controls) expect(b).toBeDisabled();
    expect(container.querySelector("[aria-roledescription='zoomable sticker']")).toHaveAttribute("tabindex", "-1");
  });

  it("keeps one element from the skeleton to the drawing, so the frame is never rebuilt", () => {
    const props = { page: PAGE, title: "2026 INFINITI QX60 Luxe", vin: "5N1DL1FS7TC000017", actions, standInLabel: "The sticker is on its way" };
    const { container, rerender } = render(<StickerFrame svg={null} {...props} />);
    const section = container.querySelector("section")!;
    const pageBox = box(container);
    const before = outline(section);
    rerender(<StickerFrame svg={SVG} {...props} />);
    expect(container.querySelector("section")).toBe(section);
    expect(box(container)).toBe(pageBox);
    expect(outline(section)).toEqual(before);
    expect(section).toHaveAttribute("data-sticker-frame", "drawing");
  });

  it("sizes the page box to the page the VIN's maker prints on", () => {
    const { container } = render(<StickerStandIn page={{ width: 1224, height: 792 }} label="The sticker is on its way" />);
    const b = box(container);
    expect(Number.parseFloat(b.style.width) / Number.parseFloat(b.style.height)).toBeCloseTo(1224 / 792, 6);
    expect(b.getAttribute("role")).toBe("img");
    expect(b.getAttribute("aria-label")).toBe("The sticker is on its way");
  });
});

describe("StickerViewer paint (PERF-6)", () => {
  it("shows the drawing the moment it loads, with no fade", () => {
    const onShown = vi.fn();
    const { container } = render(<StickerViewer svg={SVG} title="t" vin="v" onShown={onShown} />);
    const img = container.querySelector("img")!;
    expect(img.className).not.toMatch(/transition|opacity|duration/);
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
    fireEvent.load(img);
    expect(container.querySelector(".animate-pulse")).toBeNull();
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it("keeps the previous drawing on screen while an enrichment redraw decodes, with no skeleton between", () => {
    const onShown = vi.fn();
    const { container, rerender } = render(<StickerViewer svg={SVG} title="t" vin="v" onShown={onShown} />);
    fireEvent.load(container.querySelector("img")!);
    rerender(<StickerViewer svg={ENRICHED} title="t" vin="v" onShown={onShown} />);
    const previous = container.querySelector("img[data-viewer-previous]")!;
    expect(previous).not.toBeNull();
    expect(previous).toHaveAttribute("alt", "");
    expect(container.querySelector(".animate-pulse")).toBeNull();
    const next = container.querySelector("img:not([data-viewer-previous])")!;
    fireEvent.load(next);
    expect(container.querySelector("img[data-viewer-previous]")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(onShown).toHaveBeenCalledTimes(2);
  });
});
