import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Loader2, Minus, X } from "lucide-react";
import VinBarcodeScanner, { VIN_BARCODE_FORMATS, type VinDetectedVia } from "@/components/scan/VinBarcodeScanner";
import {
  AdminButton, AdminCard, AdminLinkButton, EmptyState, ICON, InlineNote, KeyValueList, SkeletonBlock, StatusChip,
} from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";
import { centsToDollars, epaLine, priceRows, pricingNote, safetyLine, vehicleTitle } from "@/lib/instantVin";
import type {
  AccessDenial, InstantStickerAccess, InstantVinPort, InventoryPort, InventoryVehicleRef, ScanIdentity,
} from "@/lib/instantSticker/contract";
import type { FlowOutcome, FlowSticker, FlowStep, FlowTrace, FlowVia, FlowView, InstantStickerFlow as FlowController, PageRegistry, StepState } from "@/lib/instantSticker/flow";
import { parseEntry, type EntrySource } from "@/lib/instantSticker/orchestrate";
import type { ReuseStore } from "@/lib/instantSticker/sessionReuse";
import { storeReady } from "@/lib/instantSticker/store";
import type { VinOcrReader } from "@/lib/instantSticker/vinOcr";
import type { FixtureScenario } from "@/lib/instantSticker/fixtures/backend";
import { pdfBlob, svgPageSize } from "../stickerFiles";
import { useStickerActions, type PdfLoad, type StickerOutput } from "../StickerActions";
import VinEntryForm from "../VinEntryForm";
import { TOUCH_TARGET } from "../touch";
import { FlowNotice, NOTE_STACK, PaidLookupConfirm, useCountdown } from "./FlowNotice";
import { StickerFrame } from "./StickerFrame";
import { StorePicker } from "./StorePicker";
import { useInstantStickerFlow } from "./useInstantStickerFlow";
import type { ScanStoreSelection } from "./useScanStore";

/** One paint of the server's drawing, measured in this browser from the moment the VIN was accepted. */
export interface FlowTiming {
  vin: string;
  via: FlowVia | null;
  source: EntrySource | null;
  event: "preview_paint" | "enriched_paint";
  /** performance.now() when the VIN was accepted. */
  startedAt: number;
  /** Accept to this paint. */
  paintMs: number;
  /** Accept to the inventory answer, the preview answer and the enrichment answer. */
  inventoryMs: number | null;
  previewMs: number | null;
  enrichedMs: number | null;
  trace: FlowTrace;
}

export interface InstantStickerFlowProps {
  access: InstantStickerAccess;
  /** The signed-in person and the rooftop they work in; null without a dealership. */
  identity: ScanIdentity | null;
  inventory: InventoryPort;
  instantVin: InstantVinPort;
  store: ReuseStore;
  ocr?: VinOcrReader;
  /** May print, download and share documents. */
  canPrint: boolean;
  /** May buy a lookup the ledger says was bought recently (after an explicit confirmation). */
  canRepurchase: boolean;
  /** False keeps a confirmed miss on this side (INSTANT_STICKER_FLAGS.liveProvider). */
  liveLookups: boolean;
  /** Which store the scan is for. Until it is known nothing can be scanned. */
  storeSelection?: ScanStoreSelection;
  /** How files leave the browser; src/lib/instantSticker/output.ts unless a test stands in. */
  output?: Partial<StickerOutput>;
  /** Sample vehicles to offer; present only on the sample-data screen. */
  scenarios?: readonly FixtureScenario[];
  inStockHref?: (vehicle: InventoryVehicleRef) => string;
  onTiming?: (t: FlowTiming) => void;
  registry?: PageRegistry;
  /** How long a lookup's answer is waited for; the flow's own 15 seconds unless a test shortens it. */
  lookupTimeoutMs?: number;
}

const DENIAL_TEXT: Record<AccessDenial | "inventory" | "no_tenant", string> = {
  feature_off: "This screen is not available in AutoLabels yet.",
  rooftop_not_permitted: "Instant Sticker is not enabled for this rooftop.",
  no_entitlement: "This dealership's AutoLabels subscription is not active.",
  no_capability: "Your role cannot create documents, so it cannot build a sticker.",
  inventory: "You do not have access to this dealership's inventory.",
  no_tenant: "Your account is not linked to a dealership yet.",
};

