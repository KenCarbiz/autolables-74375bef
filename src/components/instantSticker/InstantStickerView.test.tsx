import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import InstantStickerView, { type InstantStickerViewProps } from "./InstantStickerView";
import { createReuseStore } from "@/lib/instantSticker/sessionReuse";
import { FIXTURE_SCENARIOS, fixtureBackend, READY_VIN, SCENARIO_VINS, type FixtureBackendOptions } from "@/lib/instantSticker/fixtures/backend";

const ME = { userId: "u1", tenantId: "00000000-0000-4000-8000-000000000001" };

const mount = (over: Partial<InstantStickerViewProps> = {}, opts: FixtureBackendOptions = {}) => {
  const backend = fixtureBackend(opts);
  const reuse = createReuseStore({ storage: null });
  const onTiming = vi.fn();
  render(
    <MemoryRouter>
      <InstantStickerView
        access={{ denial: null }}
        identity={ME}
        inventory={backend.inventory}
        instantVin={backend.instantVin}
        reuse={reuse}
        canPrint
        liveLookups
        scenarios={FIXTURE_SCENARIOS}
        onTiming={onTiming}
        {...over}
      />
    </MemoryRouter>,
  );
  const type = (value: string) => fireEvent.change(screen.getByLabelText("VIN or stock number"), { target: { value } });
  return { ...backend, reuse, onTiming, type };
};

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
});
afterEach(() => vi.unstubAllGlobals());

describe("InstantStickerView", () => {
  it("shows the vehicle skeleton at once, then the server's drawing, and times it", async () => {
    const t = mount({}, { delays: { inventory: 5, lookup: 30 } });
    t.type(READY_VIN);
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(screen.getByText(READY_VIN, { selector: ".font-mono" })).toBeInTheDocument();
    const img = await screen.findByRole("img", { name: /Reconstructed factory build report for 2026 INFINITI QX60 Luxe/ });
    expect(screen.getByText("Complete")).toBeInTheDocument();
    expect(screen.getAllByText("Sample data")).toHaveLength(2);
    fireEvent.load(img);
    expect(t.onTiming).toHaveBeenCalledWith(expect.objectContaining({ vin: READY_VIN, via: "lookup" }));
    expect(screen.getByTestId("instant-sticker-timing")).toHaveTextContent(/Sticker on screen .* after the scan/);
    expect(screen.getByText(/^neovin:[0-9a-f]{12}$/)).toBeInTheDocument();
    expect(screen.getByText("EPA live:fueleconomy.gov")).toBeInTheDocument();
  });

  it("shows a rescan from the session, with no second lookup", async () => {
    const t = mount();
    t.type(READY_VIN);
    await screen.findByRole("img", { name: /QX60/ });
    t.type("");
    t.type(READY_VIN);
    await screen.findByText("Kept for this session");
    expect(t.calls).toMatchObject({ inventory: 2, lookup: 1, render: 0 });
    expect(screen.getByTestId("instant-sticker-timing")).toHaveTextContent("No lookup: shown from this session.");
  });

  it("downloads the PDF through render mode", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { created.push(b); return "blob:fixture"; }, revokeObjectURL: () => {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const t = mount();
    t.type(READY_VIN);
    await screen.findByRole("img", { name: /QX60/ });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(t.calls.bodies.at(-1)).toMatchObject({ mode: "render", want: "pdf" });
    expect(created.some((b) => b.type === "application/pdf")).toBe(true);
    expect(t.calls.lookup).toBe(1);
  });

  it("offers no print, download or share to a role that may only view", async () => {
    const t = mount({ canPrint: false });
    t.type(READY_VIN);
    await screen.findByRole("img", { name: /QX60/ });
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    expect(screen.getByText(/can view this sticker but cannot print/)).toBeInTheDocument();
  });

  it.each([
    [SCENARIO_VINS.disabled, "Instant VIN is not switched on for this rooftop"],
    [SCENARIO_VINS.budget, "The lookup allowance is used up"],
    [SCENARIO_VINS.duplicate, "This VIN was looked up recently"],
    [SCENARIO_VINS.inFlight, "This VIN is being looked up right now"],
    [SCENARIO_VINS.emergencyStop, "Instant VIN lookups are stopped"],
    [SCENARIO_VINS.unsupported, "No build data for this VIN"],
    [SCENARIO_VINS.timeout, "The VIN lookup did not finish"],
    [SCENARIO_VINS.network, "instant-vin could not be reached"],
    [SCENARIO_VINS.contractMismatch, "instant-vin answered in a form this screen does not read"],
    [SCENARIO_VINS.serverMatch, "This VIN is in your inventory"],
    [SCENARIO_VINS.inStock, "This vehicle is already in inventory"],
    ["5N1DL1FS5TC000017", "That is not a valid VIN"],
  ])("explains %s plainly", async (vin, title) => {
    mount();
    fireEvent.change(screen.getByLabelText("VIN or stock number"), { target: { value: vin } });
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it("gives the duplicate refusal its retry time", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Looked up recently/ }));
    const note = (await screen.findByText("This VIN was looked up recently")).closest("[role='status']") as HTMLElement;
    expect(within(note).getByText(/looked up again at \d{1,2}:\d{2} [AP]M, in about 43 minutes/)).toBeInTheDocument();
  });

  it("cancels a slow lookup", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Slow lookup/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    // The whole view mounts here; under a parallel full run it can pass the 5s default on a loaded machine.
  }, 15_000);
});
