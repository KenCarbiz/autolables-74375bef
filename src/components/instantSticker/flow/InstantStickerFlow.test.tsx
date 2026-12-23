import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import InstantStickerFlow, { type InstantStickerFlowProps } from "./InstantStickerFlow";
import { useScanStore } from "./useScanStore";
import { createReuseStore } from "@/lib/instantSticker/sessionReuse";
import { createPageRegistry } from "@/lib/instantSticker/flow";
import { STORE_PREFERENCE_PREFIX, storeIdOf, storePreference, type StorePort, type StorePreference } from "@/lib/instantSticker/store";
import {
  DEFERRED_VIN, FIXTURE_STORES, FLOW_SCENARIOS, fixtureBackend, LEDGER_VIN, NO_BUILD_VIN, READY_VIN, SCENARIO_VINS, type FixtureBackendOptions,
} from "@/lib/instantSticker/fixtures/backend";

vi.mock("@/components/scan/VinBarcodeScanner", () => ({
  VIN_BARCODE_FORMATS: ["code_39"],
  default: ({ onDetected }: { onDetected: (v: string, via?: string) => void }) => (
    <button type="button" onClick={() => onDetected(READY_VIN, "barcode")}>Fake barcode read</button>
  ),
}));

const [STORE_A, STORE_B, STORE_C] = FIXTURE_STORES;
const ME = { userId: "u1", tenantId: "00000000-0000-4000-8000-000000000001", storeId: STORE_A.id };

// The whole screen renders in jsdom here; give it room on a loaded machine.
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const mount = (over: Partial<InstantStickerFlowProps> = {}, opts: FixtureBackendOptions = {}) => {
  const backend = fixtureBackend(opts);
  const store = createReuseStore({ storage: null });
  const registry = createPageRegistry();
  const onTiming = vi.fn();
  const output = { print: vi.fn().mockResolvedValue({ ok: true, via: "frame" }), share: vi.fn().mockResolvedValue({ ok: true, via: "share" }), canShareFiles: () => true };
  const props: InstantStickerFlowProps = {
    access: { denial: null }, identity: ME, inventory: backend.inventory, instantVin: backend.instantVin, store, registry,
    canPrint: true, canRepurchase: true, liveLookups: true, scenarios: FLOW_SCENARIOS, onTiming, output, ...over,
  };
  const view = render(<MemoryRouter><InstantStickerFlow {...props} /></MemoryRouter>);
  const type = (value: string) => fireEvent.change(screen.getByLabelText("VIN or stock number"), { target: { value } });
  const rerender = (p: Partial<InstantStickerFlowProps>) => view.rerender(<MemoryRouter><InstantStickerFlow {...props} {...p} /></MemoryRouter>);
  return { ...backend, store, registry, onTiming, output, type, rerender };
};

