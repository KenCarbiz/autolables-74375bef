import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// /scan with everything around it stubbed: the free vPIC decode answers, and the
// Supabase client records every function call and table read it is asked for.
const { invoke, from, scannerProps, decode, flags } = vi.hoisted(() => ({
  flags: { on: false },
  invoke: vi.fn(async () => ({ data: null, error: null })),
  from: vi.fn((table: string) => {
    if (table !== "dealer_stores") throw new Error(`unexpected read of ${table}`);
    const rows = { data: [{ id: "00000000-0000-4000-8000-0000000005A1", display_name: "Sample INFINITI store" }, { id: "00000000-0000-4000-8000-0000000005a2", display_name: "Sample Nissan store" }], error: null, status: 200 };
    const chain: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order"]) chain[k] = () => chain;
    chain.abortSignal = () => Promise.resolve(rows);
    return chain;
  }),
  scannerProps: vi.fn(),
  decode: vi.fn(async () => ({ ymm: "2026 INFINITI QX60", year: "2026", make: "INFINITI", model: "QX60", trim: "", bodyStyle: "", driveType: "", fuelType: "", engineDescription: "" })),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke }, from } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useEntitlements", () => ({ useEntitlements: () => ({ member: { tenant_id: "00000000-0000-4000-8000-000000000001", role: "owner" } }) }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ currentStore: { id: "00000000-0000-4000-8000-0000000005a1", name: "Sample INFINITI store" } }) }));
vi.mock("@/contexts/AuditContext", () => ({ useAudit: () => ({ log: vi.fn() }) }));
vi.mock("@/hooks/useVinDecode", () => ({ useVinDecode: () => ({ decode, decoding: false, error: null }) }));
vi.mock("@/hooks/useFactoryData", () => ({ useFactoryData: () => ({ fetchFactoryData: async () => null, loading: false, error: null }) }));
vi.mock("@/hooks/useVinQueue", () => ({ useVinQueue: () => ({ queue: [], addToQueue: vi.fn() }) }));
vi.mock("@/hooks/useGpsTracking", () => ({ useGpsTracking: () => ({ pinLocation: vi.fn() }) }));
vi.mock("@/hooks/usePhotoCapture", () => ({ usePhotoCapture: () => ({ addPhoto: vi.fn() }) }));
vi.mock("@/hooks/useVideoWalkaround", () => ({ useVideoWalkaround: () => ({ addVideo: vi.fn() }) }));
vi.mock("@/hooks/useDealJacket", () => ({ useDealJacket: () => ({ createJacket: vi.fn() }) }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/lib/instantSticker/flags", async (load) => ({ ...(await load<typeof import("@/lib/instantSticker/flags")>()), instantVinLookupsOn: () => flags.on }));
vi.mock("@/components/scan/VinBarcodeScanner", () => ({
  default: (props: Record<string, unknown>) => { scannerProps(props); return null; },
}));

import ScanPage from "./ScanPage";
import { resetInstantVinSwitch } from "@/lib/instantVin";
import { InstantStickerFlow, pageRegistry } from "@/lib/instantSticker/flow";
import { pageReuseStore } from "@/lib/instantSticker/sessionReuse";

describe("/scan with this build's Instant Sticker flags off", () => {
  it("decodes the VIN for free and sends nothing to instant-vin, not even a read of the stores", async () => {
    render(<MemoryRouter><ScanPage /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText("Tap Open camera or type 17-char VIN"), { target: { value: "5N1DL1FS7TC000017" } });
    await waitFor(() => expect(decode).toHaveBeenCalledWith("5N1DL1FS7TC000017"));
    await new Promise((r) => setTimeout(r, 50));
    expect(invoke).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("hands the camera a printed-VIN reader, which loads nothing until a read is asked for", async () => {
    render(<MemoryRouter><ScanPage /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole("button", { name: /Open camera/i })[0]);
    await waitFor(() => expect(scannerProps).toHaveBeenCalled());
    const ocr = scannerProps.mock.calls.at(-1)![0].ocr as { ready: () => boolean; read: unknown; dispose: unknown };
    expect(typeof ocr.read).toBe("function");
    expect(ocr.ready()).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("/scan once the flags are on (a later, approved build)", () => {
  it("reads the dealership's stores, starts from the app's current store, and asks instant-vin once for that store", async () => {
    flags.on = true;
    invoke.mockClear();
    render(<MemoryRouter><ScanPage /></MemoryRouter>);
    await waitFor(() => expect(from).toHaveBeenCalledWith("dealer_stores"));
    fireEvent.change(screen.getByPlaceholderText("Tap Open camera or type 17-char VIN"), { target: { value: "5N1DL1FS7TC000017" } });
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith("instant-vin", { body: expect.objectContaining({ vin: "5N1DL1FS7TC000017", tenant_id: "00000000-0000-4000-8000-000000000001", store_id: "00000000-0000-4000-8000-0000000005a1", want: "preview" }) });
    flags.on = false;
  });
});

describe("/scan and /instant-sticker in the same tab (COR2-04)", () => {
  const VIN = "5N1DL1FS7TC000017";
  const TENANT = "00000000-0000-4000-8000-000000000001";
  const STORE = "00000000-0000-4000-8000-0000000005a1";
  const ready = () => {
    const { body } = JSON.parse(readFileSync("data/instant-vin/v1/response-ready.json", "utf8")) as { body: Record<string, unknown> };
    (body.sticker as Record<string, unknown>).preview_svg = readFileSync("data/instant-vin/v1/sticker-preview-ready.svg", "utf8");
    return body;
  };

  it("keeps the decode /scan bought where the Instant Sticker screen reads it, so opening it there sends no second lookup", async () => {
    flags.on = true;
    invoke.mockReset();
    resetInstantVinSwitch();
    pageReuseStore().clear();
    pageRegistry().decoded.clear();
    invoke.mockResolvedValue({ data: ready(), error: null } as never);
    render(<MemoryRouter><ScanPage /></MemoryRouter>);
    await waitFor(() => expect(from).toHaveBeenCalledWith("dealer_stores"));
    fireEvent.change(screen.getByPlaceholderText("Tap Open camera or type 17-char VIN"), { target: { value: VIN } });
    expect(await screen.findByText("2026 INFINITI QX60 Luxe")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(1);

    // The same person, tenant, store and VIN on the scanner: the copy, with its decode session, is already there.
    const key = { userId: "u1", tenantId: TENANT, storeId: STORE, vin: VIN };
    expect(pageReuseStore().get(key)).toMatchObject({ token: "ivs1.fixture-placeholder.sealed", previewSvg: expect.stringContaining("<svg") });
    expect(window.sessionStorage.getItem(`instant-vin.reuse.v2:u1:${TENANT}:${STORE}:${VIN}`)).toContain("ivs1.fixture-placeholder.sealed");
    const call = vi.fn();
    const flow = new InstantStickerFlow({
      identity: { userId: "u1", tenantId: TENANT, storeId: STORE }, access: { denial: null },
      inventory: { origin: "live", byVin: async () => ({ status: "miss" }) }, instantVin: { origin: "live", call },
      store: pageReuseStore(), liveLookups: true, canRepurchase: false,
    });
    flow.submit(VIN, "typed");
    await waitFor(() => expect(flow.getState().steps.inventory).toBe("done"));
    expect(flow.getState()).toMatchObject({ phase: "sticker", via: "held", sticker: { token: "ivs1.fixture-placeholder.sealed" } });
    expect(call).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
    flags.on = false;
  });

  it("does not ask again on its own after a lookup that got no answer: that one may have been bought", async () => {
    flags.on = true;
    invoke.mockReset();
    resetInstantVinSwitch();
    pageReuseStore().clear();
    pageRegistry().decoded.clear();
    invoke.mockResolvedValue({ data: null, error: new Error("Failed to fetch") } as never);
    const first = render(<MemoryRouter><ScanPage /></MemoryRouter>);
    await waitFor(() => expect(from).toHaveBeenCalledWith("dealer_stores"));
    fireEvent.change(screen.getByPlaceholderText("Tap Open camera or type 17-char VIN"), { target: { value: VIN } });
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.sessionStorage.getItem(`instant-vin.decoded.v2:u1:${TENANT}:${VIN}`)).toMatch(/\|sent\|/));
    first.unmount();
    const decodes = decode.mock.calls.length;
    render(<MemoryRouter><ScanPage /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText("Tap Open camera or type 17-char VIN"), { target: { value: VIN } });
    await waitFor(() => expect(decode.mock.calls.length).toBeGreaterThan(decodes));
    await new Promise((r) => setTimeout(r, 80));
    expect(invoke).toHaveBeenCalledTimes(1);
    flags.on = false;
    pageReuseStore().clear();
    pageRegistry().decoded.clear();
  });
});
