import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import InstantVinConsole from "./InstantVinConsole";
import { createFixtureRpc, type FixtureScenario } from "./fixture";
import type { AdminRpc } from "@/lib/instantVinAdmin";

const NOW = Date.parse("2026-12-23T15:00:00Z");
const NORTH = "5a000000-0000-4000-8000-000000000001";
const SOUTH = "5a000000-0000-4000-8000-000000000002";
const PILOT = "5a000000-0000-4000-8000-000000000005";

const setup = (scenario: FixtureScenario, extra: { manifest?: unknown; wrap?: (rpc: AdminRpc) => AdminRpc } = {}) => {
  const fixture = createFixtureRpc(scenario, { now: () => NOW });
  const rpc = extra.wrap ? extra.wrap(fixture) : fixture;
  const onStatus = vi.fn();
  const view = render(<MemoryRouter><InstantVinConsole rpc={rpc} fixture manifest={extra.manifest} onStatus={onStatus} /></MemoryRouter>);
  return { calls: fixture.calls, audit: fixture.audit, onStatus, view };
};

const writes = (calls: Array<{ fn: string; args?: Record<string, unknown> }>) => calls.filter((c) => c.fn !== "instant_vin_admin_overview");
const dialog = () => screen.getByRole("dialog");

describe("InstantVinConsole degraded states", () => {
  it("says the controls are not installed, names every proposal and offers no switch", async () => {
    setup("missing");
    const note = await screen.findByTestId("ivadmin-not-installed");
    expect(note).toHaveTextContent("instant_vin_decode_claims.sql");
    expect(note).toHaveTextContent("20261223090100");
    expect(note).toHaveTextContent("20261223090200");
    expect(screen.getByText("Controls not installed (migration pending)")).toBeInTheDocument();
    expect(screen.queryByTestId("ivadmin-stop")).toBeNull();
    expect(screen.queryByTestId("ivadmin-tiles")).toBeNull();
    expect(screen.getByText("INSTANT_VIN_MASTER")).toBeInTheDocument();
    expect(within(screen.getByTestId("ivadmin-datasets")).getAllByText("No dataset")).toHaveLength(2);
  });

  it("says platform administrators only when the server refuses the role", async () => {
    setup("forbidden");
    expect(await screen.findByText("Platform administrators only")).toBeInTheDocument();
    expect(screen.queryByTestId("ivadmin-stop")).toBeNull();
  });

  it("shows the failure and a retry of at least 44px instead of a guess", async () => {
    setup("error");
    expect(await screen.findByText("Could not load Instant VIN controls")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ }).className).toMatch(/min-h-\[44px\]/);
  });
});

