import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
const auth=vi.hoisted(()=>({user:{id:"test"} as {id:string}|null,isAdmin:true,loading:false}));
vi.mock("@/contexts/AuthContext",()=>({useAuth:()=>auth}));
import MarketpassIntelligenceView,{MediaPlanningBody} from "./MarketpassIntelligenceView";
import {MEDIA_PLAN} from "@/lib/platformConsole/mediaPlan";
import { CLEAN_START_PREVIEW } from "@/lib/marketpass/cleanStartPreview";
describe("MarketPASS planning preview",()=>{
 it("derives regional counts and distinguishes unknown from measured zero",()=>{
  render(<MediaPlanningBody/>);
  expect(MEDIA_PLAN.regions.length).toBe(15);
  expect(MEDIA_PLAN.treatmentCount).toBe(54);
  expect(screen.getByText("Unknown")).toBeTruthy();
  expect(screen.getByText("716")).toBeTruthy();
  expect(screen.queryByRole("button",{name:/generate|publish|approve/i})).toBeNull();
 });
 it("shows the same held clean-start coverage as the Dealer Image Studio",()=>{
  render(<MediaPlanningBody/>);
  const coverage=within(screen.getByRole("region",{name:"New artwork planning coverage"}));
  expect(coverage.getByText("24")).toBeTruthy();
  expect(coverage.getByText("88")).toBeTruthy();
  expect(coverage.getByText("16 planned native coverage entries")).toBeTruthy();
  expect(coverage.getByText("40 planned native coverage entries")).toBeTruthy();
  expect(coverage.getByText("32 planned native coverage entries")).toBeTruthy();
  expect(coverage.queryByRole("button")).toBeNull();
  expect(screen.getByText(/Generation, paid dispatch and customer publication remain locked/)).toBeTruthy();
 });
 it("enumerates exact held native requirements and filters by OEM and destination",()=>{
  const rows=CLEAN_START_PREVIEW.coverageRows;
  expect(rows).toHaveLength(88);
  expect(new Set(rows.map(r=>r.id)).size).toBe(88);
  expect(rows.every(r=>!r.generationAuthorized&&!r.publicationAuthorized)).toBe(true);
  for (const g of CLEAN_START_PREVIEW.groups) expect(rows.filter(r=>r.destination===g.name)).toHaveLength(g.rows);
  render(<MediaPlanningBody/>);
  const table=()=>within(screen.getByRole("table",{name:"OEM native coverage requirements"}));
  expect(table().getAllByRole("row")).toHaveLength(23);
  fireEvent.change(screen.getByLabelText("Manufacturer"),{target:{value:"all"}});
  expect(table().getAllByRole("row")).toHaveLength(89);
  fireEvent.change(screen.getByLabelText("Artwork destination"),{target:{value:"Customer Room"}});
  expect(table().getAllByRole("row")).toHaveLength(33);
  expect(table().getAllByText("780 × 576")).toHaveLength(8);
  expect(table().queryByText("mp-ref02-mobile")).toBeNull();
  fireEvent.change(screen.getByLabelText("Manufacturer"),{target:{value:"hyundai"}});
  fireEvent.change(screen.getByLabelText("Artwork destination"),{target:{value:"Inventory"}});
  expect(table().getAllByRole("row")).toHaveLength(5);
  expect(table().getAllByText("inventory-oem-signature-3x2")).toHaveLength(2);
  expect(table().queryByText("inventory-oem-classic-3x2")).toBeNull();
  expect(table().getAllByText("Held")).toHaveLength(4);
  expect(table().queryByRole("button")).toBeNull();
 });
 it("filters by region and search",()=>{
  render(<MediaPlanningBody/>);
  fireEvent.change(screen.getByLabelText("Region"),{target:{value:"south-florida"}});
  expect(screen.getByRole("heading",{name:"South Florida tropical"})).toBeTruthy();
  expect(screen.getByText("1 regions displayed")).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText("Region, city or environment"),{target:{value:"not found"}});
  expect(screen.getByText("No regions match this filter.")).toBeTruthy();
 });
 it("rejects non-admin without rendering the planning body",()=>{
  auth.isAdmin=false;
  try{render(<MemoryRouter><MarketpassIntelligenceView/></MemoryRouter>);expect(screen.getByText("Platform administrator access required.")).toBeTruthy();expect(screen.queryByText("National geographic artwork library")).toBeNull();}
  finally{auth.isAdmin=true;}
 });
});

