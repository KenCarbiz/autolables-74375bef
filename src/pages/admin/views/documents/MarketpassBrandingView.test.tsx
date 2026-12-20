import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderAdmin } from "@/test/adminRender";
import { resolveAdminTab, ADMIN_SECTIONS } from "@/lib/admin/sections";
import { ADMIN_CATEGORIES } from "@/lib/admin/categories";
import { ADMIN_VIEWS } from "@/pages/admin/views";

vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => ({ tenant: null, currentStore: null }) }));
import MarketpassBrandingView from "./MarketpassBrandingView";

const GROUP = "3f0f97f5-4151-4e32-88ef-e2d6fc5a3142";
const HARTFORD = "45cdc1e0-7e88-4b44-9d07-27369d74ab21";
const WALLINGFORD = "e400e636-0909-4b36-822e-caa2b5ae7381";

const scopes = (over: Record<string, unknown> = {}) => ({
  tenant_id: GROUP, tenant_name: "Harte Auto Group", current_store_id: HARTFORD,
  system_id: null, system_revision: 0, group_id: "v-oem-admin", group_revision: 1, group_effective_id: "v-oem-admin",
  stores: [
    { store_id: WALLINGFORD, name: "George Harte INFINITI", city: "Wallingford", state: "CT", override_id: null, override_revision: 0, effective_id: "v-oem-admin", source: "group" },
    { store_id: HARTFORD, name: "Harte INFINITI", city: "Hartford", state: "CT", override_id: null, override_revision: 0, effective_id: "v-oem-admin", source: "group" },
  ],
  can_edit_rooftop: true, can_edit_group: true, can_edit_system: false, ...over,
});
const mount = (data: Record<string, unknown>) =>
  renderAdmin(<MarketpassBrandingView />, { fixture: { label: "t", now: 0, views: { "marketpass-branding": data } } });
const radios = () => screen.getAllByRole("radio") as HTMLInputElement[];
const allShapes = () => {
  const ids: string[] = [];
  for (const tab of ["Vertical", "Square", "Wide"]) {
    fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${tab}`) }));
    for (const r of radios()) if (r.value !== "legacy-panel") ids.push(r.value);
  }
  return ids;
};

describe("MarketPASS Branding placement", () => {
  it("sits in the MarketPASS admin section directly below MarketPASS Image Studio", () => {
    const docs = ADMIN_CATEGORIES.find((c) => c.id === "documents")!;
    const mp = docs.groups.find((g) => g.title === "MarketPASS")!;
    expect(mp.rows.map((r) => r.key)).toEqual(["marketpass-image-studio", "marketpass-branding"]);
    expect(docs.groups.flatMap((g) => g.rows.map((r) => r.key)).filter((k) => k === "marketpass-branding")).toHaveLength(1);
    const tabs = ADMIN_SECTIONS.find((s) => s.id === "documents")!.tabs.map((t) => t.id);
    expect(tabs.indexOf("marketpass-branding")).toBe(tabs.indexOf("marketpass-image-studio") + 1);
    expect(resolveAdminTab("marketpass-branding")?.tab.capabilities).toEqual(["can_manage_settings"]);
    expect(ADMIN_VIEWS["marketpass-branding"]).toBeTruthy();
  });
});

describe("MarketPASS Branding per rooftop", () => {
  it("opens on the current rooftop, shows what it inherits, and offers all 25 designs to an authorized admin", () => {
    mount(scopes());
    expect(screen.getByRole("button", { name: "This rooftop" })).toHaveAttribute("aria-pressed", "true");
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(HARTFORD);
    expect(screen.getByText(/Inherited from the dealer group/)).toBeInTheDocument();
    const ids = allShapes();
    expect(new Set(ids).size).toBe(25);
    expect(screen.getByRole("group", { name: "MarketPASS design" })).not.toBeDisabled();
    for (const r of radios()) expect(r.disabled).toBe(false);
  });

  it("shows a rooftop's own choice and lists it on the dealer group level", () => {
    const s = scopes();
    (s.stores as Array<Record<string, unknown>>)[1] = { ...(s.stores as Array<Record<string, unknown>>)[1], override_id: "w-oem-board", override_revision: 1, effective_id: "w-oem-board", source: "rooftop" };
    mount(s);
    expect(screen.getByText(/Chosen for this rooftop/)).toBeInTheDocument();
    expect(radios().find((r) => r.value === "w-oem-board")?.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Dealer group" }));
    expect(screen.getByText(/Rooftops with their own choice keep it: Harte INFINITI, Factory Split \(Wide\)/)).toBeInTheDocument();
  });

  it("locks every design for a role that cannot edit", () => {
    mount(scopes({ can_edit_rooftop: false, can_edit_group: false }));
    expect(screen.getByText(/Your role can view MarketPASS Branding but not change it/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "MarketPASS design" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("falls back to the dealer group level on a server without rooftop settings", () => {
    mount({ tenant_id: GROUP, tenant_name: "Harte Auto Group", override_id: "v-oem-admin", override_revision: 1, system_id: null, system_revision: 0,
      effective_id: "v-oem-admin", source: "dealership", can_edit_dealership: true, can_edit_system: false });
    expect(screen.queryByRole("button", { name: "This rooftop" })).toBeNull();
    expect(screen.getByText(/Rooftop choices are not installed on the server yet/)).toBeInTheDocument();
  });
});