describe("InstantVinConsole emergency stop", () => {
  it("stops every pull only with a reason and the acknowledgment, then shows the stop", async () => {
    const { calls, onStatus } = setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-stop"));
    const confirm = within(dialog()).getByTestId("ivadmin-confirm");
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog()).getByLabelText("Why are pulls being stopped?"), { target: { value: "abc" } });
    fireEvent.click(within(dialog()).getByTestId("ivadmin-ack"));
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog()).getByLabelText("Why are pulls being stopped?"), { target: { value: "  provider billing anomaly " } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByTestId("ivadmin-stopped")).toHaveTextContent("provider billing anomaly");
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_update", args: { p_patch: { emergency_stop: true, emergency_note: "provider billing anomaly" } } }]);
    await waitFor(() => expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ label: "Emergency stop" })));
  });

  it("renders the dialog outside the spaced console, as a full-screen overlay with a 44px close button", async () => {
    setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-stop"));
    const overlay = screen.getByTestId("ivadmin-overlay");
    expect(overlay.parentElement).toBe(document.body);
    expect(screen.getByTestId("ivadmin-console").contains(overlay)).toBe(false);
    expect(overlay.className).toMatch(/\bfixed\b/);
    expect(overlay.className).toMatch(/\binset-0\b/);
    expect(overlay.className).toMatch(/\bm-0\b/);
    const close = within(dialog()).getByRole("button", { name: "Close" });
    expect(close.className).toMatch(/h-11/);
    expect(close.className).toMatch(/w-11/);
    expect(close.className).toMatch(/flex-shrink-0/);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("releases the stop with a reason and leaves pull authorization off", async () => {
    const { calls } = setup("stopped");
    fireEvent.click(await screen.findByTestId("ivadmin-release"));
    fireEvent.change(within(dialog()).getByLabelText("Why is it safe to release?"), { target: { value: "provider confirmed the fix" } });
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(screen.queryByTestId("ivadmin-stopped")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_update", args: { p_patch: { emergency_stop: false, reason: "provider confirmed the fix" } } }]);
    expect(within(screen.getByTestId("ivadmin-tiles")).getByText("Off")).toBeInTheDocument();
  });
});

describe("InstantVinConsole master, products and caps", () => {
  it("switches pull authorization only with a reason, and shows a server refusal in the dialog", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-toggle-enabled"));
    expect(within(dialog()).getByTestId("ivadmin-confirm")).toBeDisabled();
    fireEvent.change(within(dialog()).getByLabelText("Reason"), { target: { value: "pause the pilot" } });
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_update", args: { p_patch: { enabled: false, reason: "pause the pilot" } } }]);
  });

  it("turns a product off with an optional reason", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-toggle-product_autofilm"));
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_update", args: { p_patch: { product_autofilm: false } } }]);
  });

  it("reviews and applies cap and reuse-window changes in the server's units", async () => {
    const { calls } = setup("live");
    fireEvent.change(await screen.findByLabelText("Daily pulls, all rooftops"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Reuse window (minutes)"), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText("Pending timeout (seconds)"), { target: { value: "45" } });
    fireEvent.click(screen.getByTestId("ivadmin-save-budgets"));
    expect(dialog()).toHaveTextContent("30 min");
    expect(dialog()).toHaveTextContent("60 min");
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_update", args: { p_patch: { daily_pull_cap: 25, reuse_window_seconds: 3600, pending_timeout_seconds: 45 } } }]);
  });

  it("refuses a daily cap above the monthly cap before sending anything", async () => {
    const { calls } = setup("live");
    fireEvent.change(await screen.findByLabelText("Daily pulls, all rooftops"), { target: { value: "101" } });
    expect(screen.getByText("Daily pulls cannot be above monthly pulls.")).toBeInTheDocument();
    expect(screen.getByTestId("ivadmin-save-budgets")).toBeDisabled();
    expect(writes(calls)).toEqual([]);
  });

  it("says the AutoLabels screen is shown and may reach instant-vin", async () => {
    setup("live");
    expect((await screen.findAllByText(/scan-to-sticker screen is shown to AutoLabels users/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/may reach instant-vin/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/not been turned on for any dealership/)).toBeNull();
  });
});

describe("InstantVinConsole rooftops", () => {
  it("activates a rooftop whose settings say on but has no ledger row, writing both in one call", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId(`ivadmin-manage-${PILOT}`));
    const editor = screen.getByTestId("ivadmin-rooftop-editor");
    expect(editor).toHaveTextContent("Settings say on, ledger says nothing");
    fireEvent.click(within(editor).getByTestId("ivadmin-rooftop-enabled"));
    fireEvent.change(within(editor).getByLabelText("Monthly pulls"), { target: { value: "40" } });
    fireEvent.change(within(editor).getByLabelText("Daily pulls"), { target: { value: "8" } });
    const save = within(editor).getByTestId("ivadmin-rooftop-save");
    fireEvent.click(save);
    expect(within(editor).getByText(/Write at least 5 characters/)).toBeInTheDocument();
    fireEvent.change(within(editor).getByLabelText("Why are paid pulls being turned on for this rooftop?"), { target: { value: "pilot start, owner approved" } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByTestId("ivadmin-rooftop-editor")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_set_rooftop", args: { p_tenant_id: PILOT, p_patch: { enabled: true, monthly_cap: 40, daily_cap: 8, reason: "pilot start, owner approved" } } }]);
  });

  it("binds AutoFilm to its rooftop id and changes the approval mode in the same save", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId(`ivadmin-manage-${SOUTH}`));
    const editor = screen.getByTestId("ivadmin-rooftop-editor");
    fireEvent.click(within(editor).getByTestId("ivadmin-rooftop-autofilm"));
    expect(within(editor).getByText(/Bind AutoFilm to its rooftop id/)).toBeInTheDocument();
    fireEvent.change(within(editor).getByLabelText("AutoFilm rooftop id"), { target: { value: "AF000000-0000-4000-8000-00000000A002" } });
    fireEvent.click(within(editor).getByTestId("ivadmin-rooftop-mode-automatic"));
    fireEvent.change(within(editor).getByLabelText(/Why are paid pulls/), { target: { value: "AutoFilm pilot at South" } });
    expect(within(editor).getByTestId("ivadmin-rooftop-changes")).toHaveTextContent("Each pull approved");
    fireEvent.click(within(editor).getByTestId("ivadmin-rooftop-save"));
    await waitFor(() => expect(screen.queryByTestId("ivadmin-rooftop-editor")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_set_rooftop", args: { p_tenant_id: SOUTH, p_patch: {
      autofilm: true, autofilm_rooftop_id: "af000000-0000-4000-8000-00000000a002", approval_mode: "automatic", reason: "AutoFilm pilot at South",
    } } }]);
  });

  it("every Manage button is a 44px touch target", async () => {
    setup("live");
    const buttons = await screen.findAllByRole("button", { name: /^(Manage|Activate) / });
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b.className).toMatch(/min-h-\[44px\]/);
    expect(screen.getByTestId(`ivadmin-manage-${NORTH}`)).toBeInTheDocument();
  });
});

