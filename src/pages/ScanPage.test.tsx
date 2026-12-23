import { describe, expect, it, vi } from "vitest";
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
