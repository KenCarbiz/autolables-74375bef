import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ tenant: { id: "t1" }, currentStore: { id: "r1" } }) }));

import NationalPreview from "./NationalPreview";
import { AutospySourceProvider } from "@/components/autospy/AutospySource";
import { NO_CAPABILITIES } from "@/lib/autospy/contracts";

const invoke = vi.fn();

const at = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AutospySourceProvider value={{ caps: NO_CAPABILITIES, call: (op, body) => invoke(op, body) }}>
      <MemoryRouter initialEntries={[`/autospy-national-preview${path}`]}>
        <Routes>
          <Route path="/autospy-national-preview/*" element={<NationalPreview />} />
        </Routes>
      </MemoryRouter>
      </AutospySourceProvider>
    </QueryClientProvider>,
  );

describe("live national screens", () => {
  it("reads only the national_snapshot op and shows no demonstration data", async () => {
    invoke.mockResolvedValue({ snapshot: { oem: "INFINITI", rooftopId: "r1", rooftopName: "Harte INFINITI", watchlistActive: true, generatedAt: "2026-12-31T12:00:00.000Z" }, own: [], dealers: [{ id: "d1", name: "INFINITI of Norwood", distanceMiles: 95, lastRun: { status: "failed", reason: "refused_syndication_paused", completedAt: "2026-12-21T06:05:00.000Z" } }], observations: [] });
    at("/dashboard");
    expect(await screen.findByText(/No current competitor check\./)).toBeTruthy();
    expect(screen.queryByText(/Demonstration data\./)).toBeNull();
    expect(screen.queryByText("Demo data")).toBeNull();
    expect(screen.queryByText(/Synthetic snapshot/)).toBeNull();
    expect(screen.queryByText(/Example Dealer/)).toBeNull();
    expect(invoke.mock.calls.length).toBeGreaterThan(0);
    expect(invoke.mock.calls.every(([op]) => op === "national_snapshot")).toBe(true);
  });

  it("shows an error instead of fallback data when the read fails", async () => {
    invoke.mockRejectedValue(new Error("comparison_unavailable"));
    at("/dashboard");
    expect(await screen.findByText(/Live snapshot unavailable\./)).toBeTruthy();
    expect(screen.queryByText(/Example Dealer/)).toBeNull();
  });

  it("keeps synthetic-only screens out of live mode", async () => {
    invoke.mockReset();
    at("/decisions");
    expect(await screen.findByText(/Not connected to live data yet\./)).toBeTruthy();
    expect(screen.queryByText(/Example Dealer/)).toBeNull();
  });
});

describe("live competitor and supply screens", () => {
  it("lists the real competitor set with why each was not checked", async () => {
    invoke.mockResolvedValue({ snapshot: { oem: "INFINITI", rooftopId: "r1", rooftopName: "Harte INFINITI", watchlistActive: true, generatedAt: "2026-12-31T12:00:00.000Z" }, own: [], dealers: [{ id: "d1", name: "INFINITI of Norwood", distanceMiles: 95, lastRun: { status: "failed", reason: "refused_syndication_paused", completedAt: "2026-12-21T06:05:00.000Z" } }], observations: [] });
    at("/admin/competitors");
    expect(await screen.findByText("INFINITI of Norwood")).toBeTruthy();
    expect(screen.getByText(/paused by the MarketCheck launch control/)).toBeTruthy();
    expect(screen.queryByText(/Example Dealer/)).toBeNull();
  });
  it("counts supply from snapshot offers only", async () => {
    invoke.mockResolvedValue({ snapshot: { oem: "INFINITI", rooftopId: "r1", rooftopName: "Harte INFINITI", watchlistActive: true, generatedAt: "2026-12-31T12:00:00.000Z" }, own: [], dealers: [], observations: [] });
    at("/inventory/supply");
    await screen.findAllByText(/./);
    expect(screen.queryByText(/Example Dealer|Fixture offer rows/)).toBeNull();
  });
});
