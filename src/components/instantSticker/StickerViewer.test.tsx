import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import StickerViewer, { clampScale, zoomPercent } from "./StickerViewer";
import { svgPageSize } from "./stickerFiles";

// jsdom has no PointerEvent; without it a fired pointer event loses pointerId and pointerType.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? "mouse";
  }
}
beforeAll(() => {
  if (typeof window.PointerEvent === "undefined") Object.defineProperty(window, "PointerEvent", { configurable: true, value: TestPointerEvent });
});

const SVG = readFileSync("data/instant-vin/v1/sticker-preview-ready.svg", "utf8");
const PT = 96 / 72;

const mount = (onShown = vi.fn()) => {
  render(<StickerViewer svg={SVG} title="2026 INFINITI QX60 Luxe" vin="5N1DL1FS7TC000017" onShown={onShown} />);
  const viewport = screen.getByRole("group", { name: /Reconstructed factory build report for 2026 INFINITI QX60 Luxe, VIN 5N1DL1FS7TC000017/ });
  return { viewport, onShown, zoom: () => screen.getByLabelText(/^Zoom \d+ percent$/).textContent };
};

describe("StickerViewer", () => {
  it("names the region, the drawing and every control", () => {
    mount();
    expect(screen.getByRole("region", { name: "Sticker viewer" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Reconstructed factory build report for 2026 INFINITI QX60 Luxe, VIN 5N1DL1FS7TC000017" })).toBeInTheDocument();
    for (const name of ["Zoom out", "Zoom in", "Fit to width", "Actual size", "Full screen"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("toolbar", { name: "Sticker view controls" })).toBeInTheDocument();
  });

  it("shows the server's drawing as an image, so nothing in it runs on the page", () => {
    mount();
    const img = screen.getByRole("img") as HTMLImageElement;
    expect(img.src.startsWith("data:image/svg+xml") || img.src.startsWith("blob:")).toBe(true);
    expect(document.querySelector("svg[viewBox='0 0 792 612']")).toBeNull();
  });

  it("reports once when the drawing is on screen", () => {
    const { onShown } = mount();
    const img = screen.getByRole("img");
    fireEvent.load(img);
    fireEvent.load(img);
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it("zooms with the keyboard: plus, minus, 1 for actual size and 0 to fit", () => {
    const { viewport, zoom } = mount();
    fireEvent.keyDown(viewport, { key: "1" });
    expect(zoom()).toBe("100%");
    fireEvent.keyDown(viewport, { key: "+" });
    expect(zoom()).toBe("125%");
    fireEvent.keyDown(viewport, { key: "-" });
    fireEvent.keyDown(viewport, { key: "-" });
    expect(zoom()).toBe("80%");
    fireEvent.keyDown(viewport, { key: "0" });
    expect(screen.getByRole("button", { name: "Fit to width" })).toHaveAttribute("aria-pressed", "true");
  });

  it("zooms with the buttons and with ctrl-scroll", () => {
    const { viewport, zoom } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(zoom()).toBe("125%");
    fireEvent.wheel(viewport, { deltaY: -100, ctrlKey: true });
    expect(Number(zoom()!.replace("%", ""))).toBeGreaterThan(125);
  });

  it("zooms with a two-finger pinch", () => {
    const { viewport, zoom } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }));
    const touch = (type: "pointerDown" | "pointerMove", id: number, x: number) =>
      fireEvent[type](viewport, { pointerId: id, pointerType: "touch", clientX: x, clientY: 100 });
    touch("pointerDown", 1, 100);
    touch("pointerDown", 2, 200);
    touch("pointerMove", 2, 300);
    expect(zoom()).toBe("200%");
    fireEvent.pointerUp(viewport, { pointerId: 1, pointerType: "touch" });
  });

  it("goes full screen, and Escape leaves it where the browser has no element full screen", async () => {
    mount();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Full screen" })); });
    const region = screen.getByRole("region", { name: "Sticker viewer" });
    expect(region).toHaveAttribute("data-fullscreen", "overlay");
    expect(screen.getByRole("button", { name: "Exit full screen" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(region).not.toHaveAttribute("data-fullscreen");
  });
});

describe("StickerViewer disclosure and touch (UI-01, UI-07, UI-08, AF-8)", () => {
  it("names the drawing by the answer's document label", () => {
    render(<StickerViewer svg={SVG} title="2026 INFINITI QX60 Luxe" vin="5N1DL1FS7TC000017" documentLabel="Reconstructed factory build report" />);
    expect(screen.getByRole("img", { name: /^Reconstructed factory build report for 2026 INFINITI QX60 Luxe/ })).toBeInTheDocument();
    expect(document.querySelector("[data-viewer-disclosure]")).toHaveTextContent("Reconstructed factory build report: a reproduction, not the original manufacturer-issued window sticker.");
  });

  it("keeps the reproduction line on screen in full screen, and marks a zoomed view", async () => {
    mount();
    expect(document.querySelector("[data-viewer-mark]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(document.querySelector("[data-viewer-mark]")).toHaveTextContent("Reproduction");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Full screen" })); });
    const region = screen.getByRole("region", { name: "Sticker viewer" });
    expect(region).toHaveAttribute("data-fullscreen", "overlay");
    expect(region.querySelector("[data-viewer-disclosure]")).toBeInTheDocument();
    expect(region.querySelector("[data-viewer-mark]")).toBeInTheDocument();
  });

  it("gives every viewer control a 44px target on touch screens of any width", () => {
    mount();
    for (const name of ["Zoom out", "Zoom in", "Fit to width", "Actual size", "Full screen"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("[@media(pointer:coarse)]:min-h-[44px]");
      expect(cls).toContain("[@media(pointer:coarse)]:min-w-[44px]");
    }
  });

  it("shows keyboard keys only to fine pointers and a touch hint to touch screens", () => {
    mount();
    const hint = screen.getByText(/F for full screen/);
    expect(hint.className).toContain("[@media(pointer:coarse)]:hidden");
    expect(screen.getByText(/Pinch to zoom and drag/).className).toContain("[@media(pointer:coarse)]:inline");
  });
});

describe("viewer helpers", () => {
  it("reads the page size the drawing states, in points", () => {
    expect(svgPageSize(SVG)).toEqual({ width: 792, height: 612 });
    expect(svgPageSize("<svg/>")).toBeNull();
  });

  it("states zoom against the printed size and keeps it within bounds", () => {
    expect(zoomPercent(PT)).toBe(100);
    expect(clampScale(100, 1)).toBeCloseTo(4 * PT);
    expect(clampScale(0, 1)).toBeCloseTo(0.25 * PT);
    expect(clampScale(0, 0.1)).toBeCloseTo(0.1);
  });
});
