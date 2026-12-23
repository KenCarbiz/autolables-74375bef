import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { from, invoke } = vi.hoisted(() => ({
  from: vi.fn(() => { throw new Error("no table reads expected"); }),
  invoke: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, functions: { invoke } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, isAdmin: false }) }));
vi.mock("@/hooks/useEntitlements", () => ({
  useEntitlements: () => ({ member: { tenant_id: "00000000-0000-4000-8000-000000000001", role: "owner" }, entitlements: [{ app_slug: "autolabels", status: "active" }], loading: false }),
}));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ currentStore: null }) }));
vi.mock("@/components/Seo", () => ({ default: () => null }));

import InstantSticker from "./InstantSticker";

describe("/instant-sticker in this build", () => {
  it("says the screen is not available yet, without claiming anything about dealerships, and reads nothing (UI-09)", () => {
    render(<MemoryRouter><InstantSticker /></MemoryRouter>);
    expect(screen.getByText("Instant Sticker is switched off")).toBeInTheDocument();
    expect(screen.getByText(/^This screen is not available in AutoLabels yet\./)).toBeInTheDocument();
    expect(screen.queryByText(/any dealership/)).toBeNull();
    expect(screen.queryByLabelText("VIN or stock number")).toBeNull();
    expect(from).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
