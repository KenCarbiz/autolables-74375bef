import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderAdmin } from "@/test/adminRender";
import { createStudioFixtureTransport, studioFixture, studioRead } from "@/pages/admin/fixtures/MarketpassImageStudioFixtures";
import { resolveAdminTab } from "@/lib/admin/sections";
import { ADMIN_VIEWS } from "@/pages/admin/views";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import type { StudioFixture } from "./marketpass/useImageStudio";
import { cleanStartPreferenceIssue, CUSTOMER_ROOM_HOLD, USED_SOURCE_HOLD } from "@/lib/marketpass/studioDocument";

const tenant = vi.hoisted(() => ({ currentStore: null as null | { id: string; name: string } }));
vi.mock("@/contexts/TenantContext", () => ({ useTenant: () => tenant }));
import MarketpassImageStudioView from "./MarketpassImageStudioView";

// The document route here is the in-memory test stand-in from the fixtures,
// not PostgreSQL: these tests prove the screen's behaviour against the route
// contract. The real save path is pinned by supabase/tests/.../90_dealer_studio.sql.

const STATUS_SECTIONS = ["New vehicle factory imagery", "Pre-owned actual vehicle photography", "Certified pre-owned vehicles", "Geographic intelligence",
  "Seasonal backgrounds", "Dealership branding and showroom signage", "Distribution channels", "Retail Inventory Photography", "Individual VIN overrides"];
const mount = (data: StudioFixture) => {
  renderAdmin(<MarketpassImageStudioView />, { fixture: { label: "t", now: 0, views: { "marketpass-image-studio": data } } });
  return data;
};
const show = (key: string) => mount(studioFixture(key));
const card = (title: string) => screen.getByRole("heading", { name: title }).closest("section") as HTMLElement;
const ready = () => screen.findByText(/Saved settings, revision 3\./);
const saves = (f: StudioFixture) => (f.transport as unknown as { saves: unknown[] }).saves;

