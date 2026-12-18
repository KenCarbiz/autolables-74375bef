import type {
  AuthorizationView,
  DealDeliveryView,
  FactView,
  FixtureChromeView,
  GetReadyView,
  InstallationProofView,
  InstallVerificationView,
  IntakeView,
  InventoryDeskView,
  InventoryFilters,
  InventoryRow,
  PhaseView,
  PolishOverviewView,
  PolishPrintBlockedView,
  PolishPrintReadyView,
  PolishTodayView,
  PrintReplacementView,
  PrintWorkbenchView,
  RetailClearanceView,
  SelectionSummary,
  ShowroomHeaderView,
  StatusView,
} from "@/components/lifecycle/types";

export const SCREEN_IDS = [
  "AutoLabels_Workspace_01_Inventory_Desk",
  "AutoLabels_Workspace_02_Showroom_Header",
  "AutoLabels_Workspace_03_Print_Workbench",
  "AutoLabels_Workspace_04_Installation_Proof",
  "AutoLabels_Lifecycle_01_Intake",
  "AutoLabels_Lifecycle_02_Manager_Authorization",
  "AutoLabels_Lifecycle_03_Get_Ready",
  "AutoLabels_Lifecycle_04_Install_Verification",
  "AutoLabels_Lifecycle_05_Print_and_Replacement",
  "AutoLabels_Lifecycle_06_Retail_Clearance",
  "AutoLabels_Lifecycle_07_Deal_and_Delivery",
  "AutoLabels_Polish_01_Today",
  "AutoLabels_Polish_02_Vehicle_Overview",
  "AutoLabels_Polish_03_Print_Ready",
  "AutoLabels_Polish_04_Print_Blocked",
] as const;

export type ScreenId = (typeof SCREEN_IDS)[number];

const VEHICLES_PATH = "/inventory";
const GET_READY_PATH = "/get-ready-command";
const ROOFTOP = { rooftopInitials: "HI", rooftopName: "Harte INFINITI" } as const;
const TODAY_PATH = "/dashboard";
const POLISH_BADGE = "Proposed design \u00B7 sample data";
const WORKFLOW_BADGE = "Workflow mockup \u00B7 illustrative times";