import { waitFor, within } from "@testing-library/react";
import { ConsoleFixtureProvider } from "@/lib/platformConsole/dataSource";
import { commandCenterSeed, createCommandCenterFixtureTransport } from "../fixtures/marketpassCommandCenter";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import type { CommandSection } from "./marketpass/useCommandCenter";

// The command routes here are the in-memory design-fixture stand-in, not
// PostgreSQL: these pin the screen's behaviour against the route contract. The
// RPCs themselves are pinned by supabase/tests/.../80_command_center.sql and 85_artwork_governance.sql.
const refuse = (status: number, message: string, match: RegExp, inner: AdminTransport): AdminTransport => async (path, init) =>
  init.method === "POST" && match.test(path) ? new Response(JSON.stringify({ error: "x", message }), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } }) : inner(path, init);
const center = (section: CommandSection = "platform", transport: AdminTransport = createCommandCenterFixtureTransport()) => render(
  <MemoryRouter><ConsoleFixtureProvider fixture={{ id: "t", now: 0, views: { "marketpass-command-center": { transport, section } } }}><MarketpassIntelligenceView /></ConsoleFixtureProvider></MemoryRouter>);
const sw = (name: string) => screen.getByRole("switch", { name });
const confirmWith = async (reason: string, label: RegExp) => {
  const dialog = (await screen.findAllByRole("dialog")).at(-1) as HTMLElement;
  fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: reason } });
  fireEvent.click(within(dialog).getByRole("button", { name: label }));
};