describe("MarketPASS Image Studio", () => {
  it("is a settings-manager tab under Documents next to MarketPASS Branding", () => {
    const r = resolveAdminTab("marketpass-image-studio");
    expect(r?.section.id).toBe("documents");
    expect(r?.tab.capabilities).toEqual(["can_manage_settings"]);
    expect(ADMIN_VIEWS["marketpass-image-studio"]).toBeTruthy();
  });

  it("renders every section with four separate states, Retail Inventory Photography on its own", async () => {
    show("mp-image-studio");
    await ready();
    for (const t of STATUS_SECTIONS) {
      const states = within(card(t)).getByRole("list", { name: "Status" });
      expect(states.querySelectorAll("[data-state]").length).toBe(4);
      expect(states.querySelector('[data-state="delivering"]')?.getAttribute("data-value")).toBe("no");
    }
    expect(within(card("Retail Inventory Photography")).getByRole("switch", { name: "Use retail inventory photography" })).not.toBeChecked();
    expect(within(card("Distribution channels")).getByRole("switch", { name: "Use cinematic imagery" })).toBeChecked();
    expect(card("Restore original photography")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /publish|generate|approve/i })).toBeNull();
  });

  it("shows six planned versions and separate Customer Room canvases without changing dealer settings", async () => {
    const f = show("mp-image-studio");
    await ready();
    const section = within(card("New artwork program"));
    for (const label of ["Frontal OEM building — daylight", "Angled OEM building — daylight", "Angled dealership — cinematic dusk", "Angled dealership — daylight", "Premium hero — daylight", "Premium hero — cinematic dusk"]) {
      expect(section.getByText(label)).toBeInTheDocument();
    }
    expect(section.getByText("780 × 576")).toBeInTheDocument();
    expect(section.getByText("1920 × 382")).toBeInTheDocument();
    expect(section.getByRole("status")).toHaveTextContent("remain locked");
    expect(section.getByText(/Previously generated artwork is excluded/)).toBeInTheDocument();
    expect(section.queryByRole("button")).toBeNull();
    expect(section.queryByRole("radio")).toBeNull();
    expect(saves(f)).toHaveLength(0);
  });

  it("verified New England climate shows only the reviewed snow months", async () => {
    show("mp-image-studio");
    await ready();
    const months = within(card("Geographic intelligence")).getByRole("list", { name: "Snow allowed by month" });
    expect(within(months).getAllByText("Snow ok").map((n) => n.parentElement?.textContent?.slice(0, 3))).toEqual(["Jan", "Feb", "Dec"]);
  });

  it("shows native master requirements separately from delivery status", async () => {
    show("mp-image-studio");
    await ready();
    const sizing = card("Native screen artwork profiles");
    expect(within(sizing).getAllByText(/Original photography\. No composition is chosen/).length).toBe(2);
    fireEvent.click(within(card("Dealership background composition")).getByRole("radio", { name: /MP-01/ }));
    fireEvent.click(within(card("Dealership background composition")).getByRole("radio", { name: /RI-02/ }));
    expect(within(sizing).getByText("1920 × 1080")).toBeTruthy();
    expect(within(sizing).getByText("3440 × 1440")).toBeTruthy();
    expect(within(sizing).getAllByText("1920 × 1280").length).toBe(2);
    expect(within(sizing).queryByText("780 × 576")).toBeNull();
    expect(within(sizing).getByText(/falls back to the original dealer photo\. No other size is substituted/)).toBeTruthy();
  });

  it("older servers without composition limits keep the legacy profile list", async () => {
    const read = studioRead("open");
    delete read.limits.compositions;
    delete read.limits.compositionCatalog;
    mount({ ...studioFixture("mp-image-studio"), transport: createStudioFixtureTransport(read) });
    await ready();
    expect(within(card("Native screen artwork profiles")).getByText("780 × 576")).toBeTruthy();
    expect(within(card("Dealership background composition")).queryByRole("radio", { name: /MP-01/ })).toBeNull();
  });

  it("holds newly granted Customer Room and representative modes while retaining the saved document", async () => {
    const read = studioRead("open");
    read.document.channels = ["marketpass"];
    read.limits.usedModes = ["original", "actual-enhanced", "representative", "intelligent"];
    read.limits.cpoModes = ["original", "actual-enhanced", "representative", "intelligent"];
    const f = mount({ ...studioFixture("mp-image-studio"), transport: createStudioFixtureTransport(read) });
    await ready();
    expect(within(card("Distribution channels")).getByRole("switch", { name: "Customer Room" })).toBeDisabled();
    expect(within(card("Distribution channels")).getByText(CUSTOMER_ROOM_HOLD)).toBeTruthy();
    for (const title of ["Pre-owned actual vehicle photography", "Certified pre-owned vehicles"]) {
      expect(within(card(title)).getByRole("radio", { name: /Representative imagery/ })).toBeDisabled();
      expect(within(card(title)).getByRole("radio", { name: /Intelligent selection/ })).toBeDisabled();
    }
    expect(saves(f)).toHaveLength(0);
  });

  it("allows removing a saved Customer Room selection without granting a new one", async () => {
    const f = show("mp-image-studio");
    await ready();
    const toggle = within(card("Distribution channels")).getByRole("switch", { name: "Customer Room" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/Saved settings, revision 4\./);
    expect(saves(f)[0]).toMatchObject({ channels: ["marketpass"] });
  });

  it("preflights held document mutations and never aliases Customer Room to MarketPASS", () => {
    const saved = studioRead("open").document;
    const baseline = { ...saved, channels: ["marketpass"] };
    expect(cleanStartPreferenceIssue({ ...baseline, channels: ["marketpass", "customer-room"] }, baseline)).toBe(CUSTOMER_ROOM_HOLD);
    expect(cleanStartPreferenceIssue({ ...baseline, usedMode: "representative" }, baseline)).toBe(USED_SOURCE_HOLD);
    expect(cleanStartPreferenceIssue({ ...baseline, cpoMode: "intelligent" }, baseline)).toBe(USED_SOURCE_HOLD);
    expect(cleanStartPreferenceIssue({ ...saved, channels: ["customer-room"], compositions: { marketpass: "MP-01", retailInventory: "default" } }, saved)).toMatch(/not a substitute/);
    expect(cleanStartPreferenceIssue(saved, saved)).toBeUndefined();
    expect(cleanStartPreferenceIssue(baseline, saved)).toBeUndefined();
  });

  describe("persistence", () => {
    it("saves independent building styles in the same revisioned document", async () => {
      const f = show("mp-image-studio");
      await ready();
      const styles = card("Dealership background composition");
      expect(within(styles).queryByRole("radio", { name: /MarketPASS Classic/ })).toBeNull();
      fireEvent.click(within(styles).getByRole("radio", { name: /MarketPASS Signature/ }));
      fireEvent.click(within(styles).getByRole("radio", { name: /Inventory OEM Signature/ }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/Saved settings, revision 4\./)).toBeTruthy();
      expect(saves(f)[0]).toMatchObject({ facades: { marketpass: "angled", retailInventory: "angled" }, compositions: { marketpass: "default", retailInventory: "default" } });
    });
    it("renders the four MarketPASS and four retail composition cards with their facts", async () => {
      show("mp-image-studio");
      await ready();
      const styles = card("Dealership background composition");
      for (const code of ["MP-01", "MP-02", "MP-03", "MP-04", "RI-01", "RI-02", "RI-03", "RI-04"]) expect(within(styles).getByRole("radio", { name: new RegExp(code) })).toBeInTheDocument();
      for (const code of ["MP-01", "MP-02", "MP-03", "MP-04"]) expect(within(styles).getByRole("radio", { name: new RegExp(code) })).toBeEnabled();
      for (const code of ["RI-01", "RI-02", "RI-03", "RI-04"]) expect(within(styles).getByRole("radio", { name: new RegExp(code) })).toBeDisabled();
      expect(within(styles).getAllByText(/Turn on retail inventory photography first/).length).toBeGreaterThan(0);
      expect(within(styles).getAllByRole("radio", { name: /^Default/ })).toHaveLength(2);
      expect(within(styles).getAllByText(/Angled building · Straight wheels · Cinematic scene · Right anchor/)).toHaveLength(1);
      expect(within(styles).getAllByText(/Straight-on building · Turned front wheels/)).toHaveLength(1);
      expect(within(styles).getAllByText(/pending the master-artwork specification/)).toHaveLength(8);
    });
    it("locks retail compositions when the retail family is not granted", async () => {
      const read = studioRead("open");
      read.limits.families.retailInventory = false;
      read.limits.compositions = { marketpass: read.limits.compositions!.marketpass, retailInventory: ["default"] };
      mount({ ...studioFixture("mp-image-studio"), transport: createStudioFixtureTransport(read) });
      await ready();
      const styles = card("Dealership background composition");
      for (const code of ["RI-01", "RI-02", "RI-03", "RI-04"]) expect(within(styles).getByRole("radio", { name: new RegExp(code) })).toBeDisabled();
      expect(within(styles).getByRole("radio", { name: /MP-01/ })).toBeEnabled();
    });
    it("choosing MP-02 is one change, locks the facade to the angle and saves both keys", async () => {
      const f = show("mp-image-studio");
      await ready();
      const styles = card("Dealership background composition");
      fireEvent.click(within(styles).getByRole("radio", { name: /MP-02/ }));
      expect(screen.getByText("1 unsaved change")).toBeTruthy();
      expect(within(styles).getByRole("radio", { name: /MarketPASS Signature/ })).toBeChecked();
      expect(within(styles).getByRole("radio", { name: /MarketPASS Signature/ })).toBeDisabled();
      expect(within(styles).getAllByText(/Set by MP-02/).length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/Saved settings, revision 4\./)).toBeTruthy();
      expect(saves(f)[0]).toMatchObject({ compositions: { marketpass: "MP-02", retailInventory: "default" }, facades: { marketpass: "angled" } });
    });
    it("an older server without composition limits omits the compositions key", async () => {
      const read = studioRead("open");
      delete read.limits.compositions;
      delete read.limits.compositionCatalog;
      const f = mount({ ...studioFixture("mp-image-studio"), transport: createStudioFixtureTransport(read) });
      await ready();
      fireEvent.click(within(card("Dealership background composition")).getByRole("radio", { name: /MarketPASS Signature/ }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/Saved settings, revision 4\./)).toBeTruthy();
      expect(saves(f)[0]).not.toHaveProperty("compositions");
      expect(saves(f)[0]).toMatchObject({ facades: { marketpass: "angled" } });
    });
    it("restricts both building styles when the rooftop is suspended", async () => {
      show("mp-image-studio-restricted");
      await ready();
      const styles = card("Dealership background composition");
      expect(within(styles).getByRole("radio", { name: /MarketPASS Signature/ })).toBeDisabled();
      expect(within(styles).getByRole("radio", { name: /Inventory OEM Signature/ })).toBeDisabled();
      expect(within(styles).getByRole("radio", { name: /MP-01/ })).toBeDisabled();
    });
    it("saves through the document route and shows the server-confirmed revision", async () => {
      const f = show("mp-image-studio");
      await ready();
      const retail = card("Retail Inventory Photography");
      fireEvent.click(within(retail).getByRole("switch", { name: "Use retail inventory photography" }));
      fireEvent.click(within(retail).getByRole("switch", { name: "Website vehicle detail (VDP)" }));
      expect(screen.getByText("2 unsaved changes")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/Saved settings, revision 4\./)).toBeTruthy();
      expect(screen.getByText(/Server confirmed revision 4\./)).toBeTruthy();
      expect(saves(f)).toHaveLength(1);
      expect(saves(f)[0]).toMatchObject({ families: { cinematic: true, retailInventory: true }, channels: ["marketpass", "customer-room", "website-vdp"] });
    });

    it("a stale revision is a conflict with a reload, and nothing is saved", async () => {
      const f = show("mp-image-studio");
      await ready();
      await f.transport!("/api/marketpass/admin/image-studio/a0000000-0000-4000-8000-0000000000a1/document",
        { method: "POST", body: JSON.stringify({ expectedRevision: "3", document: { ...studioRead("open").document, newMode: "original" }, reason: "other admin" }) });
      fireEvent.click(within(card("Certified pre-owned vehicles")).getByRole("radio", { name: /Enhanced actual photo/ }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/^Conflict: Image Studio was changed by someone else/)).toBeTruthy();
      expect(saves(f)).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Refresh and review" }));
      expect(await screen.findByText(/Saved settings, revision 4\./)).toBeTruthy();
      expect(within(card("New vehicle factory imagery")).getByRole("radio", { name: /Original photography/ })).toBeChecked();
      expect(within(card("Certified pre-owned vehicles")).getByRole("radio", { name: /Original photography/ })).toBeChecked();
    });

    it("a server refusal keeps the draft and shows the server's reason", async () => {
      const inner = createStudioFixtureTransport(studioRead("open"));
      const refusing: AdminTransport = async (path, init) => init.method === "POST"
        ? new Response(JSON.stringify({ error: "forbidden", message: "not permitted: channels.website-vdp: not granted for this rooftop" }), { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } })
        : inner(path, init);
      mount({ ...studioFixture("mp-image-studio"), transport: refusing });
      await ready();
      fireEvent.click(within(card("Pre-owned actual vehicle photography")).getByRole("radio", { name: /^Original photography/ }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/Save failed: not permitted: channels.website-vdp: not granted for this rooftop\. Your changes are kept\./)).toBeTruthy();
      expect(within(card("Pre-owned actual vehicle photography")).getByRole("radio", { name: /^Original photography/ })).toBeChecked();
    });

    it("validation: a manual season must be chosen before saving", async () => {
      show("mp-image-studio");
      await ready();
      const season = card("Seasonal backgrounds");
      fireEvent.click(within(season).getByRole("radio", { name: /Choose a season/ }));
      fireEvent.change(within(season).getByRole("combobox"), { target: { value: "" } });
      expect(screen.getByText(/Cannot review yet: choose a season for manual seasonal scenery/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    });
  });

  it("Super Admin restrictions lock controls with the reason", async () => {
    show("mp-image-studio");
    await ready();
    const used = card("Pre-owned actual vehicle photography");
    expect(within(used).getByRole("radio", { name: /Representative imagery/ })).toBeDisabled();
    expect(within(used).getByRole("radio", { name: /Enhanced actual photo/ })).toBeEnabled();
    expect(within(used).getAllByText("Not granted by the Super Admin for this rooftop.").length).toBeGreaterThan(0);
    expect(within(card("Retail Inventory Photography")).getByRole("switch", { name: "Authorized inventory feeds" })).toBeDisabled();
  });

  it("restricted rooftop: subscription and platform restrictions win and are named on every lock", async () => {
    show("mp-image-studio-restricted");
    expect(await screen.findByText(/Saved settings, revision 3\./)).toBeTruthy();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/no active subscription/);
    expect(alert.textContent).toMatch(/paused for the whole platform/);
    const factory = within(card("New vehicle factory imagery")).getByRole("radio", { name: /Approved factory imagery/ });
    expect(factory).toBeChecked();
    expect(within(card("Seasonal backgrounds")).getByRole("radio", { name: /Follow the rooftop/ })).toBeDisabled();
    expect(within(card("Retail Inventory Photography")).getAllByText("This rooftop has no active subscription.").length).toBeGreaterThan(0);
    expect(screen.getByText(/no, save again to re-apply/)).toBeTruthy();
  });

  it("read only for non-administrators: no save bar, every control disabled", async () => {
    show("mp-image-studio-readonly");
    await ready();
    expect(screen.getAllByText(/Read only: only dealer administrators can change Image Studio\./).length).toBeGreaterThan(1);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
    for (const s of screen.getAllByRole("switch")) expect(s).toBeDisabled();
    expect(screen.getByRole("button", { name: /Restore original photography/ })).toBeDisabled();
    expect(within(card("Seasonal backgrounds")).queryByText(/Snow scenes are not offered here/)).toBeTruthy();
  });

  it("unsaved changes are guarded on in-app navigation and on unload", async () => {
    show("mp-image-studio");
    await ready();
    const ev = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    fireEvent.click(within(card("Dealership branding and showroom signage")).getByRole("radio", { name: /No signage/ }));
    const ev2 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev2);
    expect(ev2.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: /Dealership identity/ }));
    expect(await screen.findByText("Leave without saving?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(within(card("Dealership branding and showroom signage")).getByRole("radio", { name: /No signage/ })).toBeChecked();
  });

  it("Unknown is never shown as zero or success", async () => {
    show("mp-image-studio-unsaved");
    expect(await screen.findByText(/Not saved yet: these are the platform defaults\./)).toBeTruthy();
    expect(screen.getByText(/Unknown \(never saved\)/)).toBeTruthy();
    document.body.innerHTML = "";
    show("mp-image-studio-restricted");
    await screen.findByText(/Saved settings, revision 3\./);
    expect(screen.getByText(/Climate: Unknown\./)).toBeTruthy();
    expect(screen.getByText(/Current season: Unknown until the rooftop climate is verified\./)).toBeTruthy();
  });

  it("VIN overrides accept only original photography or approved artwork for that exact VIN and channel", async () => {
    const f = show("mp-image-studio");
    await ready();
    const vin = card("Individual VIN overrides");
    fireEvent.click(within(vin).getByRole("button", { name: /JN1TESTADMN000002/ }));
    fireEvent.change(within(vin).getByRole("combobox", { name: "Channel" }), { target: { value: "marketpass" } });
    expect((within(vin).getByRole("option", { name: "Approved artwork for this VIN" }) as HTMLOptionElement).disabled).toBe(true);
    fireEvent.click(within(vin).getByRole("button", { name: /JN1TESTADMN000003/ }));
    fireEvent.change(within(vin).getByRole("combobox", { name: "Channel" }), { target: { value: "website-vdp" } });
    fireEvent.change(within(vin).getByRole("combobox", { name: "Show" }), { target: { value: "artwork" } });
    fireEvent.change(within(vin).getByRole("combobox", { name: "Artwork" }), { target: { value: "a0000000-0000-4000-8000-000000000013" } });
    fireEvent.click(within(vin).getByRole("button", { name: "Add override" }));
    expect(within(vin).getByRole("button", { name: "Remove" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/Saved settings, revision 4\./);
    expect(saves(f)[0]).toMatchObject({ vinOverrides: [
      { stayId: "a0000000-0000-4000-8000-000000000001", channel: "marketpass", choice: "artwork" },
      { stayId: "a0000000-0000-4000-8000-000000000003", vin: "JN1TESTADMN000003", channel: "website-vdp", choice: "artwork", renditionId: "a0000000-0000-4000-8000-000000000013" },
    ] });
  });

  it("VIN override row still opens a private preview only for reviewed artwork", async () => {
    show("mp-image-studio");
    await ready();
    const vin = card("Individual VIN overrides");
    fireEvent.click(within(vin).getByRole("button", { name: /JN1TESTADMN000001/ }));
    expect(within(vin).getAllByRole("button", { name: "Load private preview" })).toHaveLength(1);
    expect(within(vin).getByText(/Generated artwork suppressed/)).toBeTruthy();
  });

  it("restore original photography returns every choice to the defaults and saves", async () => {
    const f = show("mp-image-studio");
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /Restore original photography/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/Saved settings, revision 4\./);
    expect(saves(f)[0]).toMatchObject({ newMode: "original", usedMode: "original", cpoMode: "original", channels: [], vinOverrides: [],
      families: { cinematic: false, retailInventory: false }, season: { selection: "year-round" }, branding: { signage: "none", showroomUltrawide: false } });
  });

  it("without the document route every control is read-only, not a decorative switch", async () => {
    show("mp-image-studio-preview-only");
    expect((await screen.findAllByText(/Access to your saved settings was refused by the server\./)).length).toBeGreaterThan(1);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    for (const s of screen.getAllByRole("switch")) expect(s).toBeDisabled();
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
    tenant.currentStore = null;
  });
});