const COMPLETENESS: Record<string, { tone: "success" | "warning" | "neutral"; label: string }> = {
  complete: { tone: "success", label: "Complete" },
  partial: { tone: "warning", label: "Partial" },
  unsupported: { tone: "neutral", label: "No sticker" },
  unavailable: { tone: "neutral", label: "No build data" },
};

const VIA_LABEL: Record<FlowVia, string | null> = {
  lookup: null,
  joined: "Joined the lookup already running",
  held: "Kept for this session",
  session: "Redrawn from this session",
};

const STEP_LABEL: Record<FlowStep, string> = { inventory: "Inventory check", lookup: "VIN lookup", enrich: "EPA and NHTSA" };
const STATE_WORD: Record<StepState, string> = { waiting: "waiting", running: "in progress", done: "done", skipped: "not needed", failed: "did not finish" };

const IDENTITY_ROWS: Array<[keyof FlowSticker["result"]["identity"], string]> = [
  ["version", "Version"], ["body", "Body"], ["engine", "Engine"], ["transmission", "Transmission"], ["drivetrain", "Drivetrain"], ["fuel_type", "Fuel"],
];

const ms = (n: number | null | undefined): string => (n === null || n === undefined ? "not run" : n < 1 ? "under 1 ms" : `${Math.round(n)} ms`);
const since = (v: FlowView, at: number | undefined): number | null => (v.marks && at !== undefined ? at - v.marks.start : null);
const busyPhase = (v: FlowView) => v.phase === "inventory" || v.phase === "lookup" || v.phase === "session" || v.phase === "waiting";

function StepIcon({ state }: { state: StepState }) {
  if (state === "running") return <Loader2 className={`${ICON.inline} flex-shrink-0 animate-spin text-adm-primary`} aria-hidden="true" />;
  if (state === "done") return <Check className={`${ICON.inline} flex-shrink-0 text-adm-success`} aria-hidden="true" />;
  if (state === "failed") return <X className={`${ICON.inline} flex-shrink-0 text-adm-danger`} aria-hidden="true" />;
  if (state === "skipped") return <Minus className={`${ICON.inline} flex-shrink-0 text-adm-muted`} aria-hidden="true" />;
  return <span className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center" aria-hidden="true"><span className="h-2.5 w-2.5 rounded-full bg-adm-border" /></span>;
}

/** What the VIN itself proves, shown the moment it is accepted, and where the scan has got to. */
function VinFactsCard({ view }: { view: FlowView }) {
  const f = view.facts!;
  const year = f.modelYear !== null ? String(f.modelYear) : f.yearCandidates.join(" or ") || "Not coded";
  return (
    <AdminCard inset="sm" className="min-w-0" bodyClassName="space-y-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-5 gap-y-0.5 text-[13px] leading-[18px]" data-testid="vin-facts">
        <dt className="text-adm-muted">Model year</dt>
        <dt className="text-adm-muted">Manufacturer</dt>
        <dt className="text-adm-muted">Check digit</dt>
        <dd className="font-semibold tabular-nums text-adm-ink">{year}</dd>
        <dd className="min-w-0 truncate font-semibold text-adm-ink" title={`World manufacturer identifier ${f.wmi}`}>
          {f.manufacturer ?? "Not in this list"} <span className="font-mono text-[12px] font-normal text-adm-muted">{f.wmi}</span>
        </dd>
        <dd className="font-semibold text-adm-ink">{f.checkDigit === "passed" ? "Verified" : "Not used"}</dd>
      </dl>
      <ol className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] leading-[20px]" aria-label="Progress">
        {(Object.keys(STEP_LABEL) as FlowStep[]).map((s) => (
          <li key={s} className={cn("flex items-center gap-2", view.steps[s] === "running" ? "font-semibold text-adm-ink" : "text-adm-muted")} aria-current={view.steps[s] === "running" ? "step" : undefined}>
            <StepIcon state={view.steps[s]} />
            {STEP_LABEL[s]}<span className="sr-only">: {STATE_WORD[view.steps[s]]}</span>
          </li>
        ))}
      </ol>
    </AdminCard>
  );
}

