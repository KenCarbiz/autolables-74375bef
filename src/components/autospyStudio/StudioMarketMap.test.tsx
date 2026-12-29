import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioMarketMap } from "./StudioMarketMap";

const fake = vi.hoisted(() => ({
  load: vi.fn(),
  markerClicks: new Map<string, () => void>(),
  icons: new Map<string, { url: string }>(),
}));
vi.mock("@/components/autospy/googleMaps", () => ({
  mapsConfigured: () => true,
  loadGoogleMaps: fake.load,
  MAPS_AUTH_FAILED: "test-map-auth-failed",
}));

const maps = {
  Map: class { fitBounds() {} },
  Marker: class {
    constructor(private opts: { title: string }) {}
    setIcon(icon: { url: string }) { fake.icons.set(this.opts.title, icon); }
    setZIndex() {}
    setMap() {}
    addListener(_event: string, callback: () => void) { fake.markerClicks.set(this.opts.title, callback); }
  },
  Circle: class { setMap() {} getBounds() { return null; } },
  LatLngBounds: class { extend() { return this; } },
  Point: class {},
  Size: class {},
};
const props = {
  center: { lat: 41, lng: -73, name: "Target dealer" },
  points: [{ id: "a", name: "Rival A", lat: 41.1, lng: -73.1, number: 1, distanceMiles: 10, selected: true }],
  radiusMiles: 15,
  label: "Regional dealers",
};

describe("StudioMarketMap", () => {
  it("draws the geographic map with the list number and the current selection handler", async () => {
    fake.load.mockResolvedValueOnce(maps);
    const previous = vi.fn();
    const current = vi.fn();
    const mounted = render(<StudioMarketMap {...props} onToggle={previous} />);
    const key = "Rival A, 10 miles";
    await waitFor(() => expect(fake.markerClicks.get(key)).toBeDefined());
    expect(decodeURIComponent(fake.icons.get(key)!.url)).toContain(">1</text>");
    expect(screen.getByText("15-mile radius")).toBeTruthy();
    mounted.rerender(<StudioMarketMap {...props} onToggle={current} />);
    act(() => fake.markerClicks.get(key)!());
    expect(current).toHaveBeenCalledWith("a");
    expect(previous).not.toHaveBeenCalled();
  });

  it("keeps the numbered schematic interactive when geographic tiles fail to load", async () => {
    fake.load.mockRejectedValueOnce(new Error("unavailable"));
    const toggle = vi.fn();
    render(<StudioMarketMap {...props} onToggle={toggle} />);
    await screen.findByRole("img", { name: "Schematic map: Regional dealers" });
    fireEvent.click(screen.getByRole("button", { name: "Remove Rival A" }));
    expect(toggle).toHaveBeenCalledWith("a");
  });

  it("labels non-sample fallback as approximate instead of claiming sample data", async () => {
    fake.load.mockRejectedValueOnce(new Error("unavailable"));
    render(<StudioMarketMap {...props} sample={false} />);
    await screen.findByRole("img", { name: "Schematic map: Regional dealers" });
    expect(screen.getByText(/Approximate relative positions/)).toBeTruthy();
    expect(screen.queryByText(/Positions and distances are sample values/)).toBeNull();
  });
});
