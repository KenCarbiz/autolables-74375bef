import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const call = vi.fn();
vi.mock("@/hooks/useAutospyCapabilities", () => ({ useAutospyCall: () => call }));
import AutospyOperations, { type OperationsStatus } from "./AutospyOperations";

const status: OperationsStatus = {
  generatedAt: "2026-12-31T12:00:00.000Z",
  controls: { globalReleaseEnabled: true, tenantStops: [], launch: { state: "not_ready", emergency_stop: false, baseline_non_syndication: true } },
  spending: { available: false },
  providers: { marketcheck: { calls: 20, ok: 0, refused: 20, failed: 0, costUsd: 0, lastAt: "2026-12-21T06:05:03Z", refusalReasons: { syndication_paused: 20 } } },
  collection: [{ dealerId: "mc-rooftop-138819", status: "failed", reason: "refused_syndication_paused", completedAt: "2026-12-21T06:05:03Z", rows: 0, latestObservationAt: "2026-12-14T01:39:29Z" }],
  vinEvidence: { registryRows: 0, storedDecodes: 391 },
  alerts: [],
  readErrors: 0,
};
const view = () => render(<QueryClientProvider client={new QueryClient()}><AutospyOperations /></QueryClientProvider>);

describe("AutoSpy operations panel", () => {
  it("shows refusals, stale data and no invented spending figure", async () => {
    call.mockResolvedValue(status);
    view();
    expect(await screen.findByText("not ready")).toBeTruthy();
    expect(screen.getByText("0 of 1")).toBeTruthy();
    expect(screen.getByText(/syndication paused \(20\)/)).toBeTruthy();
    expect(screen.getByText(/no request was sent/)).toBeTruthy();
    expect(screen.getByText(/No spending figure is shown in its place/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith("operator_operations_status", {});
  });

  it("requires a reason and sends a tenant-scoped stop", async () => {
    call.mockImplementation(async (op: string) => (op === "operator_operations_status" ? status : { ok: true }));
    view();
    const button = await screen.findByRole("button", { name: "Stop AutoSpy for Harte" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Emergency stop reason"), { target: { value: "drill" } });
    fireEvent.click(button);
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith("operator_release_stop", { scope: "tenant:3f0f97f5-4151-4e32-88ef-e2d6fc5a3142", enabled: false, reason: "drill" }));
  });
});