function OutcomeNote({ outcome, view, inStockHref, onRetry, onRepurchase, onRelookup }: {
  outcome: FlowOutcome; view: FlowView; inStockHref: (v: InventoryVehicleRef) => string;
  onRetry: () => void; onRepurchase: () => void; onRelookup: () => void;
}) {
  switch (outcome.kind) {
    case "unauthorized":
      return <InlineNote tone="danger" title="Not allowed">{DENIAL_TEXT[outcome.denial]} No lookup was made.</InlineNote>;
    case "invalid_vin":
      return <InlineNote tone="danger" title="That is not a valid VIN">{outcome.message} No lookup was made.</InlineNote>;
    case "stock_miss":
      return (
        <InlineNote tone="warning" title={`Stock number ${outcome.stock} was not found`}>
          {outcome.lookupConnected
            ? "No vehicle in this dealership's inventory carries that stock number. Enter the 17-character VIN instead. No lookup was made."
            : "Stock number lookup is not connected yet. Enter the 17-character VIN instead. No lookup was made."}
        </InlineNote>
      );
    case "in_stock":
      return (
        <InlineNote tone="success" title="This vehicle is already in inventory" className={NOTE_STACK} action={<AdminLinkButton variant="primary" to={inStockHref(outcome.vehicle)} className={TOUCH_TARGET}>Open its window sticker</AdminLinkButton>}>
          {outcome.vehicle.label ?? outcome.vehicle.vin}. Its sticker is built from the saved vehicle record, as before. No lookup was made.
        </InlineNote>
      );
    case "ambiguous_match":
      return <InlineNote tone="warning" title={`${outcome.count} inventory records match this VIN`}>Resolve the duplicate in Inventory first. No lookup was made.</InlineNote>;
    case "inventory_failed":
      return (
        <InlineNote tone="danger" title="Inventory could not be checked" className={NOTE_STACK} action={<AdminButton onClick={onRetry} className={TOUCH_TARGET}>Try again</AdminButton>}>
          Without that check the VIN is not looked up, so nothing was requested.
        </InlineNote>
      );
    case "live_off":
      return <InlineNote tone="neutral" title="Live VIN lookups are off in this app">The VIN is not in inventory, and this build does not send it to instant-vin. Nothing was looked up.</InlineNote>;
    case "cancelled":
      return (
        <InlineNote tone="neutral" title="Cancelled">
          {outcome.kept
            ? "The lookup had already been sent, so it could not be stopped. If its answer arrives it is kept in this tab: scan this VIN again to open it with no new lookup."
            : "Nothing was looked up."}
        </InlineNote>
      );
    case "notice":
    case "session_ended":
      return <FlowNotice notice={outcome.notice} canRepurchase={view.canRepurchase} onRetry={onRetry} onRepurchase={onRepurchase} onRelookup={onRelookup} />;
  }
}

function epaText(view: FlowView, s: FlowSticker): string {
  if (s.enrichment?.epa === "deferred") {
    return view.enrich.status === "running" ? "EPA fuel economy: fueleconomy.gov is still answering; the figures fill in here when it does."
      : "EPA fuel economy: fueleconomy.gov did not answer in time, so no figures are shown.";
  }
  if (s.enrichment?.epa === "unavailable") return "EPA fuel economy: fueleconomy.gov did not answer.";
  return epaLine(s.result.epa);
}

function safetyText(view: FlowView, s: FlowSticker): string {
  if (s.enrichment?.nhtsa === "deferred") {
    return view.enrich.status === "running" ? "NHTSA crash-test ratings: NHTSA is still answering; they fill in here when it does."
      : "NHTSA crash-test ratings: NHTSA did not answer in time, so none are shown.";
  }
  if (s.enrichment?.nhtsa === "unavailable") return "NHTSA crash-test ratings: NHTSA did not answer.";
  return safetyLine(s.result.nhtsa);
}

function DetailSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <AdminCard key={i} inset="sm">
          <div className="space-y-2">
            <SkeletonBlock className="h-4 w-1/2" />
            <SkeletonBlock className="h-3 w-full" />
            <SkeletonBlock className="h-3 w-5/6" />
            <SkeletonBlock className="h-3 w-2/3" />
          </div>
        </AdminCard>
      ))}
    </div>
  );
}

