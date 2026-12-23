import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import InstantVinConsole from "./InstantVinConsole";
import { createFixtureRpc, type FixtureScenario } from "./fixture";
import type { AdminRpc } from "@/lib/instantVinAdmin";

const NOW = Date.parse("2026-12-22T15:00:00Z");

const setup = (scenario: FixtureScenario, extra: { manifest?: unknown; wrap?: (rpc: AdminRpc) => AdminRpc } = {}) => {
  const fixture = createFixtureRpc(scenario, { now: () => NOW });
  const rpc = extra.wrap ? extra.wrap(fixture) : fixture;
  const onStatus = vi.fn();
  render(<MemoryRouter><InstantVinConsole rpc={rpc} fixture manifest={extra.manifest} onStatus={onStatus} /></MemoryRouter>);
  return { calls: fixture.calls, onStatus };
};

const writes = (calls: Array<{ fn: string; args?: Record<string, unknown> }>) => calls.filter((c) => c.fn !== "instant_vin_admin_overview");
const dialog = () => screen.getByRole("dialog");

describe("InstantVinConsole degraded states", () => {
  it("says the controls are not installed, names both migrations and offers no switch", async () => {
    setup("missing");
    const note = await screen.findByTestId("ivadmin-not-installed");
    expect(note).toHaveTextContent("Controls not installed (migration pending)");
    expect(note).toHaveTextContent("20261223090000");
    expect(note).toHaveTextContent("20261223090100");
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

  it("shows the failure and a retry instead of a guess", async () => {
    setup("error");
    expect(await screen.findByText("Could not load Instant VIN controls")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
  });
});

describe("InstantVinConsole controls", () => {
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
    await waitFor(() => expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ label: "Emergency stop", tone: "danger" })));
  });

  it("releases the stop with a reason and can reopen pulls in the same change", async () => {
    const { calls } = setup("stopped");
    fireEvent.click(within(await screen.findByTestId("ivadmin-stopped")).getByRole("button", { name: "Release stop" }));
    fireEvent.change(within(dialog()).getByLabelText("Why is it safe to release?"), { target: { value: "provider confirmed the fix" } });
    fireEvent.click(within(dialog()).getByLabelText("Also turn pull authorization back on now"));
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(screen.queryByTestId("ivadmin-stopped")).toBeNull());
    expect(writes(calls)[0].args).toEqual({ p_patch: { emergency_stop: false, enabled: true, reason: "provider confirmed the fix" } });
    expect(await screen.findByTestId("ivadmin-emergency")).toBeInTheDocument();
  });

  it("shows the server's refusal inside the dialog and keeps the dialog open", async () => {
    setup("live", {
      wrap: (rpc) => (fn, args) => fn === "instant_vin_admin_update"
        ? Promise.resolve({ data: null, error: { code: "22023", message: "reason_required", details: "say why pull authorization is being turned off, at least 5 characters" } })
        : rpc(fn, args),
    });
    fireEvent.click(await screen.findByTestId("ivadmin-toggle-enabled"));
    fireEvent.change(within(dialog()).getByLabelText("Reason"), { target: { value: "end of the pilot" } });
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    expect(await within(dialog()).findByText("Not saved")).toBeInTheDocument();
    expect(within(dialog()).getByText(/A reason is required: Say why pull authorization is being turned off/)).toBeInTheDocument();
  });

  it("turns pull authorization off with a required reason", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByTestId("ivadmin-toggle-enabled"));
    expect(within(dialog()).getByTestId("ivadmin-confirm")).toBeDisabled();
    fireEvent.change(within(dialog()).getByLabelText("Reason"), { target: { value: "pausing over the holiday" } });
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].args).toEqual({ p_patch: { enabled: false, reason: "pausing over the holiday" } });
  });

  it("reviews budget changes before applying only the changed keys", async () => {
    const { calls } = setup("live");
    const monthly = await screen.findByLabelText("Monthly pulls, all rooftops");
    fireEvent.change(monthly, { target: { value: "150" } });
    fireEvent.click(screen.getByTestId("ivadmin-save-budgets"));
    expect(within(dialog()).getByText("Monthly pulls, all rooftops")).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(/100\s*→\s*to\s*150/);
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].args).toEqual({ p_patch: { monthly_pull_cap: 150 } });
  });

  it("blocks a budget the server would refuse", async () => {
    setup("live");
    fireEvent.change(await screen.findByLabelText("Monthly pulls per rooftop"), { target: { value: "500" } });
    expect(screen.getByText("Monthly pulls per rooftop cannot be above monthly pulls.")).toBeInTheDocument();
    expect(screen.getByTestId("ivadmin-save-budgets")).toBeDisabled();
  });

  it("changes one rooftop switch after confirmation and sends null for the others", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByRole("switch", { name: "AutoFilm access for Sample Rooftop South" }));
    expect(dialog()).toHaveTextContent("Sample Rooftop South");
    fireEvent.click(within(dialog()).getByTestId("ivadmin-confirm"));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      fn: "instant_vin_admin_set_rooftop",
      args: { p_tenant_id: "5a000000-0000-4000-8000-000000000002", p_enabled: null, p_automatic_miss: null, p_autofilm: true },
    });
    await waitFor(() => expect(screen.getByRole("switch", { name: "AutoFilm access for Sample Rooftop South" })).toHaveAttribute("aria-checked", "true"));
  });

  it("cancelling a confirmation writes nothing", async () => {
    const { calls } = setup("live");
    fireEvent.click(await screen.findByRole("switch", { name: "Instant VIN for Sample Rooftop North" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(writes(calls)).toEqual([]);
  });

  it("shows provider health, latency and the ledger version from the overview", async () => {
    setup("live");
    expect(await screen.findByText("Decode p95, last 24 h")).toBeInTheDocument();
    expect(within(screen.getByTestId("ivadmin-tiles")).getByText("2,890 ms")).toBeInTheDocument();
    expect(screen.getByText("v2 installed")).toBeInTheDocument();
    expect(screen.getAllByText("Errors seen").length).toBeGreaterThan(0);
  });

  it("reads an active reference dataset from the manifest", async () => {
    setup("live", { manifest: { schema: 1, datasets: { nhtsa_ncap: { active: "ncap-2026-12-22", previous: null, revisions: { "ncap-2026-12-22": {
      source_url: "https://static.nhtsa.gov/nhtsa/downloads/Safercar/Safercar_data.csv", retrieved_at: "2026-12-22T00:00:00Z",
      sha256: "db62cffdad8cf8007c51448700802132ec4ecab7724f6f16e0bc54cf8238a89d", rows: 17560, model_years: [2011, 2027],
      validation: { ok: true, checks: [{ name: "rows", ok: true, detail: "17560" }] }, status: "active" } } } } } });
    const list = await screen.findByTestId("ivadmin-datasets");
    expect(within(list).getByText("Active")).toBeInTheDocument();
    expect(within(list).getByText("ncap-2026-12-22")).toBeInTheDocument();
    expect(within(list).getByText("static.nhtsa.gov")).toBeInTheDocument();
    expect(within(list).getByText("No dataset")).toBeInTheDocument();
  });
});
