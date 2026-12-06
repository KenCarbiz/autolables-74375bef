import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import OperationsCommandCenter, { type CommandCenterSnapshot } from "./OperationsCommandCenter";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ tenant: { id: "t1" } }) }));
vi.mock("@/components/Seo", () => ({ default: () => null }));

const SNAP: CommandCenterSnapshot = {
  generated_at: "2026-12-06T21:00:00Z",
  departments: ["detail", "finance"],
  kpis: { inventory: null, get_ready: null, awaiting_approval: null, safety_pending: null, detail_pending: 2, installation_proof: 1, consent_pending: 0, delivery_ready: 3 },
  queues: [
    { vin: "VIN0000000000000B", vehicle_id: "v2", state: "DETAIL_PENDING", department: "detail", changed_at: "2026-12-03T00:00:00Z", age_hours: 80, gate_reason: null },
  ],
  exceptions: {
    price_mismatch: [{ addendum_id: "a1", vin: "VIN0000000000000A", detail: "Agreed price is above the advertised price" }],
    installation_evidence_missing: [],
    reconsent_required: [],
    feed_conflicts: null,
  },
};

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><OperationsCommandCenter /></MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => rpc.mockReset());

describe("Command Center page", () => {
  it("asks the server for this store and shows only what the server returns", async () => {
    rpc.mockResolvedValue({ data: SNAP, error: null });
    renderPage();
    await screen.findByText("Department queues");
    expect(rpc).toHaveBeenCalledWith("command_center_snapshot", { p_tenant: "t1" });
    expect(screen.getAllByText("Not your department").length).toBeGreaterThanOrEqual(5);
    expect(screen.queryByText("0", { exact: true })).not.toBeNull();
    const price = screen.getByText("Advertised price mismatch").closest("section, div")!;
    expect(within(price.parentElement as HTMLElement).getByText("1 open")).toBeTruthy();
    expect(screen.getByText("Start the detail")).toBeTruthy();
    expect(screen.getByText("3 days")).toBeTruthy();
  });

  it("shows an error instead of numbers when the read fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "not_a_member" } });
    renderPage();
    expect(await screen.findByText("The Command Center could not be loaded.")).toBeTruthy();
    expect(screen.queryByText("Detail pending")).toBeNull();
  });
});
