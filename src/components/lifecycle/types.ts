export type GlyphName =
  | "car"
  | "checkCircle"
  | "fork"
  | "list"
  | "cameraCheck"
  | "dollar"
  | "signature"
  | "tag"
  | "printer"
  | "labelSign"
  | "search"
  | "warning"
  | "check"
  | "home";

export type StatusTone = "ready" | "hold" | "info";

export interface StatusView {
  tone: StatusTone;
  label: string;
  glyph?: GlyphName;
}

export interface PhotoHeaderView {
  photo: "showroom" | "install";
  height: number;
}

export interface FixtureChromeView {
  rooftopInitials: string;
  rooftopName: string;
  scenarioBadge: string;
  railPath: string;
}

export interface InventoryRow {
  id: string;
  vehicle: string;
  detail: string;
  stock: string;
  vinTail: string;
  status: StatusView;
  action: { label: string; glyph: GlyphName };
  current?: boolean;
}

export interface SelectionSummary {
  selectedLabel: string;
  breakdown: string;
  clearLabel: string;
  reviewLabel: string;
}

export interface InventoryFilters {
  searchPlaceholder: string;
  conditionLabel: string;
  statusLabel: string;
}

export interface InventoryDeskView {
  title: string;
  subtitle: string;
  filters: InventoryFilters;
  selection: SelectionSummary;
  rows: InventoryRow[];
  footerLeft: string;
  footerRight: string;
}

export interface MetricView {
  glyph: GlyphName;
  label: string;
  caption: string;
  value: string;
}

export interface ShowroomHeaderView extends Omit<InventoryDeskView, "footerLeft" | "footerRight"> {
  metrics: MetricView[];
}

export interface LabelPreviewView {
  brand: string;
  kind: string;
  vehicle: string;
  fields: { label: string; value: string; total?: boolean }[];
}

export interface PrintWorkbenchView {
  title: string;
  subtitle: string;
  listTitle: string;
  listCount: string;
  filters: InventoryFilters;
  rows: InventoryRow[];
  footerLeft: string;
  footerRight: string;
  paneTitle: string;
  paneCaption: string;
  paneStatus: StatusView;
  preview: LabelPreviewView;
  attention: { heading: string; items: { glyph: GlyphName; text: string }[] };
  printLabel: string;
}

export interface EvidenceRow {
  glyph: GlyphName;
  title: string;
  detail: string;
  trailing: { kind: "link"; label: string } | { kind: "status"; status: StatusView };
}

export interface ResultStep {
  glyph: GlyphName;
  title: string;
  detail: string;
}

export interface InstallationProofView {
  title: string;
  subtitle: string;
  evidenceHeading: { glyph: GlyphName; title: string; caption: string };
  evidence: EvidenceRow[];
  installedAt: string;
  submitLabel: string;
  resultHeading: { glyph: GlyphName; title: string; caption: string };
  steps: ResultStep[];
}

export type PhaseState = "done" | "active" | "upcoming";

export interface PhaseView {
  number: number;
  label: string;
  state: PhaseState;
}

export interface FactView {
  label: string;
  value: string;
}

export interface TaskBlockItem {
  kind: "task";
  glyph: GlyphName;
  title: string;
  detail: string;
  status: StatusView;
}

export interface FactRowItem {
  kind: "fact";
  label: string;
  value: string;
}

export interface NoticeItem {
  kind: "notice";
  title: string;
  body: string;
}

export interface EventListItem {
  kind: "events";
  events: { time: string; text: string }[];
}

export interface PreviewItem {
  kind: "preview";
  brand: string;
  caption: string;
  vehicle: string;
  facts: { label: string; value: string }[];
}

export type BlockItem = TaskBlockItem | FactRowItem | NoticeItem | EventListItem | PreviewItem;

export interface LifecycleBlock {
  glyph: GlyphName;
  title: string;
  items: BlockItem[];
}

export interface HandoffView {
  next: string;
  ctaLabel: string;
  ctaGlyph: GlyphName;
  /** Production only: where the CTA goes. Fixtures leave it unset. */
  to?: string;
  /** Production only: why the CTA cannot act yet, shown instead of an inert button. */
  blockedReason?: string;
}

export interface LifecycleScreenView {
  title: string;
  subtitle: string;
  titleGlyph: GlyphName;
  photo?: PhotoHeaderView;
  phases: PhaseView[];
  facts: FactView[];
  primary: LifecycleBlock;
  secondary: LifecycleBlock;
  handoff: HandoffView;
}

export type IntakeView = LifecycleScreenView;
export type AuthorizationView = LifecycleScreenView;
export type GetReadyView = LifecycleScreenView;
export type InstallVerificationView = LifecycleScreenView;
export type PrintReplacementView = LifecycleScreenView;
export type RetailClearanceView = LifecycleScreenView;
export type DealDeliveryView = LifecycleScreenView;

export interface PolishPill {
  tone: "warn" | "ok" | "info";
  label: string;
}

export interface PolishLine {
  label: string;
  value: string;
  pill?: PolishPill;
}

export interface PolishStockView {
  stock: string;
  vinEnding: string;
  rooftop: string;
}

export interface PolishTodayView {
  title: string;
  subtitle: string;
  stats: { glyph: GlyphName; label: string; caption: string; value: string }[];
  queueTitle: string;
  columns: string[];
  rows: { vehicle: string; stock: string; work: PolishPill; owner: string; waiting: string; action: { glyph: GlyphName; label: string } }[];
}

export interface PolishOverviewView {
  title: string;
  subtitle: string;
  action: { glyph: GlyphName; label: string };
  stock: PolishStockView;
  steps: { label: string; current?: boolean }[];
  key: { label: string; value: string }[];
  changed: { title: string; pill: PolishPill; lines: PolishLine[]; note: string };
  install: { title: string; caption: string; lines: PolishLine[]; link: string };
}

export interface PolishPrintReadyView {
  title: string;
  subtitle: string;
  key: { label: string; value: string }[];
  listTitle: string;
  columns: string[];
  rows: { name: string; vehicle?: string; version: string; pill: PolishPill; picked?: boolean }[];
  previewTitle: string;
  paper: { brand: string; kind: string; vehicle: string; lines: PolishLine[] };
  queueNote: { heading: string; body: string };
  printLabel: string;
}

export interface PolishPrintBlockedView {
  title: string;
  subtitle: string;
  stock: PolishStockView;
  listTitle: string;
  columns: string[];
  row: { name: string; visibility: string; version: string; pill: PolishPill };
  note: { heading: string; body: string };
  previewTitle: string;
  empty: { heading: string; document: string; body: string; actionLabel: string };
}