const sticker = (name: RegExp) => screen.findByRole("img", { name });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe("InstantStickerFlow progressive paint", () => {
  it("shows the VIN's own facts and a frame of the sticker's size at once, then the drawing in the same frame", async () => {
    const t = mount({}, { delays: { inventory: 20, lookup: 40 } });
    t.type(READY_VIN);
    const facts = screen.getByTestId("vin-facts");
    expect(within(facts).getByText("2026")).toBeInTheDocument();
    expect(within(facts).getByText(/Nissan/)).toBeInTheDocument();
    expect(within(facts).getByText("Verified")).toBeInTheDocument();
    const standIn = document.querySelector("[data-sticker-frame='stand-in'] [data-product-surface='document']") as HTMLElement;
    expect(Number.parseFloat(standIn.style.width) / Number.parseFloat(standIn.style.height)).toBeCloseTo(792 / 612, 6);
    const frame = standIn.closest("section")!;
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeDisabled();
    expect(t.calls.lookup).toBe(0);
    const img = await sticker(/Reconstructed factory build report for 2026 INFINITI QX60 Luxe/);
    expect(document.querySelector("[data-sticker-frame='stand-in']")).toBeNull();
    // The drawing lands in the same viewer element the stand-in was, and paints with no fade (PERF-6).
    expect(img.closest("section")).toBe(frame);
    expect(img.className).not.toMatch(/transition|opacity/);
    fireEvent.load(img);
    expect(t.onTiming).toHaveBeenCalledWith(expect.objectContaining({ vin: READY_VIN, via: "lookup", event: "preview_paint" }));
    expect(screen.getByTestId("instant-sticker-timing")).toHaveTextContent(/Sticker on screen .* after the VIN was accepted/);
    expect(t.calls.bodies).toEqual([expect.objectContaining({ vin: READY_VIN, want: "preview", request_id: expect.any(String) })]);
  });

  it("brings the sticker's frame into view as soon as a barcode is read on a phone (PERF-4)", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Fake barcode read" }));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "auto" });
    expect(document.querySelector("[data-sticker-frame='stand-in']")).not.toBeNull();
    await sticker(/QX60/);
  });

  it("brings the sticker up for a typed VIN once the keystroke has settled, not inside it (PERF2-6)", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    try {
      // The result sits far below the fold, as it does under the entry card on a phone.
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return { top: this.getAttribute("data-testid") === "instant-sticker-result" ? 2000 : 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      });
      const t = mount({}, { delays: { lookup: 40 } });
      t.type(READY_VIN);
      // Inside the keystroke nothing is scrolled: the browser's own caret reveal would undo it.
      expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
      expect(frames).toHaveLength(1);
      act(() => { frames.shift()!(0); });
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "auto" });
      // One more look a frame later, in case something moved it back.
      act(() => { frames.shift()!(0); });
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2);
      await sticker(/QX60/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gives up the on-screen keyboard on a touch screen when a typed VIN starts its scan, and keeps the field focused with a mouse", async () => {
    const coarse = (matches: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query === "(pointer: coarse)", media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      coarse(true);
      const t = mount();
      const field = screen.getByLabelText("VIN or stock number");
      field.focus();
      t.type(READY_VIN);
      expect(document.activeElement).not.toBe(field);
      await sticker(/QX60/);
      coarse(false);
      field.focus();
      t.type("");
      t.type(DEFERRED_VIN);
      expect(document.activeElement).toBe(field);
      await sticker(/QX60/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("paints a VIN it already holds at once, while inventory is still being read (PERF2-5)", async () => {
    const t = mount({}, { delays: { inventory: 150 } });
    t.type(READY_VIN);
    await sticker(/QX60/);
    t.type("");
    t.type(READY_VIN);
    // In the same turn as the keystroke: the sticker, and the inventory check still under way.
    expect(screen.getByRole("img", { name: /QX60/ })).toBeInTheDocument();
    expect(screen.getByText("Kept for this session")).toBeInTheDocument();
    expect(screen.getByTestId("instant-sticker-timing")).toHaveTextContent("Inventory check still running.");
    expect(t.calls.inventory).toBe(2);
    await waitFor(() => expect(screen.getByTestId("instant-sticker-timing")).toHaveTextContent(/Inventory check (under 1|\d+) ms\./));
    expect(screen.getByRole("img", { name: /QX60/ })).toBeInTheDocument();
    expect(t.calls.lookup).toBe(1);
  });

  it("draws no detail stand-in where it would be pushed down when the answer lands (UI2-02)", async () => {
    const t = mount({}, { delays: { lookup: 60 } });
    t.type(READY_VIN);
    await waitFor(() => expect(t.calls.lookup).toBe(1));
    const standIn = document.querySelector("[data-testid='instant-sticker-result'] [aria-hidden='true'].space-y-4")!;
    expect(standIn).not.toBeNull();
    // Only at xl and up, where the details have their own column beside the card.
    expect(standIn.parentElement!.className).toContain("max-xl:hidden");
    await sticker(/QX60/);
  });

  it("keeps the vehicle's name on its own line on a phone, with the chips beside the VIN (UI2-06)", async () => {
    const t = mount({}, { delays: { lookup: 40 } });
    t.type(READY_VIN);
    // While the scan runs: the row is already held at the chips' height, so the frame does not move when they appear.
    const waiting = document.getElementById("instant-sticker-result-title")!.closest("header")!;
    expect(waiting.querySelector("p > span")!.className).toContain("max-sm:min-h-[24px]");
    expect(waiting.querySelector("button")).toHaveTextContent("Cancel");
    expect(document.querySelector("[data-result-chips]")).toBeNull();
    await sticker(/QX60/);
    const title = document.getElementById("instant-sticker-result-title")!;
    const vinRow = title.closest("header")!.querySelector("p > span")!;
    const phone = document.querySelector("[data-result-chips='phone']")!;
    const wide = document.querySelector("[data-result-chips='wide']")!;
    expect(vinRow.className).toContain("max-sm:min-h-[24px]");
    expect(vinRow.contains(phone)).toBe(true);
    expect(phone.className).toContain("sm:hidden");
    expect(wide.className).toContain("max-sm:hidden");
    // One chip only: a second would wrap under the VIN at phone width and push the sticker down.
    expect(phone).toHaveTextContent(/^Complete$/);
    expect(wide).toHaveTextContent("Sample data");
    expect(title).toHaveTextContent("2026 INFINITI QX60 Luxe");
    // How the sticker got here stays out of the phone's row; the line under the sticker says it.
    t.type("");
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(document.querySelector("[data-result-chips='phone']")).not.toHaveTextContent("Kept for this session");
    expect(document.querySelector("[data-result-chips='wide']")).toHaveTextContent("Kept for this session");
    expect(screen.getByTestId("instant-sticker-timing")).toHaveTextContent("No lookup: shown from this session.");
  });

  it("fills in deferred fuel economy in place, without a second lookup", async () => {
    const t = mount({}, { delays: { enrich: 2000 } });
    t.type(DEFERRED_VIN);
    const first = await sticker(/QX60/);
    expect(screen.getByText(/fueleconomy.gov is still answering/)).toBeInTheDocument();
    fireEvent.load(first);
    expect(await screen.findByText("22 city / 28 highway / 24 combined MPG (EPA, fueleconomy.gov, current estimate)")).toBeInTheDocument();
    const after = await sticker(/QX60/);
    fireEvent.load(after);
    expect(t.onTiming).toHaveBeenCalledWith(expect.objectContaining({ event: "enriched_paint" }));
    expect(t.calls).toMatchObject({ lookup: 1, enrich: 1 });
    expect(screen.getByText("EPA live:fueleconomy.gov")).toBeInTheDocument();
  });
});

describe("InstantStickerFlow outputs", () => {
  it("downloads, prints and shares one PDF made from the session, and buys nothing", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { created.push(b); return "blob:fixture"; }, revokeObjectURL: () => {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    const t = mount();
    t.type(READY_VIN);
    await sticker(/QX60/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(click).toHaveBeenCalled());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    await waitFor(() => expect(t.output.print).toHaveBeenCalledWith(expect.any(Blob), { authorized: true, meta: expect.objectContaining({ vin: READY_VIN, sampleData: true }) }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Share" })); });
    await waitFor(() => expect(t.output.share).toHaveBeenCalledWith(expect.any(Blob), { authorized: true, meta: expect.objectContaining({ vin: READY_VIN, title: "2026 INFINITI QX60 Luxe", documentLabel: "Reconstructed factory build report", sampleData: true }) }));
    expect(t.calls.pdf).toBe(1);
    expect(t.calls.bodies.at(-1)).toMatchObject({ session: expect.any(String), want: "pdf" });
    expect(t.calls.bodies.at(-1)).not.toHaveProperty("mode");
    expect(t.calls.lookup).toBe(1);
    expect(created.some((b) => b.type === "application/pdf")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("never disables a button while the PDF warms up, so a quick hover and tap still downloads", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const t = mount({}, { delays: { render: 80 } });
    t.type(READY_VIN);
    await sticker(/QX60/);
    const button = screen.getByRole("button", { name: "Download PDF" });
    fireEvent.pointerEnter(button);
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByText("Preparing PDF")).toBeInTheDocument();
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(t.calls.pdf).toBe(1);
  });

  it("offers no output to a role that may only view", async () => {
    const t = mount({ canPrint: false });
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
    expect(screen.getByText(/can view this sticker but cannot print/)).toBeInTheDocument();
    expect(t.calls.pdf).toBe(0);
  });

  it("uses the PDF that came with the answer when the server keeps no session", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const t = mount({}, { reuse: false });
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(screen.getByTestId("instant-sticker-session")).toHaveTextContent("None issued; the PDF came with the answer");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(t.calls.bodies).toHaveLength(1);
  });
});

describe("InstantStickerFlow ledger answers", () => {
  it("counts down an in-flight lookup, retries once, then asks before a paid repurchase", async () => {
    const t = mount();
    t.type(LEDGER_VIN);
    expect(await screen.findByTestId("instant-sticker-waiting")).toHaveTextContent(/being looked up right now.*Asking again in 1 s/);
    expect(await screen.findByText("This VIN was looked up a few minutes ago", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("unavailable / recently_decoded / claim_recently_decoded")).toBeInTheDocument();
    expect(t.calls.lookup).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Look it up again" }));
    expect(await screen.findByText("Use a paid lookup for this VIN?")).toBeInTheDocument();
    expect(t.calls.lookup).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Use a paid lookup" }));
    await sticker(/QX60/);
    expect(t.calls.bodies.at(-1)).toMatchObject({ vin: LEDGER_VIN, confirm_repurchase: true });
  });

  it("puts a notice's action under its text on a phone, and lets the reference break (UI2-01)", async () => {
    const t = mount();
    t.type(LEDGER_VIN);
    const title = await screen.findByText("This VIN was looked up a few minutes ago", {}, { timeout: 3000 });
    const note = title.closest("[role='status'],[role='alert']")!;
    expect(note.className).toContain("max-sm:flex-wrap");
    expect(note.className).toContain("max-sm:[&>div:last-child]:basis-full");
    expect(note.lastElementChild).toContainElement(screen.getByRole("button", { name: "Look it up again" }));
    const reference = note.querySelector("[data-notice-reference]")!;
    expect(reference).toHaveTextContent("unavailable / recently_decoded / claim_recently_decoded");
    expect(reference.className).toContain("[overflow-wrap:anywhere]");
    expect(screen.getByRole("button", { name: "Look it up again" }).className).toContain("min-h-[44px]");
  });

  it("leaves a notice with no action as it was", async () => {
    mount({ canRepurchase: false });
    fireEvent.click(screen.getByRole("button", { name: /Charge uncertain/ }));
    const title = await screen.findByText("The last lookup of this VIN may already have been charged");
    expect(title.closest("[role='status'],[role='alert']")!.className).not.toContain("max-sm:flex-wrap");
  });

  it("after a lost answer, asks about the same request and says the decode has nowhere to open (COR2-01)", async () => {
    const t = mount({}, { loseFirstAnswer: true });
    t.type(READY_VIN);
    expect(await screen.findByText("instant-vin could not be reached")).toBeInTheDocument();
    expect(screen.getByText(/this screen cannot tell whether the lookup was bought\. Try again asks about that same request, so it is not sent as a new lookup\./)).toBeInTheDocument();
    expect(t.calls.decodes).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This VIN was already bought, and no sticker reached this screen")).toBeInTheDocument();
    expect(screen.queryByText(/Open it where it was scanned/)).toBeNull();
    const [first, second] = t.calls.bodies as Array<{ request_id: string }>;
    expect(second.request_id).toBe(first.request_id);
    expect(t.calls.decodes).toBe(1);
    // A manager may buy it again, after the explicit confirmation.
    fireEvent.click(screen.getByRole("button", { name: "Look it up again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use a paid lookup" }));
    await sticker(/QX60/);
    expect(t.calls.bodies.at(-1)).toMatchObject({ confirm_repurchase: true });
    expect(t.calls.decodes).toBe(2);
  });

  it("tells a role that cannot buy twice that a manager can, with no button that would only be refused (COR2-07)", async () => {
    const t = mount({ canRepurchase: false }, { loseFirstAnswer: true });
    t.type(READY_VIN);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This VIN was already bought, and no sticker reached this screen")).toBeInTheDocument();
    expect(screen.getByText(/Your role cannot buy a second lookup; a manager can\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Look it up again" })).toBeNull();
    expect(t.calls.bodies).toHaveLength(2);
  });

  it("says when instant-vin did not answer in time, and that a late answer is kept (COR2-06)", async () => {
    const t = mount({ lookupTimeoutMs: 30, instantVin: { origin: "fixture", call: () => new Promise(() => {}) } });
    t.type(READY_VIN);
    expect(await screen.findByText("instant-vin did not answer in time")).toBeInTheDocument();
    expect(screen.getByText(/No answer came back within 15 seconds, so this screen cannot tell whether the lookup was bought\. If the answer still arrives it is kept in this tab\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(t.registry.inflight.size).toBe(0);
  });

  it("does not offer a repurchase to a role that may not buy", async () => {
    mount({ canRepurchase: false });
    fireEvent.click(screen.getByRole("button", { name: /Charge uncertain/ }));
    expect(await screen.findByText("The last lookup of this VIN may already have been charged")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Look it up again" })).toBeNull();
    expect(screen.getByText(/Your role cannot buy a second lookup/)).toBeInTheDocument();
  });

  it.each([
    [SCENARIO_VINS.claimEmployeeCap, "Your VIN lookups for today are used up"],
    [SCENARIO_VINS.claimDailyCap, "Today's VIN lookups are used up for every dealership"],
    [SCENARIO_VINS.claimRooftop, "The scanning app's rooftop does not match this dealership"],
    [SCENARIO_VINS.liveMonthlyCap, "This dealership's monthly VIN lookups are used up"],
    [SCENARIO_VINS.emergencyStop, "Instant VIN lookups are stopped"],
    [SCENARIO_VINS.disabled, "Instant VIN is not switched on for this rooftop"],
    [SCENARIO_VINS.notConfigured, "Instant VIN is not configured yet"],
    [SCENARIO_VINS.timeout, "The decode provider did not answer in time"],
    [SCENARIO_VINS.serverMatch, "This VIN is in your inventory"],
    [SCENARIO_VINS.inStock, "This vehicle is already in inventory"],
    [SCENARIO_VINS.network, "instant-vin could not be reached"],
    ["5N1DL1FS5TC000017", "That is not a valid VIN"],
  ])("explains %s plainly", async (vin, title) => {
    const t = mount();
    t.type(vin);
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it("says a cancelled lookup is kept, and opens it on the next scan without a second lookup", async () => {
    const t = mount({}, { delays: { lookup: 60 } });
    t.type(READY_VIN);
    await waitFor(() => expect(t.calls.lookup).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    // It promises only what is true: the request went out, and its answer is kept if it arrives.
    expect(await screen.findByText("The lookup had already been sent, so it could not be stopped. If its answer arrives it is kept in this tab: scan this VIN again to open it with no new lookup.")).toBeInTheDocument();
    expect(screen.queryByText(/not bought twice/)).toBeNull();
    await waitFor(() => expect(t.calls.decodes).toBe(1));
    t.type("");
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(screen.getByText("Kept for this session")).toBeInTheDocument();
    expect(t.calls.lookup).toBe(1);
  });

  it("asks before looking up a VIN no check digit can verify, then shows a decode with no drawing as details only", async () => {
    const t = mount();
    t.type(NO_BUILD_VIN);
    expect(screen.getByText("This VIN cannot be verified. Is it the one on the vehicle?")).toBeInTheDocument();
    expect(t.calls.inventory).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Use ${NO_BUILD_VIN}. Not verified`) }));
    expect(await screen.findByText("No sticker was drawn for this vehicle")).toBeInTheDocument();
    expect(t.calls.lookup).toBe(1);
  });

  it("uses the one window of a longer entry whose check digit passes, and says what it left out", async () => {
    const t = mount();
    t.type(`X${READY_VIN}`);
    fireEvent.submit(screen.getByLabelText("VIN or stock number").closest("form")!);
    await sticker(/QX60/);
    expect(screen.getByText(`Looked up ${READY_VIN}, the one part of the entry whose check digit passes. Left out X at the start.`)).toBeInTheDocument();
    expect(t.calls.bodies[0]).toMatchObject({ vin: READY_VIN });
  });
});

describe("InstantStickerFlow rooftops", () => {
  it("clears the screen when the rooftop changes and never shows the other rooftop's sticker", async () => {
    const t = mount();
    t.type(READY_VIN);
    await sticker(/QX60/);
    t.rerender({ identity: { ...ME, tenantId: "00000000-0000-4000-8000-000000000002", storeId: "00000000-0000-4000-8000-0000000006b1" } });
    expect(await screen.findByText("No vehicle yet")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /QX60/ })).toBeNull();
  });
});

describe("InstantStickerFlow touch and icons (UI-01, UI-05)", () => {
  it("gives every control a 44px target on touch screens, and no icon is under 20px", async () => {
    const t = mount({}, { delays: { lookup: 40 } });
    t.type(READY_VIN);
    await screen.findByRole("button", { name: /Cancel/ });
    await sticker(/QX60/);
    for (const b of screen.getAllByRole("button")) {
      const cls = b.className;
      const touch = cls.includes("[@media(pointer:coarse)]:min-h-[44px]") || cls.includes("min-h-[44px]");
      expect(touch, `${b.textContent} has a 44px target`).toBe(true);
    }
    for (const icon of document.querySelectorAll("svg[class*='lucide']")) {
      const size = /\bw-(\d+|\[(\d+)px\])/.exec(icon.getAttribute("class") ?? "");
      const px = size ? (size[2] ? Number(size[2]) : Number(size[1]) * 4) : 0;
      expect(px, icon.getAttribute("class") ?? "").toBeGreaterThanOrEqual(20);
    }
  });
});

const memoryPreference = () => {
  const map = new Map<string, string>();
  return { map, pref: storePreference({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } }) };
};

function WithStores({ port, contextStoreId = null, preference, ...props }: Omit<InstantStickerFlowProps, "identity" | "storeSelection"> & {
  port: StorePort; contextStoreId?: string | null; preference: StorePreference;
}) {
  const selection = useScanStore({ port, userId: ME.userId, tenantId: ME.tenantId, contextStoreId, preference });
  const storeId = storeIdOf(selection.choice);
  const identity = storeId === undefined ? null : { userId: ME.userId, tenantId: ME.tenantId, storeId };
  return <InstantStickerFlow {...props} identity={identity} storeSelection={selection} />;
}

const mountStores = (opts: FixtureBackendOptions, over: { contextStoreId?: string | null; port?: StorePort; pref?: ReturnType<typeof memoryPreference>; output?: InstantStickerFlowProps["output"] } = {}) => {
  const backend = fixtureBackend(opts);
  const mem = over.pref ?? memoryPreference();
  render(
    <MemoryRouter>
      <WithStores
        port={over.port ?? backend.stores} contextStoreId={over.contextStoreId} preference={mem.pref} output={over.output}
        access={{ denial: null }} inventory={backend.inventory} instantVin={backend.instantVin} store={createReuseStore({ storage: null })}
        registry={createPageRegistry()} canPrint canRepurchase liveLookups scenarios={FLOW_SCENARIOS}
      />
    </MemoryRouter>,
  );
  const type = (value: string) => fireEvent.change(screen.getByLabelText("VIN or stock number"), { target: { value } });
  const picker = () => screen.getByTestId("instant-sticker-store");
  return { ...backend, mem, type, picker };
};

describe("InstantStickerFlow store selection (STORE-CONTRACT.md)", () => {
  it("shows the only store of a single-store tenant and sends it on every request", async () => {
    const t = mountStores({ stores: { list: [STORE_A] } });
    expect(t.picker()).toHaveAttribute("data-store-status", "loading");
    expect(screen.getByLabelText("VIN or stock number")).toBeDisabled();
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "single"));
    expect(within(t.picker()).getByText(STORE_A.name)).toBeInTheDocument();
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(screen.getByTestId("instant-sticker-result-store")).toHaveTextContent(STORE_A.name);
    expect(t.calls.bodies[0]).toMatchObject({ store_id: STORE_A.id });
  });

  it("asks a multi-store tenant to choose before the first scan, and sends nothing until then", async () => {
    const t = mountStores({ stores: { list: FIXTURE_STORES } });
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "choose"));
    expect(screen.getByText(/This dealership has 6 stores. Choose the one this vehicle is being scanned for before the first scan/)).toBeInTheDocument();
    expect(screen.getByLabelText("VIN or stock number")).toBeDisabled();
    expect(screen.getByText("Choose the store above before the first scan.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ready sticker/ })).toBeDisabled();
    expect(t.calls.inventory + t.calls.lookup).toBe(0);
    fireEvent.change(screen.getByLabelText("Store"), { target: { value: STORE_C.id } });
    expect(t.picker()).toHaveAttribute("data-store-status", "chosen");
    expect(t.mem.map.get(`${STORE_PREFERENCE_PREFIX}${ME.userId}:${ME.tenantId}`)).toBe(STORE_C.id);
    await waitFor(() => expect(screen.getByLabelText("VIN or stock number")).toBeEnabled());
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(t.calls.bodies.every((b) => b.store_id === STORE_C.id)).toBe(true);
    expect(screen.getByTestId("instant-sticker-result-store")).toHaveTextContent(STORE_C.name);
  });

  it("starts from the app's current store when it is one of the dealership's stores", async () => {
    const t = mountStores({ stores: { list: FIXTURE_STORES } }, { contextStoreId: STORE_B.id });
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "chosen"));
    expect((screen.getByLabelText("Store") as HTMLSelectElement).value).toBe(STORE_B.id);
    expect(screen.getByText("The store you are working in. Lookups are counted for it.")).toBeInTheDocument();
  });

  it("starts from the person's last pick when the app's current store is not one of them", async () => {
    const mem = memoryPreference();
    mem.pref.set(ME.userId, ME.tenantId, STORE_C.id);
    mountStores({ stores: { list: FIXTURE_STORES } }, { contextStoreId: "tenant-wide-store", pref: mem });
    await waitFor(() => expect((screen.getByLabelText("Store") as HTMLSelectElement).value).toBe(STORE_C.id));
    expect(screen.getByText("The store you chose last time. Lookups are counted for it.")).toBeInTheDocument();
  });

  it("switches store without carrying the other store's sticker over", async () => {
    const t = mountStores({ stores: { list: FIXTURE_STORES } }, { contextStoreId: STORE_A.id });
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "chosen"));
    t.type(READY_VIN);
    await sticker(/QX60/);
    fireEvent.change(screen.getByLabelText("Store"), { target: { value: STORE_B.id } });
    expect(await screen.findByText("No vehicle yet")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /QX60/ })).toBeNull();
    // The same VIN at the other store is not shown from the first store's copy, and not bought without asking.
    t.type("");
    t.type(READY_VIN);
    expect(await screen.findByText("This VIN was looked up in this tab for another store")).toBeInTheDocument();
    expect(t.calls.lookup).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Look it up again" }));
    expect(await screen.findByText("This VIN was looked up in this tab for another store.", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use a paid lookup" }));
    await sticker(/QX60/);
    expect(t.calls.bodies.at(-1)).toMatchObject({ store_id: STORE_B.id });
    expect(t.calls.lookup).toBe(2);
  });

  it("says when the stores cannot be read, blocks scanning, and reads again on Try again", async () => {
    let read: "failed" | undefined = "failed";
    const backend = fixtureBackend({ stores: { list: [STORE_A] } });
    const port: StorePort = { origin: "fixture", list: async (tenantId, o) => (read ? { status: read } : backend.stores.list(tenantId, o)) };
    const t = mountStores({ stores: { list: [STORE_A] } }, { port });
    expect(await screen.findByText("This dealership's stores could not be read")).toBeInTheDocument();
    expect(screen.getByLabelText("VIN or stock number")).toBeDisabled();
    expect(screen.getByText("No scan starts until the dealership's stores can be read.")).toBeInTheDocument();
    read = undefined;
    fireEvent.click(within(t.picker()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "single"));
    expect(screen.getByLabelText("VIN or stock number")).toBeEnabled();
  });

  it("scans for a tenant with no store on record, naming none", async () => {
    const t = mountStores({ stores: { list: [] } });
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "none"));
    expect(screen.getByText(/No store is on record for this dealership/)).toBeInTheDocument();
    t.type(READY_VIN);
    await sticker(/QX60/);
    expect(t.calls.bodies[0]).not.toHaveProperty("store_id");
  });

  it("explains a store that is not switched on for Instant VIN, and buys nothing", async () => {
    const t = mountStores({ stores: { list: FIXTURE_STORES, enabled: [STORE_A.id] } }, { contextStoreId: STORE_B.id });
    await waitFor(() => expect(t.picker()).toHaveAttribute("data-store-status", "chosen"));
    t.type(READY_VIN);
    expect(await screen.findByText("Instant VIN is not switched on for this store")).toBeInTheDocument();
    expect(screen.getByText(/It is switched on store by store, and this one is not on yet/)).toBeInTheDocument();
    expect(t.calls.decodes).toBe(0);
  });

  it.each([
    ["store_required", { status: 400, data: { contract: "instant-vin/1", state: "unavailable", reason: "store_required" } }, "Choose the store first"],
    ["store_not_in_tenant", { status: 403, data: { contract: "instant-vin/1", state: "unauthorized", reason: "store_not_in_tenant" } }, "That store is not one of this dealership's open stores"],
    ["store_not_enabled", { status: 403, data: { contract: "instant-vin/1", state: "disabled", reason: "store_not_enabled" } }, "Instant VIN is not switched on for this store"],
    ["session_wrong_store", { status: 403, data: { contract: "instant-vin/1", state: "unauthorized", reason: "session_wrong_store", want: "preview" } }, "This sticker's decode session belongs to another store"],
  ])("puts %s in plain words", async (code, answer, title) => {
    mount({ instantVin: { origin: "fixture", call: async () => answer } });
    fireEvent.change(screen.getByLabelText("VIN or stock number"), { target: { value: READY_VIN } });
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(` / ${code}$`))).toBeInTheDocument();
  });

  it("buys one decode for the preview, its enrichment, the PDF, the print and the share, all for the chosen store", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const output = { print: vi.fn().mockResolvedValue({ ok: true, via: "frame" }), share: vi.fn().mockResolvedValue({ ok: true, via: "share" }), canShareFiles: () => true };
    const t = mountStores({ stores: { list: FIXTURE_STORES } }, { contextStoreId: STORE_B.id, output });
    await waitFor(() => expect(screen.getByLabelText("VIN or stock number")).toBeEnabled());
    t.type(DEFERRED_VIN);
    expect(await screen.findByText("22 city / 28 highway / 24 combined MPG (EPA, fueleconomy.gov, current estimate)")).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(click).toHaveBeenCalled());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    await waitFor(() => expect(output.print).toHaveBeenCalled());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Share" })); });
    await waitFor(() => expect(output.share).toHaveBeenCalled());
    expect(t.calls).toMatchObject({ decodes: 1, lookup: 1, enrich: 1, pdf: 1 });
    expect(t.calls.bodies.map((b) => b.store_id)).toEqual([STORE_B.id, STORE_B.id, STORE_B.id]);
  });
});
