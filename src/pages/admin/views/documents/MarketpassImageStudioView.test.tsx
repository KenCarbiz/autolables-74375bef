import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderAdmin } from "@/test/adminRender";
import { MARKETPASS_IMAGE_STUDIO_FIXTURES } from "@/pages/admin/fixtures/MarketpassImageStudioFixtures";
import { resolveAdminTab } from "@/lib/admin/sections";
import { ADMIN_VIEWS } from "@/pages/admin/views";

const tenant = vi.hoisted(() => ({ currentStore: null as null | { id: string; name: string } }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => tenant }));
import MarketpassImageStudioView from "./MarketpassImageStudioView";

const SECTIONS = ["New vehicle factory imagery", "Pre-owned actual vehicle photography", "Certified pre-owned vehicles", "Geographic intelligence",
  "Automatic seasonal backgrounds", "Dealership branding and showroom signage", "Distribution channels", "Individual VIN overrides"];
const show = (key: string) => renderAdmin(<MarketpassImageStudioView />, { fixture: MARKETPASS_IMAGE_STUDIO_FIXTURES[key].fixture });
const card = (title: string) => screen.getByRole("heading", { name: title }).closest("section") as HTMLElement;

describe("MarketPASS Image Studio", () => {
  it("is a settings-manager tab under Documents next to MarketPASS Branding", () => {
    const r = resolveAdminTab("marketpass-image-studio");
    expect(r?.section.id).toBe("documents");
    expect(r?.tab.capabilities).toEqual(["can_manage_settings"]);
    expect(ADMIN_VIEWS["marketpass-image-studio"]).toBeTruthy();
  });

  it("renders the eight independent sections, each with four separate states", () => {
    show("mp-image-studio");
    for (const t of SECTIONS) {
      const c = card(t);
      const states = within(c).getByRole("list", { name: "Status" });
      expect(states.querySelectorAll("[data-state]").length).toBe(4);
      expect(states.querySelector('[data-state="delivering"]')?.getAttribute("data-value")).toBe("no");
    }
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /save|publish|generate|approve/i })).toBeNull();
  });

  it("verified New England climate shows only the reviewed snow months", () => {
    show("mp-image-studio");
    const months = within(card("Geographic intelligence")).getByRole("list", { name: "Snow allowed by month" });
    const snow = within(months).getAllByText("Snow ok").map((n) => n.parentElement?.textContent?.slice(0, 3));
    expect(snow).toEqual(["Jan", "Feb", "Dec"]);
  });

  it("disables choices the Super Admin did not grant and explains why", () => {
    show("mp-image-studio");
    const used = card("Pre-owned actual vehicle photography");
    expect(within(used).getByRole("radio", { name: /Representative imagery/ })).toBeDisabled();
    expect(within(used).getByRole("radio", { name: /Enhanced actual photo/ })).toBeEnabled();
    const channels = card("Distribution channels");
    expect(within(channels).getByRole("switch", { name: "Social media" })).toBeDisabled();
    expect(within(channels).getByRole("switch", { name: "MarketPASS" })).toBeChecked();
  });

  it("keeps edits as a local draft that can be discarded", () => {
    show("mp-image-studio");
    const sw = within(card("Distribution channels")).getByRole("switch", { name: "Website vehicle detail" });
    fireEvent.click(sw);
    expect(sw).toBeChecked();
    expect(screen.getByText("Unsaved draft.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(within(card("Distribution channels")).getByRole("switch", { name: "Website vehicle detail" })).not.toBeChecked();
  });

  it("restricted rooftop: Super Admin and subscription win over saved choices", () => {
    show("mp-image-studio-restricted");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/no active subscription/);
    expect(alert.textContent).toMatch(/paused for the whole platform/);
    expect(alert.textContent).toMatch(/predate a Super Admin change/);
    for (const t of SECTIONS.filter((s) => s !== "Dealership branding and showroom signage")) {
      expect(card(t).querySelector('[data-state="authorized"]')?.getAttribute("data-value")).toBe("no");
    }
    expect(within(card("Automatic seasonal backgrounds")).getByRole("switch")).toBeDisabled();
    expect(within(card("New vehicle factory imagery")).getByRole("radio", { name: /Approved factory imagery/ })).toBeDisabled();
    expect(within(card("New vehicle factory imagery")).getByRole("radio", { name: /Original photography/ })).toBeEnabled();
  });

  it("VIN override row opens a private preview only for reviewed artwork", () => {
    show("mp-image-studio");
    const vin = card("Individual VIN overrides");
    fireEvent.click(within(vin).getByRole("button", { name: /JN1TESTADMN000001/ }));
    expect(within(vin).getAllByRole("button", { name: "Load private preview" })).toHaveLength(1);
    expect(within(vin).getByText(/Generated artwork suppressed/)).toBeTruthy();
    fireEvent.click(within(vin).getByRole("button", { name: /JN1TESTADMN000002/ }));
    expect(within(vin).getByText(/has no override/)).toBeTruthy();
    expect(within(vin).queryByRole("button", { name: "Load private preview" })).toBeNull();
  });

  it("a server answer for another rooftop is rejected, not shown", () => {
    show("mp-image-studio-invalid");
    expect(screen.getByText("Image Studio could not be read")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Distribution channels" })).toBeNull();
  });

  it("live mode without the route switch says not connected and makes no request", () => {
    const f = vi.spyOn(globalThis, "fetch");
    tenant.currentStore = { id: "70000000-0000-4000-8000-000000000001", name: "Example" };
    renderAdmin(<MarketpassImageStudioView />);
    expect(screen.getByText("Image Studio is not connected")).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
    f.mockRestore();
  });
});