function Details({ view, sticker }: { view: FlowView; sticker: FlowSticker }) {
  const { result } = sticker;
  const rows = priceRows(result);
  const ext = result.colors.exterior?.status === "available" ? result.colors.exterior.value : null;
  const int = result.colors.interior?.status === "available" ? result.colors.interior.value : null;
  return (
    <div className="space-y-4">
      <AdminCard title="Price" titleSize="sm" inset="sm" description={pricingNote(result)}>
        {rows.length ? (
          <KeyValueList divided className="grid-cols-[minmax(0,1fr)_auto]" rows={rows.map((r) => ({ label: r.label, value: <span className="font-semibold tabular-nums">{r.value}</span> }))} />
        ) : <p className="text-[13px] leading-[18px] text-adm-muted">The decode did not include prices.</p>}
      </AdminCard>
      <AdminCard title="Vehicle" titleSize="sm" inset="sm">
        <KeyValueList
          divided
          className="grid-cols-[minmax(0,1fr)_auto]"
          rows={[
            ...IDENTITY_ROWS.map(([k, label]) => {
              const a = result.identity[k];
              return { label, value: a?.status === "available" ? <span className="text-right">{a.value}</span> : <span className="text-adm-muted">Not provided</span> };
            }),
            { label: "Exterior", value: ext ? <span className="text-right">{ext.name}{ext.code ? ` (${ext.code})` : ""}</span> : <span className="text-adm-muted">Not provided</span> },
            { label: "Interior", value: int ? <span className="text-right">{int.name}{int.code ? ` (${int.code})` : ""}</span> : <span className="text-adm-muted">Not provided</span> },
          ]}
        />
      </AdminCard>
      <AdminCard title="Fuel economy and safety" titleSize="sm" inset="sm">
        <p className="text-[13px] leading-[18px] text-adm-ink" data-instant="epa">{epaText(view, sticker)}</p>
        <p className="mt-2 text-[13px] leading-[18px] text-adm-ink" data-instant="nhtsa">{safetyText(view, sticker)}</p>
        {view.enrich.notice && <p className="mt-2 text-[12px] leading-[18px] text-adm-muted" data-instant="enrich-note">{view.enrich.notice.title}. {view.enrich.notice.body}</p>}
      </AdminCard>
      {result.installed.length > 0 && (
        <AdminCard title="Installed options" titleSize="sm" inset="sm" description="Proven on this VIN by the decode.">
          <ul className="space-y-1.5 text-[13px] leading-[18px] text-adm-ink">
            {result.installed.map((item) => (
              <li key={`${item.code ?? ""}-${item.name}`} className="flex justify-between gap-3">
                <span className="min-w-0">{item.name}{item.code ? <span className="font-mono text-[12px] text-adm-muted"> {item.code}</span> : null}</span>
                <span className="flex-shrink-0 tabular-nums">{centsToDollars(item.msrp_cents) ?? "Not priced"}</span>
              </li>
            ))}
          </ul>
        </AdminCard>
      )}
      {(result.missing.length > 0 || result.unverified_options.length > 0) && (
        <AdminCard title="Incomplete data" titleSize="sm" inset="sm" description="Missing values are left out. None is estimated or filled in.">
          <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[18px] text-adm-ink">
            {result.missing.map((m) => <li key={m}>{m.replace(/[:_]/g, " ")}</li>)}
            {result.unverified_options.length > 0 && <li>{result.unverified_options.length} option(s) offered for the model are not proven on this VIN and are not printed as installed.</li>}
          </ul>
        </AdminCard>
      )}
    </div>
  );
}

interface ResultProps {
  flow: FlowController;
  view: FlowView;
  authorized: boolean;
  canPrint: boolean;
  sampleData: boolean;
  storeName: string | null;
  output?: Partial<StickerOutput>;
  href: (v: InventoryVehicleRef) => string;
  onTiming?: (t: FlowTiming) => void;
  onAskRelookup: () => void;
}

