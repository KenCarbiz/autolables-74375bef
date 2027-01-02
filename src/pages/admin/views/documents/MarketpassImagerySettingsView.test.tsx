import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderAdmin } from "@/test/adminRender";
import { resolveAdminTab } from "@/lib/admin/sections";
import { ADMIN_VIEWS } from "@/pages/admin/views";
import { GROUP, S1, S2, SCOPE, A, STORE, fake, type Fake } from "../../../platformConsole/views/marketpass/admin/testSupport";
import MarketpassImagerySettingsView from "./MarketpassImagerySettingsView";

vi.setConfig({ testTimeout: 15000 });

const setup = (over: Record<string, unknown> = {}) => fake({ "settings/scope": SCOPE, [`settings/stores/${S1}`]: STORE(), [`settings/stores/${S2}`]: STORE({ storeId: S2, storeName: "Sample South" }), [`settings/groups/${A}`]: GROUP, ...over });
const mount = (f: Fake) => renderAdmin(<MarketpassImagerySettingsView />, { fixture: { label: "t", now: 0, views: { "marketpass-imagery-settings": { transport: f.t } } } });
const ready = () => screen.findByRole("heading", { name: "Sample North: rooftop overrides" });
const row = (label: string) => within(screen.getByRole("group", { name: label }));
const save = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  const d = within(await screen.findByRole("dialog"));
  fireEvent.change(d.getByLabelText(/Reason/), { target: { value: "why" } });
  fireEvent.click(d.getByRole("button", { name: "Save settings" }));
};

describe("MarketPASS imagery settings", () => {
  it("is a settings-manager tab under Documents", () => {
    expect(resolveAdminTab("marketpass-imagery-settings")?.section.id).toBe("documents");
    expect(ADMIN_VIEWS["marketpass-imagery-settings"]).toBeTruthy();
  });
  it("says it is not connected when the route flag is off", () => {
    renderAdmin(<MarketpassImagerySettingsView />);
    expect(screen.getByText("Imagery settings are not connected")).toBeTruthy();
  });
  it("shows what is in effect, where it comes from and why a choice is not in effect", async () => {
    mount(setup());
    await ready();
    const n = row("New vehicle imagery");
    expect(n.getByText(/In effect: Original photography/)).toBeTruthy();
    expect(n.getByText(/Chosen by: This rooftop/)).toBeTruthy();
    expect(n.getByText("Customer delivery is locked in this build.")).toBeTruthy();
    expect(row("Used vehicle imagery").getByText(/Chosen by: Dealer group/)).toBeTruthy();
    expect(row("Season").getByText(/Chosen by: Platform default/)).toBeTruthy();
    expect(row("Used vehicle artwork").getByText(/From: Dealer group/)).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Representative/ })).toBeNull();
  });
  it("draws a platform-closed control as closed, and an ungranted value as unavailable with the reason", async () => {
    mount(setup());
    await ready();
    for (const label of ["Certified pre-owned imagery", "Certified pre-owned artwork"]) {
      expect(row(label).getByText("Closed by the platform")).toBeTruthy();
      expect(row(label).queryByRole("combobox")).toBeNull();
    }
    expect(row("Used vehicle imagery").getByRole("option", { name: "Enhanced actual photo" })).toBeDisabled();
    expect(row("Used vehicle imagery").getByText(/not granted used photo enhancement/)).toBeTruthy();
  });
  it("saves all seven keys with the expected revision, replacing a value no longer permitted with inherit", async () => {
    const stored = STORE();
    const f = setup({ [`settings/stores/${S1}`]: { ...stored, override: { ...stored.override, cpoMode: "actual-enhanced" } } });
    mount(f);
    await ready();
    expect(row("Certified pre-owned imagery").getByText(/Saving stores Inherit for it/)).toBeTruthy();
    fireEvent.change(row("Season").getByRole("combobox"), { target: { value: "automatic" } });
    await save();
    expect(await screen.findByText(/Settings confirmed by the server · revision 9\./)).toBeTruthy();
    expect(f.posts[0]).toEqual({ path: `settings/stores/${S1}`, body: { expectedRevision: "2", reason: "why", document: { newMode: "factory", usedMode: null, cpoMode: null, seasonMode: "automatic", newEligible: null, usedEligible: null, cpoEligible: null } } });
    expect(f.gets.filter((g) => g === `settings/stores/${S1}`)).toHaveLength(2);
  });
  it.each([
    [{ status: 403, error: "forbidden", message: "not authorized" }, "The server refused this account or this choice. Nothing was saved."],
    [{ status: 409, error: "stale", message: "stale revision" }, "Someone changed this first. Nothing was saved."],
    [{ status: 422, error: "invalid", message: "invalid field" }, "The server did not accept the values. Nothing was saved."],
    [{ status: 502, error: "unavailable", message: "no" }, "The result was not verified."],
    ["network" as const, "No answer from the server."],
  ])("a refused save (%o) is reported and the draft kept", async (failure, sentence) => {
    const f = setup();
    f.fail = failure;
    mount(f);
    await ready();
    fireEvent.change(row("Season").getByRole("combobox"), { target: { value: "automatic" } });
    await save();
    expect((await screen.findByRole("alert")).textContent).toContain(sentence);
    expect(row("Season").getByRole("combobox")).toHaveValue("automatic");
    expect(screen.queryByText(/confirmed by the server/)).toBeNull();
  });
  it("edits the group and shows what rooftops inherit", async () => {
    const f = setup();
    mount(f);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /Dealer group settings/ }));
    await screen.findByRole("heading", { name: "Sample Group: group settings" });
    expect(row("Used vehicle imagery").getByText(/From: Dealer group/)).toBeTruthy();
    expect(row("New vehicle imagery").getByText(/Rooftops inherit: Original photography/)).toBeTruthy();
    fireEvent.change(row("Used vehicle artwork").getByRole("combobox"), { target: { value: "false" } });
    await save();
    await waitFor(() => expect(f.posts[0]?.path).toBe(`settings/groups/${A}`));
    expect((f.posts[0].body.document as Record<string, unknown>).usedEligible).toBe(false);
  });
  it("asks before leaving unsaved changes", async () => {
    mount(setup());
    await ready();
    fireEvent.change(row("Season").getByRole("combobox"), { target: { value: "automatic" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample South/ }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Sample North: rooftop overrides")).toBeTruthy();
    expect(screen.queryByText("Sample South: rooftop overrides")).toBeNull();
  });
  it("is read only where the server says so", async () => {
    mount(setup({ [`settings/stores/${S1}`]: STORE({ canEdit: false }) }));
    await ready();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText(/your role does not let you save/)).toBeTruthy();
  });
  it("says so when nothing is assigned, and when the read is refused", async () => {
    const first = mount(setup({ "settings/scope": { superAdmin: false, groups: [] } }));
    expect(await screen.findByText("No rooftop is assigned to you")).toBeTruthy();
    first.unmount();
    const f = setup();
    f.readFail = 403;
    mount(f);
    expect(await screen.findByText("Access refused")).toBeTruthy();
  });
});
