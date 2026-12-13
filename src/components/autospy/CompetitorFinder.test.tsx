import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AutospySourceProvider } from "./AutospySource";
import { FIXTURE_CAPS, fixtureCall } from "@/pages/autospy/fixtures";
import { CompetitorFinder, type Picked } from "./CompetitorFinder";

const markers: { opts: Record<string, unknown>; icon: unknown; click?: () => void; map: unknown }[] = [];
const fakeMaps = {
  Map: class { fitBounds() {} setCenter() {} getZoom() { return 9; } setZoom() {} panTo() {} },
  Marker: class {
    rec: (typeof markers)[number];
    constructor(opts: Record<string, unknown>) { this.rec = { opts, icon: opts.icon, map: opts.map }; markers.push(this.rec); }
    setMap(m: unknown) { this.rec.map = m; }
    setIcon(i: unknown) { this.rec.icon = i; }
    setZIndex() {}
    addListener(_e: string, fn: () => void) { this.rec.click = fn; return { remove() {} }; }
  },
  Circle: class { setMap() {} getBounds() { return null; } },
  LatLngBounds: class { extend() { return this; } union() { return this; } },
  Size: class { constructor(public w: number, public h: number) {} },
  Point: class { constructor(public x: number, public y: number) {} },
};
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ tenant: { id: "t1", name: "Example" }, currentStore: null }) }));
vi.mock("./googleMaps", () => ({
  mapsConfigured: () => true,
  loadGoogleMaps: () => Promise.resolve(fakeMaps),
  MAPS_AUTH_FAILED: "x",
}));

function Harness({ calls }: { calls: string[] }) {
  const [picked, setPicked] = useState<Map<string, Picked>>(new Map([["dir-example-a", { name: "Example INFINITI A", franchises: ["INFINITI"], distanceMiles: 12, coverage: "available", place: null }], ["gone", { name: "Old Pick", franchises: ["INFINITI"], distanceMiles: null, coverage: "available", place: null }]]));
  return (
    <CompetitorFinder oems={["INFINITI"]} oem="INFINITI" onOem={() => {}} storeName="Example" picked={picked} setPicked={(fn) => setPicked(fn)}
      initial={{ origin: "dealership", radiusMiles: 50, sort: "distance" }} onSearch={(s) => calls.push(JSON.stringify(s))} footer={<span>footer</span>} />
  );
}
function mount() {
  const calls: string[] = [];
  const call = vi.fn(async (op: string, body: Record<string, unknown>) => fixtureCall(op, body));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AutospySourceProvider value={{ caps: FIXTURE_CAPS, call }}><Harness calls={calls} /></AutospySourceProvider>
    </QueryClientProvider>,
  );
  return { call, calls };
}

describe("CompetitorFinder", () => {
  it("keeps list, chips, count and markers in step", async () => {
    markers.length = 0;
    mount();
    await screen.findByText("4 dealerships found");
    const watch = screen.getByRole("region", { name: "Your watchlist" });
    expect(within(watch).getByText("2 selected")).toBeTruthy();
    expect(within(watch).getByText(/Outside current search/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Add Example INFINITI B" }));
    expect(within(watch).getByText("3 selected")).toBeTruthy();
    expect(screen.getByText("3 selected competitors")).toBeTruthy();
    fireEvent.click(within(watch).getByRole("button", { name: "Remove Example INFINITI B" }));
    expect((screen.getByRole("checkbox", { name: "Add Example INFINITI B" }) as HTMLInputElement).checked).toBe(false);
    await act(async () => { await Promise.resolve(); });
    const b = markers.find((m) => String(m.opts.title).startsWith("Example INFINITI B"));
    expect(b).toBeTruthy();
    const a = markers.find((m) => String(m.opts.title).startsWith("Example INFINITI A"));
    expect(String((a!.icon as { url: string }).url)).toMatch(/selected/);
  });

  it("opens the dealer card from a marker without selecting, then adds from the card", async () => {
    markers.length = 0;
    mount();
    await screen.findByText("4 dealerships found");
    await act(async () => { await Promise.resolve(); });
    const c = markers.find((m) => String(m.opts.title).startsWith("Example INFINITI C"))!;
    act(() => c.click!());
    const card = screen.getByRole("dialog", { name: "Example INFINITI C" });
    expect(within(card).getByText(/300 Example Avenue/)).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Add Example INFINITI C" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(card).getByRole("button", { name: /Add competitor/ }));
    expect((screen.getByRole("checkbox", { name: "Remove Example INFINITI C" }) as HTMLInputElement).checked).toBe(true);
    expect(within(card).getByRole("button", { name: /Remove competitor/ })).toBeTruthy();
    expect(String((c.icon as { url: string }).url)).toMatch(/selected/);
  });

  it("validates ZIP and custom radius before searching, and never clears picks", async () => {
    const { call, calls } = mount();
    await screen.findByText("4 dealerships found");
    const before = call.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Search from"), { target: { value: "zip" } });
    fireEvent.change(screen.getByLabelText("ZIP code"), { target: { value: "061" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText("Enter a 5-digit ZIP code.")).toBeTruthy();
    expect(call.mock.calls.length).toBe(before);
    fireEvent.change(screen.getByLabelText("ZIP code"), { target: { value: "06103" } });
    fireEvent.change(screen.getByLabelText("Radius (miles)"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText(/Custom radius/), { target: { value: "501" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText(/Enter whole miles from 1 to 500/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Custom radius/), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(calls.at(-1)).toBe(JSON.stringify({ origin: "zip", zip: "06103", radiusMiles: 500, sort: "distance" }));
    expect(screen.getByText("2 selected")).toBeTruthy();
  });
});