describe("Image Intelligence Command Center", () => {
  it("platform switch changes only on a server-confirmed answer", async () => {
    center();
    await screen.findByText("Platform switches");
    expect(sw("Preparation")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw("Preparation"));
    await confirmWith("pause preparation", /Turn off/);
    expect(await screen.findByText(/Preparation off confirmed by the server · revision 5\./)).toBeTruthy();
    expect(sw("Preparation")).toHaveAttribute("aria-checked", "false");
  });

  it("a refused switch reverts and shows the server's reason", async () => {
    center("platform", refuse(403, "not permitted: denied by test", /platform-controls/, createCommandCenterFixtureTransport()));
    await screen.findByText("Platform switches");
    fireEvent.click(sw("MarketPASS imagery"));
    await confirmWith("test", /Turn off/);
    expect((await screen.findByRole("alert")).textContent).toMatch(/not permitted: denied by test/);
    expect(sw("MarketPASS imagery")).toHaveAttribute("aria-checked", "true");
  });

  it("a stale revision offers a reload and saves nothing", async () => {
    center("platform", refuse(409, "stale revision: platform controls changed", /platform-controls/, createCommandCenterFixtureTransport()));
    await screen.findByText("Platform switches");
    fireEvent.click(sw("Preparation"));
    await confirmWith("test", /Turn off/);
    expect(await screen.findByText("Someone changed this first. Nothing was saved.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reload current state/ })).toBeTruthy();
    expect(sw("Preparation")).toHaveAttribute("aria-checked", "true");
  });

  it("paid generation and delivery are locked off with the reason", async () => {
    center();
    await screen.findByText("Platform switches");
    expect(sw("Paid generation")).toBeDisabled();
    expect(sw("Customer delivery")).toBeDisabled();
    expect(screen.getByText(/paid generation cannot be turned on/)).toBeTruthy();
  });

  it("emergency shutdown needs the typed confirmation, then turns imagery off", async () => {
    center();
    await screen.findByText("Platform switches");
    fireEvent.click(screen.getByRole("button", { name: /Engage emergency shutdown/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "incident" } });
    const go = within(dialog).getByRole("button", { name: "Engage shutdown" });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Type SHUTDOWN/), { target: { value: "SHUTDOWN" } });
    fireEvent.click(go);
    expect(await screen.findByText("Engaged")).toBeTruthy();
    expect(sw("MarketPASS imagery")).toHaveAttribute("aria-checked", "false");
    expect(sw("MarketPASS imagery")).toBeDisabled();
  });

  it("rooftops: suspend through the server, and channel locks explain the fence", async () => {
    center("rooftops");
    fireEvent.click((await screen.findAllByRole("button", { name: "Manage" }))[0]);
    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByRole("switch", { name: "MarketPASS" })).toBeDisabled();
    expect(within(drawer).getAllByText(/Requires platform delivery authorization/).length).toBeGreaterThan(0);
    fireEvent.click(within(drawer).getByRole("button", { name: "Suspend" }));
    await confirmWith("pause pilot", /^Suspend$/);
    expect(await screen.findByText(/Rooftop suspend confirmed by the server · revision 3\./)).toBeTruthy();
    expect(within(screen.getAllByRole("dialog")[0]).getByRole("switch", { name: "Imagery enabled" })).toHaveAttribute("aria-checked", "false");
  });

  it("artwork: approval binds the digest; revoked artwork cannot be reapproved", async () => {
    center("artwork");
    await screen.findByRole("heading", { name: "Artwork governance" });
    const cards = screen.getAllByRole("article");
    fireEvent.click(within(cards[1]).getByRole("button", { name: "Lineage and approval" }));
    let drawer = screen.getByRole("dialog");
    expect(within(drawer).getByText("b".repeat(64))).toBeTruthy();
    fireEvent.change(within(drawer).getByLabelText("Review policy revision"), { target: { value: "policy-3" } });
    fireEvent.click(within(drawer).getByRole("button", { name: /Approve/ }));
    await confirmWith("licensed", /^Approve$/);
    expect(await screen.findByText(/Approval confirmed by the server · revision 1\./)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    fireEvent.click(within(screen.getAllByRole("article")[2]).getByRole("button", { name: "Lineage and approval" }));
    drawer = screen.getByRole("dialog");
    expect(within(drawer).getByText(/Revoked artwork stays revoked/)).toBeTruthy();
    expect(within(drawer).queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(within(drawer).getByText("Vehicle illustration — not actual VIN photography.")).toBeTruthy();
  });

  it("artwork library searches exact server records without inferring storage or geometry", async () => {
    const seed=commandCenterSeed();
    seed.artwork[0].detail={...seed.artwork[0].detail,oem:"INFINITI",width:1920,height:1080};
    center("artwork",createCommandCenterFixtureTransport(seed));
    const search=await screen.findByLabelText("Search artwork library");
    expect(screen.getAllByRole("article")).toHaveLength(4);
    fireEvent.change(search,{target:{value:"infiniti"}});
    expect(screen.getAllByRole("article")).toHaveLength(1);
    const card=within(screen.getByRole("article"));
    expect(card.getByText("1920 × 1080")).toBeTruthy();
    fireEvent.change(search,{target:{value:"b".repeat(64)}});
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(within(screen.getByRole("article")).getAllByText("Unknown").length).toBeGreaterThan(0);
    fireEvent.change(search,{target:{value:"not-a-real-asset"}});
    expect(screen.getByText("No artwork matches these filters.")).toBeTruthy();
  });

  it("artwork replacement choices exclude other tenants even when library and family match", async () => {
    const seed=commandCenterSeed();
    seed.artwork.push({...seed.artwork[0],assetId:"55555555-5555-4555-8555-555555555555",sha256:"e".repeat(64)});
    seed.artwork.push({...seed.artwork[0],tenantId:"99999999-9999-4999-8999-999999999999",assetId:"66666666-6666-4666-8666-666666666666",sha256:"f".repeat(64)});
    center("artwork",createCommandCenterFixtureTransport(seed));
    await screen.findByRole("heading",{name:"Artwork governance"});
    fireEvent.click(within(screen.getAllByRole("article")[0]).getByRole("button",{name:"Lineage and approval"}));
    const options=within(screen.getByLabelText("Replace with (same library and family)"));
    expect(options.getByRole("option",{name:/55555555/})).toBeTruthy();
    expect(options.queryByRole("option",{name:/66666666/})).toBeNull();
  });

  it("diagnostics: every status is counted and missing figures read Unknown, never zero", async () => {
    center("diagnostics");
    const statuses = await screen.findByRole("region", { name: "Rooftops by status" });
    for (const s of ["Configured", "Authorized", "Artwork approved", "Ready", "Delivering", "Restricted", "Failed", "Unknown"]) expect(within(statuses).getByText(s)).toBeTruthy();
    const totals = screen.getByRole("region", { name: "Platform totals" });
    expect(within(totals).getAllByText("Unknown").length).toBe(6);
    expect(within(totals).getByText("1")).toBeTruthy();
  });

  it("compositions: the panel lists the eight approved compositions with their camera facts", async () => {
    center("compositions");
    await screen.findByRole("heading", { name: "Approved compositions" });
    const table = screen.getAllByRole("table", { name: "Approved compositions" })[0];
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(8);
    expect(within(rows[0]).getByText("MP-01")).toBeTruthy();
    expect(within(rows[5]).getByText(/Turned front wheels/)).toBeTruthy();
    expect(within(table).getAllByText("Enabled")).toHaveLength(8);
    expect(screen.getAllByText(/Historical archive artwork cannot become a new master/).length).toBeGreaterThan(0);
    expect(screen.getByText(/716 historical archive digests/)).toBeTruthy();
    const devices = screen.getByRole("region", { name: "Cinematic device profiles" });
    expect(within(devices).getByText("3440 × 1440")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Retail inventory device profiles" })).getAllByText("1920 × 1280")).toHaveLength(2);
  });

  it("binding preparation respects the composition allowlist, clears dependent selections and never writes", async () => {
    const seed = commandCenterSeed();
    const mp = seed.compositions.compositions.find((c) => c.code === "MP-01")!;
    mp.deviceProfiles = ["mp-ref02-desktop"];
    const template = seed.artwork[3];
    seed.artwork.push({ ...template, assetId: "35555555-5555-4555-8555-555555555555", family: "cinematic",
      sha256: "e".repeat(64), approval: { ...template.approval, state: "approved", decisionRevision: "2" } });
    const posts: string[] = [];
    const inner = createCommandCenterFixtureTransport(seed);
    center("compositions", async (path, init) => { if (init.method === "POST") posts.push(path); return inner(path, init); });
    const composition = await screen.findByLabelText("Composition", { selector: "select" });
    const device = screen.getByLabelText("Native device", { selector: "select" });
    const rendition = screen.getByLabelText("Approved rendition", { selector: "select" });
    expect(device).toBeDisabled();
    expect(rendition).toBeDisabled();
    fireEvent.change(composition, { target: { value: "MP-01" } });
    expect(within(device).getAllByRole("option")).toHaveLength(2);
    expect(within(device).getByRole("option", { name: /mp-ref02-desktop —/ })).toBeTruthy();
    expect(within(device).queryByRole("option", { name: /mp-ref02-mobile/ })).toBeNull();
    fireEvent.change(device, { target: { value: "mp-ref02-desktop" } });
    expect(within(rendition).getAllByRole("option")).toHaveLength(2);
    const option = within(rendition).getByRole("option", { name: /35555555-5555-4555-8555-555555555555/ }) as HTMLOptionElement;
    fireEvent.change(rendition, { target: { value: option.value } });
    expect(screen.getByText("e".repeat(64))).toBeTruthy();
    fireEvent.change(composition, { target: { value: "RI-01" } });
    expect(device).toHaveValue("");
    expect(rendition).toHaveValue("");
    expect(rendition).toBeDisabled();
    expect(screen.queryByText("e".repeat(64))).toBeNull();
    expect(screen.getByText("Read-only preparation")).toBeTruthy();
    expect(posts).toEqual([]);
  });

  it("compositions: disabling posts the code, expected revision, flag and reason", async () => {
    const inner = createCommandCenterFixtureTransport();
    const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
    const spy: AdminTransport = async (path, init) => { if (init.method === "POST") posts.push({ path, body: JSON.parse(String(init.body)) }); return inner(path, init); };
    center("compositions", spy);
    await screen.findByRole("heading", { name: "Approved compositions" });
    fireEvent.click(screen.getAllByRole("button", { name: "Disable MP-02" })[0]);
    await confirmWith("hold the right anchor", /^Disable$/);
    expect(await screen.findByText(/MP-02 disable confirmed by the server · revision 2\./)).toBeTruthy();
    expect(posts).toEqual([{ path: "/api/marketpass/admin/command-center/composition-enabled", body: { code: "MP-02", expectedRevision: "1", enabled: false, reason: "hold the right anchor" } }]);
    expect(screen.getAllByText("Disabled").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Enable MP-02" }).length).toBeGreaterThan(0);
  });

  it("compositions: geometry fields start empty while pending, and apply or reset post to camera-geometry", async () => {
    const inner = createCommandCenterFixtureTransport();
    const posts: Array<Record<string, unknown>> = [];
    const spy: AdminTransport = async (path, init) => { if (init.method === "POST") posts.push(JSON.parse(String(init.body))); return inner(path, init); };
    center("compositions", spy);
    const form = await screen.findByRole("form", { name: "Geometry for ri-sport-turned" });
    for (const input of within(form).getAllByRole("spinbutton")) expect(input).toHaveValue(null);
    expect(within(form).getByLabelText("Specification reference")).toHaveValue("");
    expect(within(form).getByRole("button", { name: "Apply geometry" })).toBeDisabled();
    expect(within(form).getByRole("button", { name: "Reset to pending" })).toBeDisabled();
    for (const [label, value] of [["Vehicle yaw (degrees)", "-12.5"], ["Camera height (metres)", "1.4"], ["Lens (millimetres)", "50"], ["Steering angle (degrees)", "18"], ["Specification reference", "spec-test-1"]])
      fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    fireEvent.click(within(form).getByRole("button", { name: "Apply geometry" }));
    await confirmWith("from the signed specification", /^Apply geometry$/);
    expect(await screen.findByText(/Camera geometry for ri-sport-turned confirmed by the server · revision 2\./)).toBeTruthy();
    expect(posts[0]).toEqual({ profile: "ri-sport-turned", expectedRevision: "1", geometry: { vehicleYawDeg: -12.5, cameraHeightM: 1.4, lensMm: 50, steeringDeg: 18, specRef: "spec-test-1" }, reason: "from the signed specification" });
    const after = screen.getByRole("form", { name: "Geometry for ri-sport-turned" });
    expect(within(after).getByLabelText("Lens (millimetres)")).toHaveValue(50);
    fireEvent.click(within(after).getByRole("button", { name: "Reset to pending" }));
    await confirmWith("spec withdrawn", /^Reset to pending$/);
    expect(await screen.findByText(/Reset of ri-sport-turned confirmed by the server · revision 3\./)).toBeTruthy();
    expect(posts[1]).toEqual({ profile: "ri-sport-turned", expectedRevision: "2", geometry: null, reason: "spec withdrawn" });
    expect(within(screen.getByRole("form", { name: "Geometry for ri-sport-turned" })).getByLabelText("Lens (millimetres)")).toHaveValue(null);
  });

  it("camera preflight refuses straight-wheel and out-of-range geometry without a write", async () => {
    const posts: string[] = [];
    const inner = createCommandCenterFixtureTransport();
    center("compositions", async (path, init) => { if (init.method === "POST") posts.push(path); return inner(path, init); });
    const form = await screen.findByRole("form", { name: "Geometry for mp-locked-straight" });
    for (const [label, value] of [["Vehicle yaw (degrees)", "30"], ["Camera height (metres)", "1.25"], ["Lens (millimetres)", "70"], ["Steering angle (degrees)", "18"], ["Specification reference", "reviewed-spec"]])
      fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    expect(within(form).getByRole("button", { name: "Apply geometry" })).toBeDisabled();
    expect(within(form).getByText("Straight-wheel geometry requires zero steering.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Steering angle (degrees)"), { target: { value: "0" } });
    fireEvent.change(within(form).getByLabelText("Camera height (metres)"), { target: { value: "11" } });
    expect(within(form).getByRole("button", { name: "Apply geometry" })).toBeDisabled();
    expect(posts).toEqual([]);
    expect(screen.getByRole("heading", { name: "Clean-start calibration evidence" })).toBeTruthy();
    expect(screen.getByText(/These values are not copied into the live form/)).toBeTruthy();
  });

  it("live build without the route switch shows no controls", async () => {
    render(<MemoryRouter><MarketpassIntelligenceView /></MemoryRouter>);
    expect(screen.getByText("Not connected", { selector: "strong" })).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("tab", { name: "Planning library" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Platform controls" })).toBeNull());
  });
});
