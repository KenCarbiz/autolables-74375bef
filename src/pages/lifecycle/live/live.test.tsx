import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { LotRow } from "@/lib/lifecycle/lotAddendumRows";
import { okRead, type JourneyFacts } from "@/lib/lifecycle/readModels/journeyFacts";

const state = vi.hoisted(() => ({
  flag: true as boolean,
  role: "sales_manager" as string,
  rows: [] as LotRow[],
  journey: { status: "loading" } as Record<string, unknown>,
  journeyArgs: [] as unknown[],
  navigate: vi.fn(),
}));

vi.mock("@/contexts/DealerSettingsContext", () => ({ useDealerSettings: () => ({ settings: { lot_addendums_pilot: state.flag } }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock("@/hooks/useEntitlements", () => ({ useEntitlements: () => ({ member: { role: state.role } }) }));
vi.mock("@/hooks/useLotAddendums", () => ({
  useLotAddendums: () => ({ rows: state.rows, rooftopId: "roof", rooftopName: "Synthetic INFINITI", loading: false, error: null, reload: vi.fn() }),
}));
vi.mock("@/hooks/lifecycle/useVehicleJourney", () => ({
  useVehicleJourney: (...args: unknown[]) => {
    state.journeyArgs = args;
    return { ...state.journey, reload: vi.fn() };
  },
}));
vi.mock("react-router-dom", async (orig) => ({ ...(await orig<typeof import("react-router-dom")>()), useNavigate: () => state.navigate }));

import ShowroomDesk from "./ShowroomDesk";
import VehicleJourney from "./VehicleJourney";

const lot = (id: string, status: LotRow["candidate"]["status"]): LotRow => ({
  candidate: { id, rooftopId: "roof", vehicleInstanceId: `i-${id}`, status, documentId: `d-${id}`, documentVersion: 1 },
  title: `2027 INFINITI ${id}`,
  detail: "New",
  stock: id,
  vin: `5N1DL1FS0RC${id.padStart(6, "0")}`,
  vinTail: `...${id}`,
});

const facts = (): JourneyFacts => ({
  now: "2026-12-16T18:08:00Z",
  timeZone: "America/New_York",
  rooftopName: "Synthetic INFINITI",
  listing: { id: "veh-1", vin: "5N1DL1FS0RC330815", ymm: "2027 INFINITI QX60", trim: "SPORT", condition: "new", stock: "T100N", createdAt: null, publishedAt: null, status: null },
  lifecycle: okRead({ state: "AWAITING_MANAGER_AUTHORIZATION", stateChangedAt: "2026-12-16T13:37:00Z", authorizedAt: null, gateReason: null, retailReadyAt: null }),
  instance: okRead({ id: "inst", acquiredAt: "2026-12-16T13:12:00Z", openedReason: null, createdAt: null }),
  ingest: okRead([]), tasks: okRead([]), holds: okRead([]), dispatches: okRead([]), proofs: okRead([]), documents: okRead([]),
  replacement: okRead(null), clearance: okRead(null), deal: okRead(null), deliveryTarget: okRead(null),
});

const journey = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/lifecycle/vehicle/:vehicleId" element={<VehicleJourney />} />
        <Route path="/lifecycle/vehicle/:vehicleId/:step" element={<VehicleJourney />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  state.flag = true;
  state.role = "sales_manager";
  state.navigate.mockReset();
  state.journey = { status: "ready", facts: facts() };
  state.rows = [lot("A1", "ready"), lot("A2", "ready"), lot("A3", "ready"), lot("B1", "waiting_proof"), lot("B2", "price_review"), lot("C1", "unknown")];
  sessionStorage.clear();
});

describe("vehicle journey route", () => {
  it("stays off unless the dealership pilot is on, and loads nothing", () => {
    state.flag = false;
    journey("/lifecycle/vehicle/veh-1");
    expect(screen.getByText(/not turned on for this dealership/)).toBeTruthy();
    expect(state.journeyArgs[0]).toBeUndefined();
  });

  it("refuses a role without inventory access before reading anything", () => {
    state.role = "biller";
    journey("/lifecycle/vehicle/veh-1");
    expect(screen.getByText(/cannot view inventory/)).toBeTruthy();
    expect(state.journeyArgs[0]).toBeUndefined();
  });

  it("opens the vehicle's current step and follows the handoff to the existing workflow", () => {
    journey("/lifecycle/vehicle/veh-1");
    expect(screen.getByRole("heading", { level: 1, name: "Authorize Get Ready" })).toBeTruthy();
    const steps = within(screen.getByRole("list", { name: "Vehicle journey" })).getAllByRole("listitem");
    expect(steps[1].getAttribute("aria-current")).toBe("step");
    fireEvent.click(screen.getByRole("button", { name: "Open Get Ready Command" }));
    expect(state.navigate).toHaveBeenCalledWith("/get-ready-command/veh-1");
  });

  it("deep-links to another step through the phase stepper", () => {
    journey("/lifecycle/vehicle/veh-1/get-ready");
    expect(screen.getByRole("heading", { level: 1, name: "Get Ready work in progress" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Intake/ }));
    expect(state.navigate).toHaveBeenCalledWith("/lifecycle/vehicle/veh-1/intake");
  });

  it("explains a blocked handoff instead of offering an inert button", () => {
    journey("/lifecycle/vehicle/veh-1/print");
    const cta = screen.getByRole("button", { name: "Open Print Center" }) as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
    expect(screen.getByText("No approved addendum exists yet.")).toBeTruthy();
    fireEvent.click(cta);
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("does not request or show deal data for a role without deal access", () => {
    state.role = "service_manager";
    state.journey = { status: "ready", facts: { ...facts(), deal: "not_permitted" } };
    journey("/lifecycle/vehicle/veh-1/delivery");
    expect(state.journeyArgs[1]).toEqual({ canViewDeals: false });
    expect(screen.getByText(/cannot view deals/)).toBeTruthy();
  });

  it("shows a vehicle outside the rooftop as not found", () => {
    state.journey = { status: "not_found" };
    journey("/lifecycle/vehicle/other-roof");
    expect(screen.getByText(/not in your rooftop's active inventory/)).toBeTruthy();
  });
});

describe("showroom desk", () => {
  const renderDesk = () => render(<MemoryRouter><ShowroomDesk /></MemoryRouter>);

  it("metrics follow the selection and agree with the rows", () => {
    renderDesk();
    const metric = (label: string) => screen.getByText(label).closest("div")?.parentElement?.querySelector("b")?.textContent;
    expect(metric("Waiting on proof")).toBe("0");
    for (const id of ["A1", "A2", "A3", "B1", "B2", "C1"]) fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`Select ${id} `) }));
    expect(metric("Waiting on proof")).toBe("1");
    expect(metric("Price review")).toBe("1");
    expect(screen.getByText("3 ready \u00B7 3 need attention")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Select A1 / }));
    expect(screen.getByText("2 ready \u00B7 3 need attention")).toBeTruthy();
  });

  it("selection survives a search that hides selected rows", () => {
    renderDesk();
    fireEvent.click(screen.getByRole("checkbox", { name: /Select A1 / }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "B2" } });
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Select A1 / })).toBeNull();
  });

  it("is off when the pilot is off", () => {
    state.flag = false;
    renderDesk();
    expect(screen.getByText(/not turned on/)).toBeTruthy();
  });
});
