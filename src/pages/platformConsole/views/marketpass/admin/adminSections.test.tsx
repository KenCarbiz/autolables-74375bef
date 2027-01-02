import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ArtworkControlsSection } from "./ArtworkControlsSection";
import { AccessSection } from "./AccessSection";
import { DeliveryApprovalsSection } from "./DeliveryApprovalsSection";
import { CalibrationSection } from "./CalibrationSection";
import { PhotographsSection } from "./PhotographsSection";
import { HistorySection } from "./HistorySection";
import { A, APPROVED, ASSIGNMENTS, CANDIDATES, CONTROLS, GENERATION, HISTORY, ID, PHOTOS, REVOKED, S1, SCOPE, U1, U2, calibration, fake, pendingEvidence, sha, type Fake } from "./testSupport";

const draw = (ui: ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);
const name = () => "Sample North";
const reasonThen = async (reason: string, button: RegExp) => {
  const d = await screen.findByRole("dialog");
  fireEvent.change(within(d).getByLabelText(/Reason/), { target: { value: reason } });
  fireEvent.click(within(d).getByRole("button", { name: button }));
};
const confirmThen = async (button: RegExp) => fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: button }));
const last = (f: Fake) => f.posts[f.posts.length - 1];

const screens: Array<[string, (f: Fake) => ReactElement]> = [
  ["Artwork controls", (f) => <ArtworkControlsSection transport={f.t} onSaved={async () => {}} />],
  ["Dealership access", (f) => <AccessSection transport={f.t} />],
  ["Delivery candidates", (f) => <DeliveryApprovalsSection transport={f.t} storeName={name} />],
  ["Calibration records", (f) => <CalibrationSection transport={f.t} userId={U2} />],
  ["VIN photographs", (f) => <PhotographsSection transport={f.t} storeName={name} />],
  ["Generation history", (f) => <HistorySection transport={f.t} storeName={name} />],
];

