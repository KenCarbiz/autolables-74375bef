import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import OperationsCommandCenter, { type CommandCenterSnapshot, type GetReadyBoard } from "./OperationsCommandCenter";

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

const BOARD: GetReadyBoard = {
  generated_at: "2026-12-06T21:00:00Z",
  departments: ["service", "detail", "vendor"],
  can_reassign: ["service", "detail", "vendor"],
  summary: { open: 2, overdue: 1, unassigned: 1, due_24h: 0, escalated: 1 },
  completed_30d: { detail: { completed: 4, on_time: 3, median_hours: 20.5 } },
  tasks: [
    { id: "k1", vin: "VIN0000000000000C", department: "service", ymm: "2022 INFINITI QX60", stock_number: "P123", owner_user_id: "u-tech",
      assignment_source: "auto", due_at: "2026-12-06T10:00:00Z", overdue: true, hours_left: -11, started_at: null, escalation_level: 1,
      reassigned_count: 0, mine: false, can_reassign: true },
    { id: "k2", vin: "VIN0000000000000D", department: "detail", ymm: null, stock_number: null, owner_user_id: null,
      assignment_source: "unassigned", due_at: "2026-12-09T10:00:00Z", overdue: false, hours_left: 61, started_at: null, escalation_level: 0,
      reassigned_count: 0, mine: false, can_reassign: false },
  ],
  assignable: [{ user_id: "u-tech", role: "technician" }, { user_id: "u-adv", role: "service_advisor" }],
};

const MEMBERS = [
  { user_id: "u-tech", email: "tech@store.test", role: "technician", accepted_at: "2026-01-01" },
  { user_id: "u-adv", email: "advisor@store.test", role: "service_advisor", accepted_at: "2026-01-01" },
];

const route = (board: unknown, reassign: { error: { message: string } | null } = { error: null }) =>
  rpc.mockImplementation((f: string) => {
    if (f === "command_center_snapshot") return Promise.resolve({ data: SNAP, error: null });
    if (f === "get_ready_task_board") return Promise.resolve(board);
    if (f === "list_tenant_members") return Promise.resolve({ data: MEMBERS, error: null });
    if (f === "get_ready_reassign_task") return Promise.resolve({ data: { ok: true }, ...reassign });
    if (f === "get_ready_hold_place") return Promise.resolve({ data: { ok: true }, error: null });
    return Promise.resolve({ data: null, error: { message: "unexpected" } });
  });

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

  it("shows Get Ready deadlines with owners, overdue first, and only lets permitted rows be reassigned", async () => {
    route({ data: BOARD, error: null });
    renderPage();
    await screen.findByText("Get Ready deadlines", { selector: "h2" });
    expect(rpc).toHaveBeenCalledWith("get_ready_task_board", { p_tenant: "t1" });
    expect(await screen.findByText("tech@store.test")).toBeTruthy();
    expect(screen.getByText("Overdue 11 h")).toBeTruthy();
    expect(screen.getByText("Due in 3 days")).toBeTruthy();
    expect(screen.getByText("To department managers")).toBeTruthy();
    const rows = screen.getAllByRole("row");
    const detailRow = rows.find((r) => within(r).queryByText("VIN0000000000000D"))!;
    expect(within(detailRow).getByText("Unassigned")).toBeTruthy();
    expect(within(detailRow).queryByRole("button")).toBeNull();
    expect(screen.getByText(/Detail 4 done, 3 on time, median 20.5 h/)).toBeTruthy();
  });

  it("requires a reason, then reassigns through the server and reports refusals", async () => {
    route({ data: BOARD, error: null });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Reassign" }));
    fireEvent.change(screen.getByLabelText("New owner"), { target: { value: "u-adv" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/at least 10 characters/);
    expect(rpc).not.toHaveBeenCalledWith("get_ready_reassign_task", expect.anything());
    fireEvent.change(screen.getByLabelText("Reason (kept in the task history)"), { target: { value: "Advisor out sick today" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("get_ready_reassign_task", { p_task_id: "k1", p_user_id: "u-adv", p_reason: "Advisor out sick today" }));
    await vi.waitFor(() => expect(screen.queryByLabelText("New owner")).toBeNull());

    route({ data: BOARD, error: null }, { error: { message: "not_authorized" } });
    fireEvent.click(screen.getByRole("button", { name: "Reassign" }));
    fireEvent.change(screen.getByLabelText("Reason (kept in the task history)"), { target: { value: "Moving it back again" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Only a manager of this department can reassign it.");
  });

  it("shows holds, waiting detail and the manager exceptions, and places a documented hold", async () => {
    const board: GetReadyBoard = {
      ...BOARD,
      summary: { ...BOARD.summary, on_hold: 1, waiting: 1 },
      tasks: [
        { ...BOARD.tasks[0], id: "k3", vin: "VIN0000000000000E", department: "approval", clock_basis: "business", overdue: false, hours_left: 3, can_hold: true },
        { ...BOARD.tasks[1], id: "k4", vin: "VIN0000000000000F", waiting_on: "service_release", can_hold: true },
        { ...BOARD.tasks[1], id: "k5", vin: "VIN0000000000000G", department: "vendor", can_hold: true,
          hold: { kind: "parts", reason: "Bumper cover on order", expected_by: "2026-12-10T22:00:00Z", placed_at: "2026-12-06T20:00:00Z" } },
      ],
      exceptions: [{ task_id: "k5", vin: "VIN0000000000000G", department: "vendor", ymm: null, kind: "hold_past_expected", since: "2026-12-05T00:00:00Z" }],
    };
    route({ data: board, error: null });
    renderPage();
    expect(await screen.findByText("Due in 3 h (business hours)")).toBeTruthy();
    expect(screen.getByText("Starts when service releases the car")).toBeTruthy();
    expect(screen.getByText(/On hold: Parts, expected/)).toBeTruthy();
    expect(screen.getByText("Bumper cover on order")).toBeTruthy();
    expect(screen.getByText("Needs a manager (1)")).toBeTruthy();
    expect(screen.getByText("Hold past its expected date")).toBeTruthy();
    expect(screen.getByText("Manager approval")).toBeTruthy();
    const waitingRow = screen.getAllByRole("row").find((r) => within(r).queryByText("VIN0000000000000F"))!;
    expect(within(waitingRow).queryByRole("button", { name: "Hold" })).toBeNull();
    expect(screen.getByRole("button", { name: "Release hold" })).toBeTruthy();

    const approvalRow = screen.getAllByRole("row").find((r) => within(r).queryByText("VIN0000000000000E"))!;
    fireEvent.click(within(approvalRow).getByRole("button", { name: "Hold" }));
    fireEvent.change(screen.getByLabelText("What are we waiting for"), { target: { value: "Pads ordered from the warehouse" } });
    fireEvent.click(screen.getByRole("button", { name: "Place hold" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/expected date/);
    expect(rpc).not.toHaveBeenCalledWith("get_ready_hold_place", expect.anything());
    fireEvent.change(screen.getByLabelText("Expected"), { target: { value: "2026-12-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Place hold" }));
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith("get_ready_hold_place", expect.objectContaining({
      p_task_id: "k3", p_kind: "parts", p_reason: "Pads ordered from the warehouse" })));
  });

  it("says the deadlines could not load instead of showing counts", async () => {
    route({ data: null, error: { message: "boom" } });
    renderPage();
    expect(await screen.findByText(/Get Ready deadlines could not be loaded/)).toBeTruthy();
    expect(screen.queryByText("Overdue")).toBeNull();
  });
});
