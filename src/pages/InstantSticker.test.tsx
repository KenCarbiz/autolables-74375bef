import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { from, invoke, state, flowProps } = vi.hoisted(() => {
  const state = { on: false, role: "owner", isAdmin: false };
  return {
    state,
    flowProps: vi.fn(),
    invoke: vi.fn(),
    from: vi.fn((table: string) => {
      if (!state.on || table !== "dealer_stores") throw new Error("no table reads expected");
      const chain: Record<string, unknown> = {};
      for (const k of ["select", "eq", "order"]) chain[k] = () => chain;
      chain.abortSignal = () => Promise.resolve({ data: [{ id: "00000000-0000-4000-8000-0000000005a1", display_name: "Sample INFINITI store" }], error: null, status: 200 });
      return chain;
    }),
  };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, functions: { invoke } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, isAdmin: state.isAdmin }) }));
vi.mock("@/hooks/useEntitlements", () => ({
  useEntitlements: () => ({ member: { tenant_id: "00000000-0000-4000-8000-000000000001", role: state.role }, entitlements: [{ app_slug: "autolabels", status: "active" }], loading: false }),
}));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ currentStore: null }) }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
// The shipped switches are both off; the role checks below run against a build that has them on.
vi.mock("@/lib/instantSticker/flags", async (load) => ({
  ...(await load<typeof import("@/lib/instantSticker/flags")>()),
  INSTANT_STICKER_FLAGS: { get enabled() { return state.on; }, get liveProvider() { return state.on; } },
}));
vi.mock("@/components/instantSticker/flow/InstantStickerFlow", () => ({
  default: (props: Record<string, unknown>) => { flowProps(props); return <p>scan screen</p>; },
}));

import InstantSticker from "./InstantSticker";
import { pageReuseStore } from "@/lib/instantSticker/sessionReuse";

beforeEach(() => {
  state.on = false;
  state.role = "owner";
  state.isAdmin = false;
  flowProps.mockClear();
  from.mockClear();
});

describe("/instant-sticker in this build", () => {
  it("says the screen is not available yet, without claiming anything about dealerships, and reads nothing (UI-09)", () => {
    render(<MemoryRouter><InstantSticker /></MemoryRouter>);
    expect(screen.getByText("Instant Sticker is switched off")).toBeInTheDocument();
    expect(screen.getByText(/^This screen is not available in AutoLabels yet\./)).toBeInTheDocument();
    expect(screen.queryByText(/any dealership/)).toBeNull();
    expect(screen.queryByLabelText("VIN or stock number")).toBeNull();
    expect(screen.queryByText("scan screen")).toBeNull();
    expect(from).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("/instant-sticker once it is switched on (a later, approved build)", () => {
  const shown = async () => {
    render(<MemoryRouter><InstantSticker /></MemoryRouter>);
    await waitFor(() => expect(flowProps).toHaveBeenCalled());
    return flowProps.mock.calls.at(-1)![0] as { canRepurchase: boolean; canPrint: boolean; access: { denial: string | null }; store: unknown; liveLookups: boolean };
  };

  it("offers a confirmed repurchase only to the roles instant-vin lets confirm one (COR2-07)", async () => {
    state.on = true;
    for (const [role, canRepurchase] of [
      ["owner", true], ["general_manager", true], ["sales_manager", true], ["used_car_manager", true], ["inventory_manager", true],
      ["salesperson", false], ["staff", false], ["office", false], ["finance", false], ["compliance", false],
    ] as const) {
      state.role = role;
      flowProps.mockClear();
      const props = await shown();
      // Every one of these roles may look a VIN up; only the manager roles may buy it a second time.
      expect(props.access, role).toEqual({ denial: null });
      expect(props.canRepurchase, role).toBe(canRepurchase);
    }
  });

  it("does not offer it on the strength of platform administration alone: the server reads the membership role", async () => {
    state.on = true;
    state.isAdmin = true;
    state.role = "salesperson";
    expect((await shown()).canRepurchase).toBe(false);
    state.role = "owner";
    flowProps.mockClear();
    expect((await shown()).canRepurchase).toBe(true);
  });

  it("keeps its copies in the page's one store, the same one /scan uses (COR2-04)", async () => {
    state.on = true;
    const props = await shown();
    expect(props.store).toBe(pageReuseStore());
    expect(props.liveLookups).toBe(true);
  });
});