describe.each(screens)("%s read states", (what, ui) => {
  it("shows loading, then a refusal with a retry", async () => {
    const f = fake({});
    f.readFail = 403;
    draw(ui(f));
    expect(screen.getByRole("status", { name: `${what}: Reading the server records` })).toBeTruthy();
    const refused = await screen.findByRole("status", { name: `${what}: Access refused` });
    expect(within(refused).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(f.posts).toEqual([]);
  });
  it("says unavailable for a server failure and invalid for a malformed answer", async () => {
    const down = fake({});
    down.readFail = 502;
    const first = draw(ui(down));
    expect(await screen.findByRole("status", { name: `${what}: Server unavailable` })).toBeTruthy();
    first.unmount();
    const bad = fake({});
    bad.data = new Proxy({}, { has: () => true, get: () => ({ nonsense: true }) });
    draw(ui(bad));
    expect(await screen.findByRole("status", { name: `${what}: Server answer rejected` })).toBeTruthy();
  });
});

describe("artwork controls", () => {
  const setup = () => fake({ "command-center/artwork-controls": CONTROLS });
  const mount = (f: Fake) => draw(<ArtworkControlsSection transport={f.t} onSaved={async () => {}} />);

  it("tells not recorded, recorded empty and recorded layouts apart", async () => {
    mount(setup());
    expect(await screen.findByText("Not recorded: nothing deliverable")).toBeTruthy();
    expect(screen.getByText("Recorded as empty: nothing deliverable")).toBeTruthy();
    expect(screen.getByText("1 of 8 allowed")).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Representative/ })).toBeNull();
  });
  it("saves the policy with channels unchanged and the expected revision", async () => {
    const f = setup();
    mount(f);
    fireEvent.click(await screen.findByRole("checkbox", { name: /certified pre-owned vehicles/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save defaults and restrictions" }));
    await reasonThen("open cpo", /Save policy/);
    expect(await screen.findByText(/Platform policy confirmed by the server · revision 9\./)).toBeTruthy();
    expect(last(f)).toEqual({ path: "command-center/platform-policy", body: { expectedRevision: "4", reason: "open cpo", policy: { channels: ["marketpass"], conditions: { new: true, used: true, cpo: true }, defaults: CONTROLS.policy.defaults } } });
  });
  it("saves one condition's layouts", async () => {
    const f = setup();
    f.result = 4;
    mount(f);
    const used = await screen.findByRole("group", { name: "Used layouts" });
    fireEvent.click(within(used).getByRole("checkbox", { name: "Advisor Connect" }));
    fireEvent.click(within(used).getByRole("button", { name: "Save used layouts" }));
    await reasonThen("add", /Save layouts/);
    expect(await screen.findByText("Used layouts confirmed by the server · revision 4.")).toBeTruthy();
    expect(last(f)).toEqual({ path: "command-center/layouts", body: { condition: "used", expectedRevision: "3", layouts: ["02-advisor"], reason: "add" } });
  });
  it.each([
    [{ status: 403, error: "forbidden", message: "m403" }, "The server refused this account or this choice. Nothing was saved."],
    [{ status: 409, error: "stale", message: "m409" }, "Someone changed this first. Nothing was saved."],
    [{ status: 409, error: "not-ready", message: "mnr" }, "A record this needs is not there yet. Nothing was saved."],
    [{ status: 409, error: "duplicate", message: "mdup" }, "This is already recorded. Nothing new was saved."],
    [{ status: 422, error: "invalid", message: "m422" }, "The server did not accept the values. Nothing was saved."],
    [{ status: 502, error: "unavailable", message: "m502" }, "The result was not verified. Check the audit before retrying."],
    ["network" as const, "No answer from the server. The result is unknown, so reload before retrying."],
  ])("a failed save (%o) says what happened and keeps the draft", async (failure, sentence) => {
    const f = setup();
    f.fail = failure;
    mount(f);
    fireEvent.click(await screen.findByRole("checkbox", { name: /certified pre-owned vehicles/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save defaults and restrictions" }));
    await reasonThen("x", /Save policy/);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(sentence);
    expect(within(alert).getByRole("button", { name: /Reload current state/ })).toBeTruthy();
    expect(screen.queryByText(/confirmed by the server/)).toBeNull();
    expect(screen.getByRole("checkbox", { name: /certified pre-owned vehicles/i })).toBeChecked();
  });
});

describe("dealership access", () => {
  const setup = (data = ASSIGNMENTS) => fake({ "command-center/scope-assignments": data, "settings/scope": SCOPE });

  it("says so when nothing is assigned", async () => {
    draw(<AccessSection transport={setup({ assignments: [], members: [] }).t} />);
    expect(await screen.findByText(/No assignment is recorded/)).toBeTruthy();
    expect(screen.getByText("No accepted dealership members are recorded.")).toBeTruthy();
  });
  it("assigns one rooftop and revokes after confirmation, re-reading each time", async () => {
    const f = setup();
    f.result = ID;
    draw(<AccessSection transport={f.t} />);
    const account = await screen.findByLabelText("Account", { selector: "select" });
    await waitFor(() => expect(within(account).getByRole("option", { name: /Sample Group/ })).toBeTruthy());
    fireEvent.change(account, { target: { value: `${A}/${U1}` } });
    expect(screen.getByRole("button", { name: "Assign access" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Rooftop"), { target: { value: S1 } });
    fireEvent.click(screen.getByRole("button", { name: "Assign access" }));
    await reasonThen("pilot", /^Assign$/);
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/scope-assign", body: { tenantId: A, userId: U1, scope: "store", storeId: S1, reason: "pilot" } }));
    await waitFor(() => expect(f.gets.filter((g) => g === "command-center/scope-assignments")).toHaveLength(2));
    f.result = false;
    fireEvent.click(screen.getAllByRole("button", { name: "Revoke" })[0]);
    expect(f.posts).toHaveLength(1);
    await reasonThen("moved", /Revoke access/);
    expect(await screen.findByText("That assignment was already revoked.")).toBeTruthy();
    expect(last(f)).toEqual({ path: "command-center/scope-revoke", body: { assignmentId: ID, reason: "moved" } });
  });
});

describe("composition approvals", () => {
  const mount = (f: Fake) => draw(<DeliveryApprovalsSection transport={f.t} storeName={name} />);
  const of = (data: unknown) => fake({ "command-center/delivery-candidates": data });

  it("says so when no composite is recorded", async () => {
    mount(of([]));
    expect(await screen.findByText("No bound composite is recorded.")).toBeTruthy();
  });
  it("approves the exact composite for the ticked layouts", async () => {
    const f = of(CANDIDATES);
    mount(f);
    const approve = await screen.findByRole("button", { name: "Approve composite" });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Dealership" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Overview" }));
    fireEvent.click(approve);
    await reasonThen("reviewed", /Approve composite/);
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/delivery-approve", body: { tenantId: A, renditionId: ID, compositionSha: sha("a"), objectSha: sha("b"), vehicleSha: sha("c"), backgroundSha: sha("d"), layouts: ["01-overview", "07-dealership"], reason: "reviewed" } }));
    expect(screen.getByRole("button", { name: `Copy composition digest ${sha("a")}` })).toBeTruthy();
  });
  it("revokes a live approval, and offers nothing for a revoked digest", async () => {
    const f = of(APPROVED);
    const first = mount(f);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke approval" }));
    await reasonThen("wrong", /Revoke approval/);
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/delivery-revoke", body: { approvalId: U2, reason: "wrong" } }));
    first.unmount();
    mount(of(REVOKED));
    expect(await screen.findByText("Digest revoked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve|Revoke/ })).toBeNull();
  });
  it("shows a duplicate refusal as one", async () => {
    const f = of(CANDIDATES);
    f.fail = { status: 409, error: "duplicate", message: "This is already recorded." };
    mount(f);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve composite" }));
    await reasonThen("x", /Approve composite/);
    expect((await screen.findByRole("alert")).textContent).toContain("already recorded");
  });
});

describe("calibration", () => {
  const mount = (evidence: Record<string, unknown> | null, userId: string, calibrated?: string) => {
    const f = fake({ "command-center/calibration": calibration(evidence, calibrated) });
    draw(<CalibrationSection transport={f.t} userId={userId} />);
    return f;
  };

  it("never lets the recorder verify, and says why", async () => {
    mount(pendingEvidence, U1);
    expect(await screen.findByRole("button", { name: "Verify evidence" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject evidence" })).toBeDisabled();
    expect(screen.getByText(/another Super Admin has to decide it/)).toBeTruthy();
    expect(screen.getByText("Size: Not recorded")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the independent reviewer queue" })).toHaveAttribute("href", "/marketpass-review");
  });
  it("lets another Super Admin verify, and shows the server's refusal plainly", async () => {
    const f = mount(pendingEvidence, U2);
    f.fail = { status: 403, error: "forbidden", message: "camera evidence must be reviewed by a Super Admin who neither edited the geometry nor submitted the evidence" };
    fireEvent.click(await screen.findByRole("button", { name: "Verify evidence" }));
    await reasonThen("checked", /Verify evidence/);
    expect((await screen.findByRole("alert")).textContent).toContain("neither edited the geometry nor submitted the evidence");
    expect(last(f)).toEqual({ path: "command-center/camera-evidence-review", body: { profile: "mp-locked-straight", expectedRevision: "2", geometryFingerprint: sha("1"), decision: "approved", reason: "checked" } });
  });
  it("records evidence only for set geometry, and flags a digest", async () => {
    const f = mount(null, U1);
    fireEvent.change(await screen.findByLabelText("Evidence reference"), { target: { value: "sheet 7" } });
    fireEvent.change(screen.getByLabelText("SHA-256 of the measurement record"), { target: { value: sha("3") } });
    fireEvent.click(screen.getByRole("button", { name: "Record evidence" }));
    await reasonThen("measured", /Record evidence/);
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/camera-evidence", body: { profile: "mp-locked-straight", expectedRevision: "2", geometryFingerprint: sha("1"), evidenceRef: "sheet 7", evidenceSha256: sha("3"), reason: "measured" } }));
    fireEvent.click(await screen.findByRole("button", { name: "Flag" }));
    await reasonThen("it is calibration", /Flag digest/);
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/calibration-flag", body: { sha256: sha("f"), reason: "it is calibration" } }));
  });
  it("offers no evidence form before geometry is set", async () => {
    mount(null, U1, "pending-spec");
    expect(await screen.findByText(/once the geometry is set/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record evidence" })).toBeNull();
  });
});

describe("VIN photographs", () => {
  const mount = (data: unknown = PHOTOS) => {
    const f = fake({ "command-center/photographs": data });
    draw(<PhotographsSection transport={f.t} storeName={name} />);
    return f;
  };

  it("says so when nothing is recorded or in stock, and draws no image", async () => {
    mount({ stays: [], photographs: [] });
    expect(await screen.findByText("No photograph is recorded.")).toBeTruthy();
    expect(screen.getByText("No vehicle with an open stay is recorded.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
  it("records the stated values after confirmation and says nothing is uploaded", async () => {
    const f = mount();
    expect(await screen.findByText(/No file is uploaded or stored/)).toBeTruthy();
    const form = within(screen.getByRole("form", { name: "Photograph intake" }));
    fireEvent.change(form.getByLabelText("Vehicle"), { target: { value: ID } });
    for (const [label, value] of [["SHA-256", sha("7")], ["Bytes", "5000"], ["Width (pixels)", "4032"], ["Height (pixels)", "3024"], ["Source reference", "ticket 1"], ["Rights evidence reference", "licence 1"]]) {
      fireEvent.change(form.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(form.getByRole("button", { name: "Record photograph" }));
    await confirmThen(/Record photograph/);
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/photograph-intake", body: { stayId: ID, sha256: sha("7"), mimeType: "image/jpeg", byteCount: 5000, width: 4032, height: 3024, sourceRef: "ticket 1", rightsEvidenceRef: "licence 1" } }));
  });
  it("needs a reason of three characters to revoke", async () => {
    const f = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke photograph" }));
    const d = within(screen.getByRole("dialog"));
    fireEvent.change(d.getByLabelText(/Reason/), { target: { value: "no" } });
    expect(d.getByRole("button", { name: "Revoke photograph" })).toBeDisabled();
    fireEvent.change(d.getByLabelText(/Reason/), { target: { value: "wrong car" } });
    fireEvent.click(d.getByRole("button", { name: "Revoke photograph" }));
    await waitFor(() => expect(last(f)).toEqual({ path: "command-center/photograph-revoke", body: { photographId: U1, reason: "wrong car" } }));
  });
});

describe("history and costs", () => {
  const mount = (generation: unknown, history: unknown) => {
    const f = fake({ "command-center/generation-history": generation, "command-center/approval-history": history, "settings/scope": SCOPE });
    draw(<HistorySection transport={f.t} storeName={name} />);
  };

  it("reads Not recorded, never zero, for what nothing records", async () => {
    mount(GENERATION, HISTORY);
    const panel = (await screen.findByRole("heading", { name: "Generation history and cost" })).closest("section") as HTMLElement;
    const row = within(within(panel).getByRole("table", { name: "Generation jobs" })).getAllByRole("row")[1];
    expect(within(row).getAllByText("Not recorded")).toHaveLength(2);
    expect(within(row).getAllByText("$0.04")).toHaveLength(2);
    expect(within(panel).queryByText("$0.00")).toBeNull();
    expect(screen.getByText("The generation queue records no rooftop.")).toBeTruthy();
    expect(screen.getByText("No budget is recorded.")).toBeTruthy();
    expect(screen.getByText("No rooftop media budget is recorded.")).toBeTruthy();
    const approvals = within(await screen.findByRole("table", { name: "Approval history" }));
    expect(approvals.getAllByText("Not recorded")).toHaveLength(3);
  });
  it("shows empty histories as empty and pages a long one", async () => {
    mount({ ...GENERATION, jobs: [], jobCount: 0, jobsByState: {} }, Array.from({ length: 12 }, (_, i) => ({ ...HISTORY[0], subject: `s${i}` })));
    expect(await screen.findByText("No generation job is recorded.")).toBeTruthy();
    expect(await screen.findByText("10 of 12 shown")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.queryByText(/of 12 shown/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Record type"), { target: { value: "artwork" } });
    expect(screen.getByText("No decision is recorded.")).toBeTruthy();
  });
});
vi.setConfig({ testTimeout: 15000 });
