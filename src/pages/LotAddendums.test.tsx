import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { LotRow } from "@/lib/lifecycle/lotAddendumRows";

const state = vi.hoisted(() => ({
  flag: true as boolean,
  role: "sales_manager" as string,
  rows: [] as LotRow[],
  openSheet: vi.fn(),
}));

vi.mock("@/contexts/DealerSettingsContext", () => ({ useDealerSettings: () => ({ settings: { lot_addendums_pilot: state.flag } }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock("@/hooks/useEntitlements", () => ({ useEntitlements: () => ({ member: { role: state.role } }) }));
vi.mock("@/lib/permissions/dealerRoleCapabilities", () => ({ hasDealerCapability: (role: string) => role !== "porter_no_print" }));
vi.mock("@/hooks/useLotAddendums", () => ({
  useLotAddendums: () => ({ rows: state.rows, rooftopId: "harte", rooftopName: "Harte INFINITI", loading: false, error: null, reload: vi.fn() }),
  useLotBatchPrint: () => ({ openSheet: state.openSheet, recordConfirmed: vi.fn(), abandon: vi.fn() }),
}));

import LotAddendums from "./LotAddendums";

const row = (id: string, stock: string, status: LotRow["candidate"]["status"], vin = `5N1DL1FS0TC${id.padStart(6, "0")}`): LotRow => ({
  candidate: { id, rooftopId: "harte", vehicleInstanceId: `i-${id}`, status, documentId: `d-${id}`, documentVersion: 1 },
  title: `2027 INFINITI QX60 ${id}`,
  detail: "New · Mineral Black",
  stock,
  vin,
  vinTail: `...${vin.slice(-6)}`,
});

const renderPage = () => render(<MemoryRouter><LotAddendums /></MemoryRouter>);

describe("Lot addendums inventory desk", () => {
  beforeEach(() => {
    state.flag = true;
    state.role = "sales_manager";
    state.openSheet.mockReset();
    state.rows = [row("1", "4664N", "ready"), row("2", "IL21982", "waiting_proof"), row("3", "4838N", "price_review"), row("4", "4705N", "ready")];
  });

  it("stays off unless the rooftop's pilot flag is on", () => {
    state.flag = false;
    renderPage();
    expect(screen.getByText(/not turned on for this dealership/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("finds an exact stock number first and keeps selection across a search change", () => {
    renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: /Select 4664N/ }));
    fireEvent.change(screen.getByRole("searchbox", { name: /Search stock/ }), { target: { value: "IL21982" } });
    const rows = within(screen.getByRole("table", { name: "Active inventory" })).getAllByRole("row");
    expect(rows).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: /Select IL21982/ }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(screen.getByText("1 ready · 1 need attention")).toBeInTheDocument();
  });

  it("reviews the selection with held vehicles explained and only the ready subset releasable", () => {
    renderPage();
    for (const s of ["4664N", "IL21982", "4838N"]) fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`Select ${s}`) }));
    fireEvent.click(screen.getByRole("button", { name: /Review 3 addendums/ }));
    const held = screen.getByRole("list", { name: "Held vehicles" });
    expect(within(held).getByText(/Verify the installation proof · Installer/)).toBeInTheDocument();
    expect(within(held).getByText(/Approve the product price · Sales manager/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print 1 addendum" })).toBeEnabled();
  });

  it("does not let a role without print permission release the batch", () => {
    state.role = "porter_no_print";
    renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: /Select 4664N/ }));
    fireEvent.click(screen.getByRole("button", { name: /Review 1 addendum/ }));
    const print = screen.getByRole("button", { name: "Print 1 addendum" });
    expect(print).toBeDisabled();
    fireEvent.click(print);
    expect(state.openSheet).not.toHaveBeenCalled();
  });

  it("pairs every status color with text", () => {
    renderPage();
    const table = within(screen.getByRole("table", { name: "Active inventory" }));
    expect(table.getAllByText("Ready to print").length).toBe(2);
    expect(table.getByText("Waiting on install proof")).toBeInTheDocument();
    expect(table.getByText("Needs price review")).toBeInTheDocument();
  });

  it("opens review with the stock list carried from Inventory and drops vehicles outside this rooftop", () => {
    render(<MemoryRouter initialEntries={["/lot-addendums?review=1,2,other-rooftop"]}><LotAddendums /></MemoryRouter>);
    expect(screen.getByRole("button", { name: /Back to inventory/ })).toBeInTheDocument();
    expect(screen.getAllByText(/4664N/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/IL21982/).length).toBeGreaterThan(0);
  });
});