/** One scan's result: the VIN's facts, the sticker's frame and actions, and the details. Remounted for every scan. */
function ScanResult({ flow, view, authorized, canPrint, sampleData, storeName, output, href, onTiming, onAskRelookup }: ResultProps) {
  const [paintMs, setPaintMs] = useState<number | null>(null);
  const countdown = useCountdown(view.wait?.until ?? null);
  const s = view.sticker;
  const vin = view.vin ?? "";
  const title = s ? vehicleTitle(s.result) : null;
  const page = (s?.previewSvg && svgPageSize(s.previewSvg)) || view.facts?.page || { width: 1224, height: 792 };

  const onShown = useCallback(() => {
    const v = flow.getState();
    if (!v.vin || !v.marks) return;
    const t = performance.now() - v.marks.start;
    const event = v.sticker && v.sticker.revision > 0 ? "enriched_paint" : "preview_paint";
    if (event === "preview_paint") setPaintMs(t);
    onTiming?.({
      vin: v.vin, via: v.via, source: v.source, event, startedAt: v.marks.start, paintMs: t,
      inventoryMs: since(v, v.marks.inventory), previewMs: since(v, v.marks.preview), enrichedMs: since(v, v.marks.enriched), trace: v.trace,
    });
  }, [flow, onTiming]);

  // Every action asks the flow for the same PDF: the session's, made once per drawing, or the one that came with the answer.
  const loadPdf = useCallback(async (): Promise<PdfLoad> => {
    const got = await flow.pdf();
    if (got.ok) return { ok: true, blob: pdfBlob(got.bytes) };
    return { ok: false, note: `${got.notice.title}. ${got.notice.body}`, offer: got.notice.offer === "relookup" ? "relookup" : undefined };
  }, [flow]);
  const onWarm = useCallback(() => {
    const st = flow.getState();
    if (st.sticker?.token && st.pdf.status === "idle") void flow.pdf();
  }, [flow]);
  const { actions, notes } = useStickerActions({
    authorized,
    ready: !!s?.previewSvg,
    // The answer's own label and disclosure name the file, the print header and the share text.
    meta: { vin, title, documentLabel: s?.result.document_label ?? null, disclosure: s?.result.disclosure ?? null, sampleData },
    loadPdf,
    onWarm,
    fallbackSvg: s?.previewSvg ? { svg: s.previewSvg, width: page.width, height: page.height } : null,
    onRelookup: onAskRelookup,
    output,
  });

  const busy = busyPhase(view);
  const terminal = view.phase === "outcome" && view.outcome && view.outcome.kind !== "cancelled" ? view.outcome : null;
  const cancelled = view.phase === "outcome" && view.outcome?.kind === "cancelled" ? view.outcome : null;
  const state = s ? COMPLETENESS[s.result.state] ?? COMPLETENESS.unavailable : null;
  const stateChip = state && <StatusChip tone={state.tone}>{state.label}</StatusChip>;
  const sampleChip = sampleData && <StatusChip tone="warning">Sample data</StatusChip>;
  // Until the decode names the vehicle, the heading says only what the VIN proves (a WMI names the maker, not the brand).
  const heading = title ?? (view.facts?.modelYear ? `Model year ${view.facts.modelYear}` : vin);
  const note = (o: FlowOutcome) => (
    <OutcomeNote outcome={o} view={view} inStockHref={href} onRetry={() => flow.retry()} onRepurchase={() => flow.confirmRepurchase()} onRelookup={() => flow.relookup()} />
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="min-w-0 space-y-4">
        <VinFactsCard view={view} />
        {terminal && !s ? note(terminal) : (
          <AdminCard
            // A phone keeps a narrow inset so the drawing fits wider.
            headerClassName="max-sm:px-4"
            bodyClassName="max-sm:px-2"
            title={<span id="instant-sticker-result-title" tabIndex={-1} className="block truncate focus:outline-none">{heading}</span>}
            // On a phone the completeness chip sits beside the VIN, so the vehicle's name keeps the whole first line.
            // That line is held at the chip's height from the start, so the frame below does not move when it appears;
            // wider, it is held at 20px, which keeps the header as tall as the 44px Cancel it shows on a touch screen.
            // Only that one chip fits beside a VIN at 393px: how the sticker got here is said by the timing line, and
            // sample data by the note at the top of the screen.
            description={
              <span className="flex min-h-[20px] flex-wrap items-center gap-x-3 gap-y-1 max-sm:min-h-[24px]">
                <span className="font-mono">{vin}</span>
                {!busy && stateChip && <span className="flex items-center sm:hidden" data-result-chips="phone">{stateChip}</span>}
              </span>
            }
            action={
              busy ? (
                <AdminButton onClick={() => flow.cancel()} className={TOUCH_TARGET}><X className={`${ICON.button} flex-shrink-0`} aria-hidden="true" /> Cancel</AdminButton>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2 max-sm:hidden" data-result-chips="wide">
                  {stateChip}
                  {view.via && VIA_LABEL[view.via] && <StatusChip tone="info">{VIA_LABEL[view.via]}</StatusChip>}
                  {sampleChip}
                </div>
              )
            }
          >
            {s && !s.previewSvg ? (
              <InlineNote tone="warning" title="No sticker was drawn for this vehicle">
                {s.result.template.status === "selected"
                  ? "The approved template could not hold this vehicle's content, so nothing was drawn."
                  : `A sticker is drawn only on an owner-approved template for the vehicle's own make and powertrain${s.result.template.reason ? ` (${s.result.template.reason.replace(/_/g, " ")})` : ""}. The decoded details are on the right.`}
              </InlineNote>
            ) : (
              <StickerFrame
                svg={s?.previewSvg ?? null}
                page={page}
                title={title ?? heading}
                vin={vin}
                documentLabel={s?.result.document_label ?? null}
                actions={actions ?? undefined}
                onShown={onShown}
                standInLabel={`The window sticker for VIN ${vin} is on its way`}
              />
            )}
            {view.phase === "waiting" && view.outcome?.kind === "notice" && (
              <p role="status" className="mt-2 text-[13px] leading-[18px] text-adm-ink" data-testid="instant-sticker-waiting">
                <span className="font-semibold">{view.outcome.notice.title}.</span> {view.outcome.notice.body} Asking again in {countdown ?? view.wait?.seconds ?? 0} s.
              </p>
            )}
            {cancelled && <div className="mt-2">{note(cancelled)}</div>}
            {s?.previewSvg && !canPrint && <p className="mt-2 text-[13px] leading-[18px] text-adm-muted">Your role can view this sticker but cannot print, download or share it.</p>}
            {s?.previewSvg && notes}
            {s && (
              <>
                <p className="mt-3 text-[13px] leading-[18px] text-adm-muted" data-testid="instant-sticker-disclosure">
                  <span className="font-semibold text-adm-ink">{s.result.document_label || "Reconstructed factory build report"}.</span> {s.result.disclosure}
                </p>
                <dl className="mt-3 space-y-1 text-[13px] leading-[18px] text-adm-muted">
                  {storeName && (
                    <div className="flex flex-wrap gap-x-2"><dt>Store</dt><dd className="min-w-0 text-adm-ink" data-testid="instant-sticker-result-store">{storeName}</dd></div>
                  )}
                  {s.result.template.status === "selected" && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt>Template</dt>
                      <dd className="min-w-0 break-all font-mono text-[12px] text-adm-ink">{s.result.template.template_key ?? s.result.template.layout_family}</dd>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-2">
                    <dt>Data revision</dt>
                    <dd className="flex min-w-0 flex-wrap gap-x-3 font-mono text-[12px] text-adm-ink">
                      {s.dataRevision
                        ? [s.dataRevision.decode, s.dataRevision.epa && `EPA ${s.dataRevision.epa}`, s.dataRevision.nhtsa && `NHTSA ${s.dataRevision.nhtsa}`, s.dataRevision.templates && `templates ${s.dataRevision.templates}`]
                          .filter((x): x is string => !!x).map((x) => <span key={x} className="break-all">{x}</span>)
                        : <span>Not stated by the server</span>}
                    </dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2"><dt>Decoded</dt><dd className="text-adm-ink">{new Date(s.result.generated_at).toLocaleString("en-US")}</dd></div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt>Session</dt>
                    <dd className="text-adm-ink" data-testid="instant-sticker-session">
                      {s.token && s.expiresAt ? `Held in this tab until ${new Date(s.expiresAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : s.eagerPdf ? "None issued; the PDF came with the answer" : "None; a PDF would need a new lookup"}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-[12px] leading-[18px] text-adm-muted" data-testid="instant-sticker-timing">
                  {/* Its line is held before the paint, so the time landing moves nothing below it. */}
                  <span className="block min-h-[18px]">{paintMs !== null ? <>Sticker on screen {ms(paintMs)} after the VIN was accepted.</> : null}</span>
                  {view.steps.inventory === "running" ? <>Inventory check still running.</> : <>Inventory check {ms(view.trace.inventoryMs)}.</>}{" "}
                  {view.via === "lookup" ? <>VIN lookup {ms(view.trace.lookupMs)}.</> : view.via === "session" ? <>Redrawn from the session in {ms(view.trace.sessionMs)}; no lookup.</> : view.via === "joined" ? <>Joined a lookup already running; no second lookup.</> : <>No lookup: shown from this session.</>}
                  {view.trace.enrichMs !== null && <> Enrichment {ms(view.trace.enrichMs)}.</>}
                  {sampleData && <> Sample-data timings do not measure the live service.</>}
                </p>
              </>
            )}
          </AdminCard>
        )}
      </div>
      {/* Below xl the details sit under the card, which grows when the answer adds its notes: a stand-in there would be pushed down, so none is drawn. */}
      <div className="min-w-0">{s ? <Details view={view} sticker={s} /> : terminal ? null : <div className="max-xl:hidden"><DetailSkeleton /></div>}</div>
    </div>
  );
}

export default function InstantStickerFlow({
  access, identity, inventory, instantVin, store, ocr, canPrint, canRepurchase, liveLookups, storeSelection, output, scenarios, inStockHref, onTiming, registry,
  lookupTimeoutMs,
}: InstantStickerFlowProps) {
  const { flow, view } = useInstantStickerFlow({ access, identity, inventory, instantVin, store, liveLookups, canRepurchase, registry, lookupTimeoutMs });
  const sampleData = instantVin.origin === "fixture" || inventory.origin === "fixture";
  const [entry, setEntry] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [askRelookup, setAskRelookup] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const choice = storeSelection?.choice ?? null;
  // Nothing is scanned until the store is known (STORE-CONTRACT.md). Without a tenant there is no choice to wait for.
  const storeBlocked = !!choice && !storeReady(choice);
  const storeName = choice && (choice.status === "single" || choice.status === "chosen") ? choice.store.name : null;

  const start = useCallback((raw: string, source: EntrySource) => {
    if (storeBlocked) return;
    flow.submit(raw, source);
  }, [flow, storeBlocked]);

  // A new scan: on a phone the sticker's frame sits below the entry card, so it is brought up the
  // moment the VIN is accepted. The frame is already its final size, so the sticker lands in view (PERF-4).
  useLayoutEffect(() => {
    if (!view.scan) return;
    const el = resultRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const camera = view.source === "barcode" || view.source === "ocr";
    const bring = () => {
      if (camera || el.getBoundingClientRect().top > window.innerHeight * 0.6) el.scrollIntoView({ block: "start", behavior: "auto" });
    };
    if (camera || typeof requestAnimationFrame !== "function") { bring(); return; }
    // A typed VIN starts its scan inside the keystroke, and the browser then scrolls the field's caret back
    // into view, undoing a scroll made here. So the result is brought up once the keystroke has settled, and
    // checked once more a frame later (PERF2-6). On a touch screen the field gives up the keyboard first,
    // which would otherwise cover the sticker.
    const field = document.activeElement;
    if (field instanceof HTMLElement && field.id === "instant-sticker-entry" && window.matchMedia?.("(pointer: coarse)").matches) field.blur();
    let second = 0;
    const first = requestAnimationFrame(() => { bring(); second = requestAnimationFrame(bring); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [view.scan, view.source]);

  const title = view.sticker ? vehicleTitle(view.sticker.result) : null;
  useEffect(() => {
    if (view.phase === "sticker" && title) {
      setAnnounce(`${title} is ready.`);
      document.getElementById("instant-sticker-result-title")?.focus({ preventScroll: true });
    } else if (view.phase === "outcome") {
      setAnnounce("");
      resultRef.current?.focus({ preventScroll: true });
    } else if (view.phase === "inventory") setAnnounce("Checking inventory");
    else if (view.phase === "lookup") setAnnounce("Looking up the VIN");
    else if (view.phase === "session") setAnnounce("Redrawing the sticker from this session");
  }, [view.phase, view.scan, title]);
  useEffect(() => {
    if (view.enrich.status === "done") setAnnounce("Fuel economy and safety data added to the sticker.");
  }, [view.enrich.status]);

  const href = inStockHref ?? ((v: InventoryVehicleRef) => `/factory-sticker/${v.id}`);
  const isStock = useCallback((text: string) => parseEntry(text, "typed").kind === "stock", []);
  const entryHint = storeBlocked
    ? choice?.status === "failed" ? "No scan starts until the dealership's stores can be read." : choice?.status === "loading" ? "Reading this dealership's stores." : "Choose the store above before the first scan."
    : null;

  return (
    <div className="space-y-5">
      {scannerOpen && (
        <VinBarcodeScanner
          formats={VIN_BARCODE_FORMATS}
          ocr={ocr}
          onClose={() => setScannerOpen(false)}
          onDetected={(value: string, via?: VinDetectedVia) => {
            setScannerOpen(false);
            setEntry(value);
            start(value, via === "ocr" ? "ocr" : via === "typed" ? "typed" : "barcode");
          }}
        />
      )}
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      {sampleData && (
        <InlineNote tone="warning" title="Sample data">
          Every vehicle and store on this screen is made up. Answers come from the shared instant-vin/1 fixtures, not from a live lookup or this dealership's inventory.
        </InlineNote>
      )}

      <AdminCard title="Scan or enter a vehicle" description="Scan the door-jamb barcode, read the printed VIN with the camera, or type it. A stock number is checked against inventory only.">
        {storeSelection && <StorePicker selection={storeSelection} />}
        <VinEntryForm
          value={entry}
          onValueChange={setEntry}
          onStart={(raw) => start(raw, "typed")}
          onScan={() => setScannerOpen(true)}
          disabled={storeBlocked}
          hint={entryHint}
          isStock={isStock}
        />

        {scenarios && scenarios.length > 0 && (
          <fieldset className="mt-5 border-t border-adm-border pt-4" disabled={storeBlocked}>
            <legend className="float-left mb-2 w-full text-[13px] font-semibold leading-[18px] text-adm-ink">Sample vehicles and cases</legend>
            <div className="clear-both grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {scenarios.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  data-scenario={sc.id}
                  onClick={() => { setEntry(sc.entry); start(sc.entry, "typed"); }}
                  className="min-h-[44px] rounded-md border border-adm-border bg-adm-surface px-3 py-2 text-left hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary disabled:opacity-50"
                >
                  <span className="block text-[13px] font-semibold leading-[18px] text-adm-ink">{sc.label}</span>
                  <span className="block text-[12px] leading-[16px] text-adm-muted">{sc.expects}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}
      </AdminCard>

      <div ref={resultRef} tabIndex={-1} className="scroll-mt-3 space-y-3 focus:outline-none" data-phase={view.phase} data-testid="instant-sticker-result">
        {view.phase === "idle" && (
          <AdminCard>
            <EmptyState compact title="No vehicle yet" detail="Scan or type a VIN. A vehicle already in inventory opens its saved sticker; any other valid VIN is looked up once and drawn on its approved factory template." />
          </AdminCard>
        )}

        {view.phase !== "idle" && !view.facts && view.outcome && (
          <OutcomeNote outcome={view.outcome} view={view} inStockHref={href} onRetry={() => flow.retry()} onRepurchase={() => flow.confirmRepurchase()} onRelookup={() => flow.relookup()} />
        )}

        {view.facts && (
          <ScanResult
            key={view.scan}
            flow={flow}
            view={view}
            authorized={canPrint && !!identity}
            canPrint={canPrint}
            sampleData={sampleData}
            storeName={storeName}
            output={output}
            href={href}
            onTiming={onTiming}
            onAskRelookup={() => setAskRelookup(true)}
          />
        )}
      </div>
      <PaidLookupConfirm
        open={askRelookup}
        why="This sticker's decode session has ended, so a PDF needs the decode again."
        onCancel={() => setAskRelookup(false)}
        onConfirm={() => { setAskRelookup(false); flow.relookup(); }}
      />
    </div>
  );
}