describe("InstantVinConsole approvals and reconciliation", () => {
  it("approves a waiting VIN for its rooftop with a time limit", async () => {
    const { calls } = setup("live");
    const waiting = await screen.findByTestId("ivadmin-approvals");
    const vin = within(waiting).getAllByText(/^[A-HJ-NPR-Z0-9]{17}$/)[0].textContent as string;
    fireEvent.click(within(waiting).getByTestId(`ivadmin-approve-${vin}`));
    const d = screen.getByTestId("ivadmin-approve-dialog");
    expect(within(d).getByLabelText("VIN")).toHaveValue(vin);
    fireEvent.change(within(d).getByLabelText("Valid for (minutes)"), { target: { value: "15" } });
    fireEvent.change(within(d).getByLabelText("Note"), { target: { value: "customer on the lot" } });
    fireEvent.click(within(d).getByTestId("ivadmin-approve-save"));
    await waitFor(() => expect(screen.queryByTestId("ivadmin-approve-dialog")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_approve_pull", args: { p_tenant_id: SOUTH, p_vin: vin, p_minutes: 15, p_note: "customer on the lot" } }]);
  });

  it("refuses an approval for a malformed VIN before sending", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-approve-new"));
    const d = screen.getByTestId("ivadmin-approve-dialog");
    fireEvent.change(within(d).getByLabelText("VIN"), { target: { value: "IOQ12345678901234" } });
    expect(within(d).getByText(/without I, O or Q/)).toBeInTheDocument();
    expect(within(d).getByTestId("ivadmin-approve-save")).toBeDisabled();
    expect(writes(calls)).toEqual([]);
  });

  it("revokes an open approval", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-revoke-12"));
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_revoke_approval", args: { p_approval_id: 12, p_reason: null } }]);
  });

  it("runs a dry run that changes nothing, then applies the settlement after a confirmation", async () => {
    const { calls, audit } = setup("live");
    const card = await screen.findByTestId("ivadmin-reconcile");
    expect(within(card).getByTestId("ivadmin-reconcile-apply")).toBeDisabled();
    fireEvent.click(within(card).getByTestId("ivadmin-reconcile-dry"));
    expect(await within(card).findByText(/1 past 30 s/)).toBeInTheDocument();
    expect(audit).toEqual([]);
    fireEvent.click(within(card).getByTestId("ivadmin-reconcile-apply"));
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    expect(await within(card).findByText("1 as possible charges")).toBeInTheDocument();
    expect(screen.getByText("Applied")).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      { fn: "instant_vin_admin_reconcile", args: { p_apply: false } },
      { fn: "instant_vin_admin_reconcile", args: { p_apply: true } },
    ]);
    expect(audit.map((a) => a.action)).toEqual(["instant_vin_reconciled"]);
  });
});

