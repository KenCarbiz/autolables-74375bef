import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { MorningNotificationsV2Props } from "@/components/autospy/MorningNotificationsV2";
import AutospyMorningNotificationsV2 from "./AutospyMorningNotificationsV2";

const state = vi.hoisted(() => ({
  user: { id: "33333333-3333-4333-8333-333333333333" } as { id: string } | null,
  scope: { tenantId: "11111111-1111-4111-8111-111111111111", rooftopId: "22222222-2222-4222-8222-222222222222" },
  props: null as MorningNotificationsV2Props | null,
  invoke: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock("@/hooks/useAutospyCapabilities", () => ({ useAutospyScope: () => state.scope }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: state.invoke } } }));
vi.mock("@/components/autospy/MorningNotificationsV2", () => ({ MorningNotificationsV2: (props: MorningNotificationsV2Props) => { state.props = props; return <div>Authorized inbox component</div>; } }));

beforeEach(() => {
  state.user = { id: "33333333-3333-4333-8333-333333333333" };
  state.scope = { tenantId: "11111111-1111-4111-8111-111111111111", rooftopId: "22222222-2222-4222-8222-222222222222" };
  state.props = null;
  state.invoke.mockReset().mockResolvedValue({ data: { response: "opaque" }, error: null });
});
afterEach(cleanup);
const mount = () => render(<MemoryRouter><AutospyMorningNotificationsV2 /></MemoryRouter>);

describe("authenticated morning notifications page", () => {
  it("binds the isolated endpoint and exact request bodies to the current user/store without browser identity fields", async () => {
    mount();
    expect(state.props?.userId).toBe(state.user?.id);
    expect(state.props?.scope).toEqual({ ...state.scope, oem: "CHEVROLET" });
    expect(state.invoke).not.toHaveBeenCalled();
    const controller = new AbortController();
    await state.props?.loadList(controller.signal);
    expect(state.invoke).toHaveBeenLastCalledWith("autospy-morning-notifications", { signal: controller.signal, body: { op: "morning_notifications_list", ...state.scope } });
    const action = { reportId: "44444444-4444-4444-8444-444444444444", itemVersion: "a".repeat(64), commandId: "66666666-6666-4666-8666-666666666666" };
    await state.props?.markSeen(action, controller.signal);
    expect(state.invoke).toHaveBeenLastCalledWith("autospy-morning-notifications", { signal: controller.signal, body: { op: "morning_notification_seen", ...state.scope, ...action } });
    expect(state.invoke).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: "Back to AutoSpy overview" })).toHaveAttribute("href", "/autospy");
  });

  it("rebinds requests when the current authenticated scope changes", async () => {
    const view = mount();
    const previousProps = state.props;
    state.user = { id: "33333333-3333-4333-8333-333333333334" };
    state.scope = { ...state.scope, rooftopId: "22222222-2222-4222-8222-222222222223" };
    view.rerender(<MemoryRouter><AutospyMorningNotificationsV2 /></MemoryRouter>);
    expect(state.props?.userId).toBe(state.user.id);
    expect(state.props?.loadList).not.toBe(previousProps?.loadList);
    const signal = new AbortController().signal;
    await state.props?.loadList(signal);
    expect(state.invoke).toHaveBeenCalledWith("autospy-morning-notifications", { signal, body: { op: "morning_notifications_list", ...state.scope } });
  });

  it("renders no reader without authenticated user and complete scope", () => {
    state.user = null;
    const view = mount();
    expect(screen.queryByText("Authorized inbox component")).not.toBeInTheDocument();
    expect(state.invoke).not.toHaveBeenCalled();
    state.user = { id: "33333333-3333-4333-8333-333333333333" };
    state.scope = { ...state.scope, rooftopId: "" };
    view.rerender(<MemoryRouter><AutospyMorningNotificationsV2 /></MemoryRouter>);
    expect(screen.queryByText("Authorized inbox component")).not.toBeInTheDocument();
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it("reduces endpoint refusals to generic failures without retrying a mutation", async () => {
    mount();
    state.invoke.mockResolvedValue({ data: null, error: Error("private server metadata") });
    const signal = new AbortController().signal;
    await expect(state.props?.loadList(signal)).rejects.toThrow("morning_notifications_unavailable");
    await expect(state.props?.markSeen({ reportId: "44444444-4444-4444-8444-444444444444", itemVersion: "a".repeat(64), commandId: "66666666-6666-4666-8666-666666666666" }, signal)).rejects.toThrow("morning_notification_seen_unavailable");
    expect(state.invoke).toHaveBeenCalledTimes(2);
  });
});
