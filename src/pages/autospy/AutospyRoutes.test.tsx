import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { AutospySourceProvider } from "@/components/autospy/AutospySource";
import { NO_CAPABILITIES, type StaffCapabilities } from "@/lib/autospy/contracts";
import { FIXTURE_CAPS, fixtureCall } from "./fixtures";
import AutospyRoutes from "./AutospyRoutes";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ tenant: { id: "t1", name: "Example" }, currentStore: null }) }));

function mount(path: string, caps: StaffCapabilities, opts: { offer?: string; territory?: string; action?: string; variant?: string } = {}) {
  const call = vi.fn(async (op: string, body: Record<string, unknown>) => fixtureCall(op, body, opts));
  render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AutospySourceProvider value={{ caps, call }}>
          <MemoryRouter initialEntries={[path]}>
            <Routes><Route path="/autospy/*" element={<AutospyRoutes />} /></Routes>
          </MemoryRouter>
        </AutospySourceProvider>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  return call;
}

describe("AutoSpy routes", () => {
  it("draws the subscription-required screen on an unpaid direct link, and reads nothing paid", async () => {
    for (const path of ["/autospy", "/autospy/reports", "/autospy/settings", "/autospy/changes/x"]) {
      const call = mount(path, NO_CAPABILITIES);
      expect(await screen.findByText("Subscription required")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Your spy gear is on hold." })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Back to inventory" }).getAttribute("href")).toBe("/inventory");
      expect(call.mock.calls.map((c) => c[0])).toEqual(["access_screen"]);
      expect(typeof call.mock.calls[0][1].visitId).toBe("string");
      document.body.innerHTML = "";
    }
  });

  it("keeps not-found for unknown auto(SPY) paths", () => {
    const call = mount("/autospy/nope", NO_CAPABILITIES);
    expect(screen.getByText("404")).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it("offers only the action the role allows", async () => {
    mount("/autospy", NO_CAPABILITIES, { action: "ask_admin" });
    expect(await screen.findByText("Ask your dealership administrator about auto(SPY).")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "View subscription" })).toBeNull();
  });

  it("refuses a page the role does not hold", () => {
    mount("/autospy/settings", { ...FIXTURE_CAPS, canManageRecipients: false });
    expect(screen.getByText("404")).toBeTruthy();
  });

  it("keeps administration to managers and billing admins, and shows the unpaid screen when unpaid", async () => {
    mount("/autospy/settings/admin", { ...FIXTURE_CAPS, canManageCompetitors: false, canManageSubscription: false });
    expect(screen.getByText("404")).toBeTruthy();
    document.body.innerHTML = "";
    const unpaid = mount("/autospy/settings/admin/diagnostics", NO_CAPABILITIES);
    expect(await screen.findByText("Subscription required")).toBeTruthy();
    expect(unpaid.mock.calls.map((c) => c[0])).toEqual(["access_screen"]);
    document.body.innerHTML = "";
    mount("/autospy/settings/admin/diagnostics", FIXTURE_CAPS);
    expect(await screen.findByRole("heading", { name: "Diagnostics and evidence" })).toBeTruthy();
    expect((await screen.findAllByText("Unverified")).length).toBe(2);
    expect(screen.queryByText(/^Verified$/)).toBeNull();
  });

  it("shows exact-match impact only, with excluded trims and a negative drop", async () => {
    mount("/autospy/changes/evt-a-129876", FIXTURE_CAPS);
    expect(await screen.findByText("Impact on exact-match inventory")).toBeTruthy();
    expect(screen.getByText(/excluded: different trim/)).toBeTruthy();
    expect(screen.getByText("Not confirmed")).toBeTruthy();
    expect(screen.getByText("\u2212$1,000")).toBeTruthy();
  });

  it("distinguishes competitor change coverage from current inventory pricing", async () => {
    mount("/autospy/reports", FIXTURE_CAPS);
    expect(await screen.findByText(/has older data\. Competitor change coverage is incomplete; current inventory price position must be assessed separately\./)).toBeTruthy();
    expect(screen.queryByText(/All clear/)).toBeNull();
    expect(await screen.findByText("2 of 3 competitors updated")).toBeTruthy();
  });

  it("does not infer competitive pricing from unchanged competitor prices", async () => {
    mount("/autospy/reports", FIXTURE_CAPS, { variant: "no-price-changes" });
    expect(await screen.findByText("No new price changes at your selected competitors.")).toBeTruthy();
    expect(screen.getByText(/No new price changes does not establish competitive pricing/)).toBeTruthy();
    expect(screen.queryByText(/All clear/)).toBeNull();
    expect(screen.getByRole("link", { name: "View current price position" }).getAttribute("href")).toBe("/inventory?condition=new&view=autospy");
  });

  it("hides territory and subscription pages from roles and plans without them", () => {
    mount("/autospy/territory", FIXTURE_CAPS);
    expect(screen.getByText("404")).toBeTruthy();
    document.body.innerHTML = "";
    mount("/autospy/subscription", { ...FIXTURE_CAPS, canManageSubscription: false });
    expect(screen.getByText("404")).toBeTruthy();
  });

  it("draws not-found on the plan page when no offer exists, even for an unpaid store", async () => {
    mount("/autospy/plans", NO_CAPABILITIES, { offer: "none" });
    expect(await screen.findByText("404")).toBeTruthy();
    expect(screen.queryByText(/Choose how you watch your market/)).toBeNull();
  });

  it("offers an eligibility review, not a request, when Standard is blocked", async () => {
    mount("/autospy/plans", NO_CAPABILITIES, { offer: "blocked" });
    expect(await screen.findByText("Requires eligibility review")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Request AutoSpy/ })).toBeNull();
  });

  it("never offers Continue with AutoSpy on an unavailable territory unless Standard is eligible", async () => {
    mount("/autospy/territory", { ...FIXTURE_CAPS, plan: "autospy_premium", canManageTerritory: true }, { territory: "unavailable" });
    expect(await screen.findByText(/This territory is unavailable for INFINITI/)).toBeTruthy();
    expect(screen.getByText("Standard access: eligible")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Request territory review/ })).toBeNull();
  });
});
