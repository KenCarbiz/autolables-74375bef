import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AutospySourceProvider } from "@/components/autospy/AutospySource";
import { NO_CAPABILITIES, type StaffCapabilities } from "@/lib/autospy/contracts";
import { FIXTURE_CAPS, fixtureCall } from "./fixtures";
import AutospyRoutes from "./AutospyRoutes";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ tenant: { id: "t1", name: "Example" }, currentStore: null }) }));

function mount(path: string, caps: StaffCapabilities) {
  const call = vi.fn(async (op: string, body: Record<string, unknown>) => fixtureCall(op, body));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AutospySourceProvider value={{ caps, call }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes><Route path="/autospy/*" element={<AutospyRoutes />} /></Routes>
        </MemoryRouter>
      </AutospySourceProvider>
    </QueryClientProvider>,
  );
  return call;
}

describe("AutoSpy routes", () => {
  it("draws the ordinary not-found page for an unpaid store, and reads nothing", () => {
    for (const path of ["/autospy", "/autospy/reports", "/autospy/settings", "/autospy/changes/x"]) {
      const call = mount(path, NO_CAPABILITIES);
      expect(screen.getAllByText("404").length).toBeGreaterThan(0);
      expect(screen.queryByText(/auto\(SPY\)/)).toBeNull();
      expect(call).not.toHaveBeenCalled();
      document.body.innerHTML = "";
    }
  });

  it("refuses a page the role does not hold", () => {
    mount("/autospy/settings", { ...FIXTURE_CAPS, canManageRecipients: false });
    expect(screen.getByText("404")).toBeTruthy();
  });

  it("states an incomplete report instead of an all-clear", async () => {
    mount("/autospy/reports", FIXTURE_CAPS);
    expect(await screen.findByText(/has older data\. This report is incomplete\./)).toBeTruthy();
    expect(screen.queryByText(/All clear/)).toBeNull();
    expect(await screen.findByText("2 of 3 competitors updated")).toBeTruthy();
  });
});