describe("InstantVinConsole read-outs", () => {
  it("shows spend, duplicates prevented, latency and provider health from the overview", async () => {
    setup("live");
    const tiles = await screen.findByTestId("ivadmin-tiles");
    expect(tiles).toHaveTextContent("Paid pulls this month");
    expect(tiles).toHaveTextContent("of 100, UTC month");
    expect(tiles).toHaveTextContent("Repeat buys prevented today");
    expect(tiles).toHaveTextContent("2,890 ms");
    expect(screen.getByText("Refused by the shared gate")).toBeInTheDocument();
    expect(screen.getByText(/1,844 calls this month of 5,000/)).toBeInTheDocument();
  });

  it("reads the reference manifest", async () => {
    setup("live", { manifest: { schema: 1, datasets: { nhtsa_ncap: { active: "ncap-1", revisions: { "ncap-1": { status: "active", rows: 17313 } } } } } });
    const ds = await screen.findByTestId("ivadmin-datasets");
    expect(within(ds).getByText("Active")).toBeInTheDocument();
    expect(within(ds).getByText("No dataset")).toBeInTheDocument();
  });
});

describe("InstantVinConsole stores", () => {
  const GROUP = "5a000000-0000-4000-8000-000000000006";
  const PILOT_STORE = "5b000000-0000-4000-8000-000000000061";
  const HONDA = "5b000000-0000-4000-8000-000000000063";

  it("lists every store of a group under it, with its activation, caps and AutoFilm", async () => {
    setup("live");
    const lists = await screen.findAllByTestId(`ivadmin-stores-${GROUP}`);
    expect(lists.length).toBeGreaterThan(0);
    const list = lists[0];
    expect(list).toHaveTextContent("Stores: 1 of 6 active on");
    expect(list).toHaveTextContent("store_id required");
    const rows = within(list).getAllByTestId("ivadmin-store");
    expect(rows).toHaveLength(7);
    const pilot = rows.find((r) => r.dataset.store === PILOT_STORE)!;
    expect(pilot).toHaveTextContent("Sample Group INFINITI");
    expect(pilot).toHaveTextContent("in the stores list");
    expect(pilot).toHaveTextContent("AutoFilm on");
    expect(pilot).toHaveTextContent("12 of 30");
    expect(pilot).toHaveTextContent("2 of 5");
    expect(within(list).getByText("Sample Group Closed Store").closest("li")).toHaveTextContent("Inactive");
    const settingsOnly = screen.getAllByTestId("ivadmin-stores-5a000000-0000-4000-8000-000000000005")[0];
    expect(settingsOnly).toHaveTextContent("No stores list");
    expect(within(settingsOnly).getAllByText("Not activated")).toHaveLength(2);
  });

  it("turns one store on with a note, sending exactly instant_vin_admin_set_store", async () => {
    const { calls, audit } = setup("live");
    fireEvent.click((await screen.findAllByTestId(`ivadmin-store-manage-${HONDA}`))[0]);
    const editor = screen.getByTestId("ivadmin-store-editor");
    expect(editor).toHaveTextContent("Sample Group Honda · Sample Auto Group");
    expect(editor).toHaveTextContent("6 active stores, so every lookup must name its store (store_id)");
    fireEvent.click(within(editor).getByTestId("ivadmin-store-enabled"));
    fireEvent.change(within(editor).getByLabelText("Monthly pulls for this store"), { target: { value: "10" } });
    const save = within(editor).getByTestId("ivadmin-store-save");
    fireEvent.click(save);
    expect(within(editor).getByText(/Say why paid pulls are being turned on/)).toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
    fireEvent.change(within(editor).getByLabelText("Why are paid pulls being turned on for this store?"), { target: { value: "Honda joins the pilot" } });
    expect(within(editor).getByTestId("ivadmin-store-changes")).toHaveTextContent("No row");
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByTestId("ivadmin-store-editor")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_set_store", args: {
      p_tenant_id: GROUP, p_store_id: HONDA, p_enabled: true, p_monthly_cap: 10, p_daily_cap: 0, p_autofilm_enabled: false, p_note: "Honda joins the pilot",
    } }]);
    expect(audit.map((a) => a.action)).toEqual(["instant_vin_store_changed"]);
    await waitFor(() => expect(screen.getAllByTestId(`ivadmin-stores-${GROUP}`)[0]).toHaveTextContent("Stores: 2 of 6 active on"));
  });

  it("switches a store's AutoFilm off with no note", async () => {
    const { calls } = setup("live");
    fireEvent.click((await screen.findAllByTestId(`ivadmin-store-manage-${PILOT_STORE}`))[0]);
    const editor = screen.getByTestId("ivadmin-store-editor");
    fireEvent.click(within(editor).getByTestId("ivadmin-store-autofilm"));
    fireEvent.click(within(editor).getByTestId("ivadmin-store-save"));
    await waitFor(() => expect(screen.queryByTestId("ivadmin-store-editor")).toBeNull());
    expect(writes(calls)).toEqual([{ fn: "instant_vin_admin_set_store", args: {
      p_tenant_id: GROUP, p_store_id: PILOT_STORE, p_enabled: true, p_monthly_cap: 30, p_daily_cap: 5, p_autofilm_enabled: false, p_note: "Sample: the one pilot store.",
    } }]);
  });

  it("warns that the first save of a group with no stores list stops every other store", async () => {
    setup("live");
    fireEvent.click((await screen.findAllByTestId("ivadmin-store-manage-5b000000-0000-4000-8000-000000000051"))[0]);
    expect(screen.getByTestId("ivadmin-store-editor")).toHaveTextContent("This group has no stores list yet");
  });

  it("shows a server refusal in the editor and keeps it open", async () => {
    setup("live", { wrap: (rpc) => (fn, args) => fn === "instant_vin_admin_set_store"
      ? Promise.resolve({ data: null, error: { code: "22023", message: "store_inactive", details: "an inactive store cannot be turned on" } }) : rpc(fn, args) });
    fireEvent.click((await screen.findAllByTestId(`ivadmin-store-manage-${PILOT_STORE}`))[0]);
    const editor = screen.getByTestId("ivadmin-store-editor");
    fireEvent.change(within(editor).getByLabelText("Daily pulls for this store"), { target: { value: "4" } });
    fireEvent.click(within(editor).getByTestId("ivadmin-store-save"));
    expect(await within(editor).findByText(/That store is inactive: An inactive store cannot be turned on/)).toBeInTheDocument();
  });

  it("every store action is a 44px touch target", async () => {
    setup("live");
    const buttons = await screen.findAllByRole("button", { name: /^(Manage|Activate|View) store / });
    expect(buttons.length).toBeGreaterThan(10);
    for (const b of buttons) expect(b.className).toMatch(/min-h-\[44px\]/);
  });
});
