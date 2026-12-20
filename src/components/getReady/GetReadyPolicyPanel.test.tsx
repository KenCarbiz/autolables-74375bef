import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GetReadyPolicyPanel } from "./GetReadyPolicyPanel";
import type { GetReadyPolicy } from "@/lib/getReady/policyModel";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/hooks/useTenantMemberDirectory", () => ({ useTenantMemberDirectory: () => ({ nameOf: (id: string) => ({ u1: "Pat Tech", u2: "Sam Manager" } as Record<string, string>)[id] ?? null }) }));

const POLICY = (canEdit: boolean): GetReadyPolicy => ({
  configured: false,
  timezone: "America/New_York",
  business_hours: { mon: ["08:00", "18:00"], tue: ["08:00", "18:00"], wed: ["08:00", "18:00"], thu: ["08:00", "18:00"], fri: ["08:00", "18:00"], sat: ["08:00", "14:00"] },
  holidays: [],
  targets: {
    service: { hours: 48, basis: "calendar" }, approval: { hours: 4, basis: "business" },
    detail: { hours: 24, basis: "calendar", after: "service_release" }, vendor: { hours: 72, basis: "calendar" },
  },
  assignees: {},
  escalation: { level2_after_hours: 24, level2_basis: "business", level2_roles: ["general_manager", "gsm"], level1_users: {}, level2_users: [] },
  install_before_delivery: true,
  can_edit: canEdit,
  members: [{ user_id: "u1", role: "technician" }, { user_id: "u2", role: "used_car_manager" }],
});

const renderPanel = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <GetReadyPolicyPanel tenantId="t1" />
  </QueryClientProvider>,
);

beforeEach(() => rpc.mockReset());

describe("Get Ready policy panel", () => {
  it("shows the defaults read-only to people who cannot change them", async () => {
    rpc.mockResolvedValue({ data: POLICY(false), error: null });
    renderPanel();
    fireEvent.click(await screen.findByText("View deadlines, hours and escalation"));
    expect(screen.getByText(/Only the owner, an admin or the general manager/)).toBeTruthy();
    expect((screen.getByLabelText("Time zone") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save policy" })).toBeNull();
    expect(screen.getByText(/approval 4 business h/)).toBeTruthy();
  });

  it("validates, then saves the whole policy through the server", async () => {
    rpc.mockImplementation((f: string) =>
      Promise.resolve(f === "get_ready_policy_get" ? { data: POLICY(true), error: null } : { data: {}, error: null }));
    renderPanel();
    fireEvent.click(await screen.findByText("Deadlines, hours and escalation"));
    fireEvent.change(screen.getByLabelText("Saturday closes"), { target: { value: "07:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Saturday/);
    expect(rpc).not.toHaveBeenCalledWith("get_ready_policy_set", expect.anything());
    fireEvent.change(screen.getByLabelText("Saturday closes"), { target: { value: "14:00" } });
    fireEvent.change(screen.getByLabelText("Add a holiday"), { target: { value: "2026-12-25" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const svc = screen.getAllByRole("group").find((g) => g.querySelector("legend")?.textContent === "Service")!;
    fireEvent.click(svc.querySelector("input[type=checkbox]")!);
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith("get_ready_policy_set", expect.objectContaining({
      p_tenant: "t1",
      p_policy: expect.objectContaining({ holidays: ["2026-12-25"], assignees: { service: ["u1"] },
        targets: expect.objectContaining({ approval: { hours: 4, basis: "business" } }) }),
    })));
    expect(await screen.findByText(/Saved. New deadlines use this policy/)).toBeTruthy();
  });

  it("explains a refusal in plain words", async () => {
    rpc.mockImplementation((f: string) =>
      Promise.resolve(f === "get_ready_policy_get" ? { data: POLICY(true), error: null } : { data: null, error: { message: "not_authorized" } }));
    renderPanel();
    fireEvent.click(await screen.findByText("Deadlines, hours and escalation"));
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/owner, an admin or the general manager/);
  });
});