export const CHROME: Record<ScreenId, FixtureChromeView> = {
  AutoLabels_Workspace_01_Inventory_Desk: { ...ROOFTOP, scenarioBadge: "Design study \u00B7 A \u00B7 Inventory Desk", railPath: VEHICLES_PATH },
  AutoLabels_Workspace_02_Showroom_Header: { ...ROOFTOP, scenarioBadge: "Design study \u00B7 B \u00B7 Showroom Header", railPath: VEHICLES_PATH },
  AutoLabels_Workspace_03_Print_Workbench: { ...ROOFTOP, scenarioBadge: "Design study \u00B7 C \u00B7 Print Workbench", railPath: VEHICLES_PATH },
  AutoLabels_Workspace_04_Installation_Proof: { ...ROOFTOP, scenarioBadge: "Design study \u00B7 Installation proof", railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_01_Intake: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_02_Manager_Authorization: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_03_Get_Ready: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_04_Install_Verification: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_05_Print_and_Replacement: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_06_Retail_Clearance: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Lifecycle_07_Deal_and_Delivery: { ...ROOFTOP, scenarioBadge: WORKFLOW_BADGE, railPath: GET_READY_PATH },
  AutoLabels_Polish_01_Today: { ...ROOFTOP, scenarioBadge: POLISH_BADGE, railPath: TODAY_PATH },
  AutoLabels_Polish_02_Vehicle_Overview: { ...ROOFTOP, scenarioBadge: POLISH_BADGE, railPath: VEHICLES_PATH },
  AutoLabels_Polish_03_Print_Ready: { ...ROOFTOP, scenarioBadge: POLISH_BADGE, railPath: VEHICLES_PATH },
  AutoLabels_Polish_04_Print_Blocked: { ...ROOFTOP, scenarioBadge: POLISH_BADGE, railPath: VEHICLES_PATH },
};

const READY: StatusView = { tone: "ready", label: "Ready to print", glyph: "check" };
const PROOF_HOLD: StatusView = { tone: "hold", label: "Waiting on install proof", glyph: "cameraCheck" };
const PRICE_HOLD: StatusView = { tone: "hold", label: "Needs price review", glyph: "dollar" };

const SAMPLE_ROWS: InventoryRow[] = [
  { id: "4664N", vehicle: "2027 INFINITI QX60 SPORT", detail: "New \u00B7 Mineral Black", stock: "4664N", vinTail: "\u2026330815", status: READY, action: { label: "Preview", glyph: "tag" } },
  { id: "4810N", vehicle: "2027 INFINITI QX65 LUXE", detail: "New \u00B7 Dynamic Sunstone", stock: "4810N", vinTail: "\u2026610886", status: READY, action: { label: "Preview", glyph: "tag" } },
  { id: "4705N", vehicle: "2027 INFINITI QX80 LUXE", detail: "New \u00B7 Graphite Shadow", stock: "4705N", vinTail: "\u2026730002", status: READY, action: { label: "Preview", glyph: "tag" } },
  { id: "IL21982", vehicle: "2026 INFINITI QX60 LUXE", detail: "Certified pre-owned", stock: "IL21982", vinTail: "\u2026336969", status: PROOF_HOLD, action: { label: "View proof", glyph: "cameraCheck" } },
  { id: "4838N", vehicle: "2027 INFINITI QX65 SPORT", detail: "New \u00B7 Majestic White", stock: "4838N", vinTail: "\u2026613970", status: PRICE_HOLD, action: { label: "Review price", glyph: "dollar" } },
];

const FILTERS: InventoryFilters = {
  searchPlaceholder: "Search stock, VIN, or vehicle",
  conditionLabel: "All conditions",
  statusLabel: "All statuses",
};

const SELECTION: SelectionSummary = {
  selectedLabel: "5 selected",
  breakdown: "3 ready \u00B7 2 need attention",
  clearLabel: "Clear selection",
  reviewLabel: "Review 5 addendums",
};

const INVENTORY_DESK: InventoryDeskView = {
  title: "Inventory",
  subtitle: "Harte INFINITI \u00B7 Lot addendums",
  filters: FILTERS,
  selection: SELECTION,
  rows: SAMPLE_ROWS,
  footerLeft: "Showing 5 selected vehicles",
  footerRight: "Harte INFINITI",
};

const SHOWROOM_HEADER: ShowroomHeaderView = {
  title: INVENTORY_DESK.title,
  subtitle: INVENTORY_DESK.subtitle,
  filters: FILTERS,
  selection: SELECTION,
  rows: SAMPLE_ROWS,
  metrics: [
    { glyph: "printer", label: "Ready to print", caption: "In this selection", value: "3" },
    { glyph: "cameraCheck", label: "Waiting on proof", caption: "Installation evidence", value: "1" },
    { glyph: "dollar", label: "Price review", caption: "Advertised price", value: "1" },
  ],
};

const PRINT_WORKBENCH: PrintWorkbenchView = {
  title: "Print workbench",
  subtitle: "Harte INFINITI \u00B7 Lot addendums",
  listTitle: "Selected vehicles",
  listCount: "5 selected \u00B7 3 ready",
  filters: FILTERS,
  rows: SAMPLE_ROWS.map((row, index) => ({ ...row, current: index === 0 })),
  footerLeft: "Showing 5 selected vehicles",
  footerRight: "Harte INFINITI",
  paneTitle: "Label preview",
  paneCaption: "1 of 3 printable labels",
  paneStatus: { tone: "ready", label: "Ready", glyph: "check" },
  preview: {
    brand: "HARTE INFINITI",
    kind: "Dealer addendum",
    vehicle: "2027 INFINITI QX60 SPORT",
    fields: [
      { label: "Stock", value: "4664N" },
      { label: "VIN ending", value: "330815" },
      { label: "Vehicle selling price", value: "$65,880" },
      { label: "Dealer document fee", value: "$895" },
      { label: "Advertised total", value: "$66,775", total: true },
    ],
  },
  attention: {
    heading: "2 vehicles need attention",
    items: [
      { glyph: "cameraCheck", text: "IL21982 \u00B7 Install proof" },
      { glyph: "dollar", text: "4838N \u00B7 Price review" },
    ],
  },
  printLabel: "Print 3 ready addendums",
};

const INSTALLATION_PROOF: InstallationProofView = {
  title: "Verify installation",
  subtitle: "2027 INFINITI QX60 SPORT \u00B7 Stock 4664N \u00B7 VIN ending 330815",
  evidenceHeading: { glyph: "list", title: "Installation evidence", caption: "Confirm the equipment and attach proof for this vehicle." },
  evidence: [
    { glyph: "list", title: "Equipment installed", detail: "Paint protection film", trailing: { kind: "link", label: "Change" } },
    { glyph: "cameraCheck", title: "Installed photo", detail: "Photo attached for this vehicle", trailing: { kind: "status", status: { tone: "ready", label: "Attached", glyph: "checkCircle" } } },
    { glyph: "signature", title: "Installer signature", detail: "Signature captured", trailing: { kind: "status", status: { tone: "ready", label: "Signed", glyph: "checkCircle" } } },
  ],
  installedAt: "Installed Dec 16, 2026 \u00B7 10:42 AM",
  submitLabel: "Submit for verification",
  resultHeading: { glyph: "tag", title: "After verification", caption: "What the lot team will see." },
  steps: [
    { glyph: "checkCircle", title: "Vehicle record updates", detail: "Paint protection film is added to verified equipment." },
    { glyph: "printer", title: "Replacement task appears if needed", detail: "When the new equipment changes a label already printed, the lot team is prompted to regenerate it." },
    { glyph: "labelSign", title: "Lot team confirms replacement", detail: "The task closes after the updated label is placed on the vehicle." },
  ],
};

const UNIT_LINE = "2027 INFINITI QX60 SPORT \u00B7 Stock 4664N \u00B7 VIN ending 330815";
const PHASE_LABELS = ["Intake", "Authorize", "Get Ready", "Verify install", "Print / replace", "Retail clearance", "Deal & delivery"];

const phases = (active: number): PhaseView[] =>
  PHASE_LABELS.map((label, index) => ({
    number: index + 1,
    label,
    state: index + 1 < active ? "done" : index + 1 === active ? "active" : "upcoming",
  }));

const facts = (owner: string, entered: string, inPhase: string): FactView[] => [
  { label: "Current owner", value: owner },
  { label: "Entered this phase", value: entered },
  { label: "Time in phase", value: inPhase },
  { label: "Delivery target", value: "Today \u00B7 4:00 PM" },
];

const done = (label: string): StatusView => ({ tone: "ready", label });
const plain = (label: string): StatusView => ({ tone: "info", label });

const INTAKE: IntakeView = {
  title: "Vehicle intake",
  subtitle: UNIT_LINE,
  titleGlyph: "car",
  phases: phases(1),
  facts: facts("Inventory", "8:12 AM", "12 min"),
  primary: {
    glyph: "car",
    title: "Vehicle identity",
    items: [
      { kind: "fact", label: "Stock / VIN ending", value: "4664N / 330815" },
      { kind: "fact", label: "Vehicle", value: "2027 INFINITI QX60 SPORT" },
      { kind: "fact", label: "Condition", value: "New" },
      { kind: "fact", label: "Owning rooftop", value: "Harte INFINITI" },
      { kind: "fact", label: "Inventory source", value: "Dealer inventory feed" },
      { kind: "notice", title: "Vehicle matched", body: "Stock, VIN, and rooftop matched the current inventory record." },
    ],
  },
  secondary: {
    glyph: "checkCircle",
    title: "Intake history",
    items: [
      {
        kind: "events",
        events: [
          { time: "8:09 AM", text: "Vehicle observed in source feed" },
          { time: "8:11 AM", text: "Feed received and validated" },
          { time: "8:12 AM", text: "Vehicle added to inventory" },
        ],
      },
    ],
  },
  handoff: { next: "Manager intake", ctaLabel: "Review rooftop and queue for approval", ctaGlyph: "car" },
};

const AUTHORIZATION: AuthorizationView = {
  title: "Authorize Get Ready",
  subtitle: UNIT_LINE,
  titleGlyph: "fork",
  phases: phases(2),
  facts: facts("Desk manager", "8:37 AM", "10 min"),
  primary: {
    glyph: "fork",
    title: "Work to authorize",
    items: [
      { kind: "task", glyph: "fork", title: "Service", detail: "Service lead \u00B7 due 10:30 AM", status: plain("Queued") },
      { kind: "task", glyph: "list", title: "Detail", detail: "Detail team \u00B7 after service", status: plain("Depends on service") },
      { kind: "task", glyph: "cameraCheck", title: "Prep & install", detail: "Vendor \u00B7 due 1:00 PM", status: plain("Queued") },
      { kind: "fact", label: "Promised delivery", value: "Today \u00B7 4:00 PM" },
    ],
  },
  secondary: {
    glyph: "checkCircle",
    title: "Dispatch preview",
    items: [
      { kind: "fact", label: "Service", value: "Service lead assigned" },
      { kind: "fact", label: "Detail", value: "Starts after service" },
      { kind: "fact", label: "Prep & install", value: "Vendor assigned" },
      { kind: "notice", title: "One authorization", body: "The timeline records each dispatch outcome. Staff can follow up on a failed assignment without resending the others." },
    ],
  },
  handoff: { next: "Service, detail, and prep", ctaLabel: "Authorize work and dispatch", ctaGlyph: "fork" },
};

const GET_READY: GetReadyView = {
  title: "Get Ready work in progress",
  subtitle: UNIT_LINE,
  titleGlyph: "fork",
  phases: phases(3),
  facts: facts("Prep lead", "11:20 AM", "35 min"),
  primary: {
    glyph: "fork",
    title: "Department work",
    items: [
      { kind: "task", glyph: "fork", title: "Service", detail: "Service lead \u00B7 cleared 9:52 AM", status: done("Completed") },
      { kind: "task", glyph: "dollar", title: "Recon", detail: "Manager \u00B7 reviewed 10:10 AM", status: done("Completed") },
      { kind: "task", glyph: "list", title: "Detail", detail: "Detail team \u00B7 cleared 10:45 AM", status: done("Completed") },
      { kind: "task", glyph: "cameraCheck", title: "Prep & install", detail: "Prep lead \u00B7 started 11:20 AM", status: plain("In progress") },
      { kind: "notice", title: "Stage clock started at 11:20 AM", body: "This clock follows Prep & install. The intake age, blocked time, and delivery target are tracked separately." },
    ],
  },
  secondary: {
    glyph: "checkCircle",
    title: "Recent handoffs",
    items: [
      {
        kind: "events",
        events: [
          { time: "8:47 AM", text: "Manager authorized work" },
          { time: "10:45 AM", text: "Detail marked complete" },
          { time: "11:07 AM", text: "Initial addendum v1 confirmed printed" },
          { time: "11:20 AM", text: "Prep began \u00B7 stage clock started" },
        ],
      },
    ],
  },
  handoff: { next: "Prep & install", ctaLabel: "Open prep task", ctaGlyph: "fork" },
};

const INSTALL_VERIFICATION: InstallVerificationView = {
  title: "Verify installation",
  subtitle: UNIT_LINE,
  titleGlyph: "cameraCheck",
  photo: { photo: "install", height: 104 },
  phases: phases(4),
  facts: facts("Installer", "1:08 PM", "2 min"),
  primary: {
    glyph: "list",
    title: "Installation evidence",
    items: [
      { kind: "task", glyph: "list", title: "Equipment installed", detail: "Paint protection film", status: plain("Selected") },
      { kind: "task", glyph: "cameraCheck", title: "On-vehicle photo", detail: "Photo attached to stock 4664N", status: done("Attached") },
      { kind: "task", glyph: "signature", title: "Installer signature", detail: "Captured on installer\u2019s device", status: done("Signed") },
      { kind: "fact", label: "Installation completed", value: "1:08 PM \u00B7 reported by installer" },
    ],
  },
  secondary: {
    glyph: "tag",
    title: "After verification",
    items: [
      { kind: "task", glyph: "checkCircle", title: "Vehicle record updates", detail: "Proof linked to current time in inventory", status: plain("Then") },
      { kind: "task", glyph: "printer", title: "Lot team gets a replacement task", detail: "Confirmed addendum v1 will differ", status: plain("Then") },
      { kind: "notice", title: "Separate timestamps", body: "The timeline will record both the installed time and the server verification time." },
    ],
  },
  handoff: { next: "Verification and lot labels", ctaLabel: "Submit proof for verification", ctaGlyph: "cameraCheck" },
};

const PRINT_REPLACEMENT: PrintReplacementView = {
  title: "Regenerate addendum",
  subtitle: UNIT_LINE,
  titleGlyph: "printer",
  phases: phases(5),
  facts: facts("Lot team", "1:11 PM", "7 min"),
  primary: {
    glyph: "tag",
    title: "Replacement required",
    items: [
      { kind: "notice", title: "Verified paint protection changed the label", body: "Addendum v1 was confirmed printed at 11:07 AM. The new eligible equipment requires version 2." },
      { kind: "fact", label: "Proof verified", value: "1:11 PM" },
      { kind: "fact", label: "Replacement task opened", value: "1:11 PM" },
      { kind: "task", glyph: "printer", title: "Print version 2", detail: "Record operator and label version", status: plain("Next") },
      { kind: "task", glyph: "labelSign", title: "Confirm label on vehicle", detail: "Confirm after the windshield copy is replaced", status: plain("Pending") },
    ],
  },
  secondary: {
    glyph: "printer",
    title: "Version 2 preview",
    items: [
      {
        kind: "preview",
        brand: "HARTE INFINITI",
        caption: "Dealer addendum \u00B7 preview",
        vehicle: "2027 INFINITI QX60 SPORT",
        facts: [
          { label: "Stock", value: "4664N" },
          { label: "Verified dealer equipment", value: "Paint protection film" },
          { label: "Label version", value: "v2" },
        ],
      },
    ],
  },
  handoff: { next: "Lot replacement confirmation", ctaLabel: "Print updated label", ctaGlyph: "printer" },
};

const RETAIL_CLEARANCE: RetailClearanceView = {
  title: "Review retail readiness",
  subtitle: UNIT_LINE,
  titleGlyph: "checkCircle",
  photo: { photo: "showroom", height: 104 },
  phases: phases(6),
  facts: facts("Desk manager", "1:39 PM", "6 min"),
  primary: {
    glyph: "checkCircle",
    title: "Readiness checks",
    items: [
      { kind: "task", glyph: "car", title: "Shopper listing", detail: "Published at 12:24 PM", status: done("Published") },
      { kind: "task", glyph: "printer", title: "Physical addendum", detail: "Version 2 confirmed on vehicle at 1:39 PM", status: done("Current") },
      { kind: "task", glyph: "list", title: "Required safety evidence", detail: "Current inspection and recall evidence on record", status: done("Verified") },
      { kind: "task", glyph: "dollar", title: "Approved price evidence", detail: "Current price reviewed and documented", status: done("Verified") },
    ],
  },
  secondary: {
    glyph: "labelSign",
    title: "Release decision",
    items: [
      { kind: "fact", label: "Publishing status", value: "Published" },
      { kind: "fact", label: "Lot label status", value: "On vehicle \u00B7 v2" },
      { kind: "fact", label: "Retail clearance", value: "Manager review" },
      { kind: "notice", title: "Ready for manager review", body: "Marketing visibility, label status, and retail clearance have their own timestamps." },
    ],
  },
  handoff: { next: "F&I and delivery", ctaLabel: "Confirm retail clearance", ctaGlyph: "checkCircle" },
};

const DEAL_DELIVERY: DealDeliveryView = {
  title: "Deal & delivery",
  subtitle: UNIT_LINE,
  titleGlyph: "signature",
  phases: phases(7),
  facts: facts("F&I", "3:20 PM", "22 min"),
  primary: {
    glyph: "signature",
    title: "Delivery checklist",
    items: [
      { kind: "task", glyph: "checkCircle", title: "Retail clearance", detail: "Manager confirmed at 1:45 PM", status: done("Cleared") },
      { kind: "task", glyph: "signature", title: "Customer paperwork", detail: "Exact documents and deal version retained", status: done("Signed") },
      { kind: "task", glyph: "printer", title: "Vehicle addendum", detail: "Version 2 confirmed on vehicle", status: done("Current") },
      { kind: "fact", label: "Customer delivery target", value: "4:00 PM" },
    ],
  },
  secondary: {
    glyph: "checkCircle",
    title: "Delivery history",
    items: [
      {
        kind: "events",
        events: [
          { time: "1:45 PM", text: "Retail clearance confirmed" },
          { time: "3:20 PM", text: "Deal ready for F&I" },
          { time: "3:34 PM", text: "Customer signed deal version 3" },
        ],
      },
      { kind: "notice", title: "Handover is the final step", body: "Confirm delivery to record the time and complete the vehicle journey." },
    ],
  },
  handoff: { next: "Vehicle history", ctaLabel: "Confirm handover", ctaGlyph: "signature" },
};

const POLISH_STOCK = { stock: "4664N", vinEnding: "330815", rooftop: "Harte INFINITI" } as const;
const POLISH_VEHICLE = "2027 INFINITI QX60 SPORT";
const POLISH_EQUIPMENT = "Paint protection film";

const POLISH_TODAY: PolishTodayView = {
  title: "Today at Harte INFINITI",
  subtitle: "See what\u2019s ready and who needs to act next.",
  stats: [
    { glyph: "printer", label: "Ready to print", caption: "Approved lot addendums", value: "3" },
    { glyph: "cameraCheck", label: "Waiting on proof", caption: "Prep and installation", value: "2" },
    { glyph: "dollar", label: "Price review", caption: "Desk manager", value: "1" },
  ],
  queueTitle: "Needs action",
  columns: ["Vehicle / stock", "Work needed", "Owner", "Waiting", "Next action"],
  rows: [
    { vehicle: POLISH_VEHICLE, stock: "4664N", work: { tone: "warn", label: "Replace addendum" }, owner: "Lot team", waiting: "7 min", action: { glyph: "tag", label: "Review replacement \u2192" } },
    { vehicle: "2026 INFINITI QX60 LUXE", stock: "IL21982", work: { tone: "warn", label: "Waiting on install proof" }, owner: "Prep team", waiting: "38 min", action: { glyph: "cameraCheck", label: "Open install proof \u2192" } },
    { vehicle: "2027 INFINITI QX65 SPORT", stock: "4838N", work: { tone: "warn", label: "Price review" }, owner: "Desk manager", waiting: "21 min", action: { glyph: "dollar", label: "Review price \u2192" } },
  ],
};

const POLISH_OVERVIEW: PolishOverviewView = {
  title: POLISH_VEHICLE,
  subtitle: "Vehicle overview \u00B7 Current inventory record",
  action: { glyph: "tag", label: "Review replacement" },
  stock: POLISH_STOCK,
  steps: [
    { label: "\u2713 Intake" },
    { label: "\u2713 Authorized" },
    { label: "\u2713 Get Ready" },
    { label: "\u2713 Install verified" },
    { label: "\u25CF Replace addendum", current: true },
    { label: "Retail clearance" },
    { label: "Delivery" },
  ],
  key: [
    { label: "Owner", value: "Lot team" },
    { label: "Entered this phase", value: "1:11 PM" },
    { label: "Time in phase", value: "7 min" },
    { label: "Delivery target", value: "Today \u00B7 4:00 PM" },
  ],
  changed: {
    title: "What changed",
    pill: { tone: "warn", label: "Replacement due" },
    lines: [
      { label: "New verified equipment", value: POLISH_EQUIPMENT },
      { label: "Proof confirmed", value: "Today \u00B7 1:11 PM" },
      { label: "Last confirmed print", value: "Version 1 \u00B7 11:07 AM" },
      { label: "Next eligible label", value: "Version 2" },
    ],
    note: "Print the updated label, then confirm it\u2019s on the vehicle.",
  },
  install: {
    title: "Installation verification",
    caption: "Illustrative installation artwork",
    lines: [
      { label: "Vehicle evidence", value: "Photo and installer signature" },
      { label: "Review status", value: "", pill: { tone: "ok", label: "Verified" } },
    ],
    link: "Open vehicle evidence \u2192",
  },
};

const POLISH_PRINT_READY: PolishPrintReadyView = {
  title: "Print Center",
  subtitle: "Review the batch and print eligible addendums together.",
  key: [
    { label: "Selection", value: "5 vehicles" },
    { label: "Ready now", value: "3 addendums" },
    { label: "Needs attention", value: "2 vehicles" },
    { label: "Paper", value: "4.5 \u00D7 11 label stock" },
  ],
  listTitle: "Selected addendums",
  columns: ["Stock / document", "Version", "Status"],
  rows: [
    { name: "4664N \u00B7 Dealer addendum", vehicle: POLISH_VEHICLE, version: "v2", pill: { tone: "ok", label: "Ready to print" }, picked: true },
    { name: "4810N \u00B7 Dealer addendum", vehicle: "2027 INFINITI QX65 LUXE", version: "v1", pill: { tone: "ok", label: "Ready to print" } },
    { name: "4705N \u00B7 Dealer addendum", vehicle: "2027 INFINITI QX80 LUXE", version: "v1", pill: { tone: "ok", label: "Ready to print" } },
    { name: "IL21982 \u00B7 Dealer addendum", version: "\u2014", pill: { tone: "warn", label: "Waiting on proof" } },
    { name: "4838N \u00B7 Dealer addendum", version: "\u2014", pill: { tone: "warn", label: "Price review" } },
  ],
  previewTitle: "Label preview",
  paper: {
    brand: "HARTE INFINITI",
    kind: "Dealer addendum \u00B7 label preview",
    vehicle: POLISH_VEHICLE,
    lines: [
      { label: "Stock", value: "4664N" },
      { label: "VIN ending", value: "330815" },
      { label: "Verified equipment", value: POLISH_EQUIPMENT },
      { label: "Label version", value: "v2" },
    ],
  },
  queueNote: { heading: "2 vehicles stay in the work queue", body: "One is waiting on proof and one needs price review." },
  printLabel: "Print 3 ready addendums",
};

const POLISH_PRINT_BLOCKED: PolishPrintBlockedView = {
  title: "Print Center",
  subtitle: "Vehicle documents and approval status",
  stock: POLISH_STOCK,
  listTitle: "Vehicle documents",
  columns: ["Document", "Version", "Status"],
  row: { name: "Factory Build Record", visibility: "Internal only", version: "v1", pill: { tone: "warn", label: "Pending approval" } },
  note: { heading: "0 ready \u00B7 1 blocked", body: "Approval is required before this version can print." },
  previewTitle: "Document preview",
  empty: {
    heading: "Awaiting approval",
    document: "Factory Build Record \u00B7 version 1",
    body: "The current version will be available to preview and print once approved.",
    actionLabel: "Open approval details",
  },
};

export const FIXTURES = {
  AutoLabels_Workspace_01_Inventory_Desk: INVENTORY_DESK,
  AutoLabels_Workspace_02_Showroom_Header: SHOWROOM_HEADER,
  AutoLabels_Workspace_03_Print_Workbench: PRINT_WORKBENCH,
  AutoLabels_Workspace_04_Installation_Proof: INSTALLATION_PROOF,
  AutoLabels_Lifecycle_01_Intake: INTAKE,
  AutoLabels_Lifecycle_02_Manager_Authorization: AUTHORIZATION,
  AutoLabels_Lifecycle_03_Get_Ready: GET_READY,
  AutoLabels_Lifecycle_04_Install_Verification: INSTALL_VERIFICATION,
  AutoLabels_Lifecycle_05_Print_and_Replacement: PRINT_REPLACEMENT,
  AutoLabels_Lifecycle_06_Retail_Clearance: RETAIL_CLEARANCE,
  AutoLabels_Lifecycle_07_Deal_and_Delivery: DEAL_DELIVERY,
  AutoLabels_Polish_01_Today: POLISH_TODAY,
  AutoLabels_Polish_02_Vehicle_Overview: POLISH_OVERVIEW,
  AutoLabels_Polish_03_Print_Ready: POLISH_PRINT_READY,
  AutoLabels_Polish_04_Print_Blocked: POLISH_PRINT_BLOCKED,
} as const;

export const isScreenId = (value: string | undefined): value is ScreenId => !!value && (SCREEN_IDS as readonly string[]).includes(value);

