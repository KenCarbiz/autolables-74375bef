import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Download, FileText, Loader2, Printer, ScanLine, Share2, X } from "lucide-react";
import { toast } from "sonner";
import VinBarcodeScanner, { VIN_BARCODE_FORMATS, type VinDetectedVia } from "@/components/scan/VinBarcodeScanner";
import {
  AdminButton, AdminCard, AdminLinkButton, EmptyState, ICON, InlineNote, KeyValueList, SkeletonBlock, StatusChip,
} from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";
import { epaLine, priceRows, pricingNote, safetyLine, vehicleTitle, centsToDollars } from "@/lib/instantVin";
import type {
  AccessDenial, FlowPhase, InstantStickerAccess, InstantStickerOutcome, InstantStickerTrace, InstantVinPort,
  InventoryPort, InventoryVehicleRef, ScanIdentity, StickerAnswer, StickerVia,
} from "@/lib/instantSticker/contract";
import { parseEntry, runInstantSticker, stickerPdf, type EntrySource } from "@/lib/instantSticker/orchestrate";
import type { ReuseStore } from "@/lib/instantSticker/sessionReuse";
import type { VinOcrReader } from "@/lib/instantSticker/vinOcr";
import type { FixtureScenario } from "@/lib/instantSticker/fixtures/backend";
import StickerViewer from "./StickerViewer";
import { canSharePdf, downloadBlob, pdfBlob, printSvg, sharePdf, svgPageSize } from "./stickerFiles";

/** Time from the scan or entry to the server's drawing on screen, measured in this browser. */
export interface ScanTiming {
  vin: string;
  via: StickerVia;
  /** performance.now() when the scan or entry began. */
  startedAt: number;
  shownMs: number;
  trace: InstantStickerTrace;
}

type ViewState =
  | { step: "idle" }
  | { step: "running"; vin: string | null; phase: FlowPhase | null; startedAt: number }
  | { step: "done"; outcome: Exclude<InstantStickerOutcome, { kind: "result" }>; trace: InstantStickerTrace }
  | { step: "sticker"; vin: string; answer: StickerAnswer; via: StickerVia; trace: InstantStickerTrace; startedAt: number };

const DENIAL_TEXT: Record<AccessDenial | "inventory" | "server" | "no_tenant", string> = {
  feature_off: "Instant Sticker is switched off for this dealership.",
  rooftop_not_permitted: "Instant Sticker is not enabled for this rooftop.",
  no_entitlement: "This dealership's AutoLabels subscription is not active.",
  no_capability: "Your role cannot create documents, so it cannot build a sticker.",
  inventory: "You do not have access to this dealership's inventory.",
  server: "instant-vin refused this account for this dealership.",
  no_tenant: "Your account is not linked to a dealership yet.",
};

const ms = (n: number | null): string => (n === null ? "not run" : n < 1 ? "under 1 ms" : `${Math.round(n)} ms`);

const clockTime = (epochMs: number): string => new Date(epochMs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const inMinutes = (seconds: number): string => {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} seconds`;
  const m = Math.round(seconds / 60);
  return m === 1 ? "1 minute" : `${m} minutes`;
};

function retryText(o: Extract<InstantStickerOutcome, { kind: "refused" }>): string | null {
  if (o.retryAt === null || o.retryAfterSeconds === null) return null;
  return `It can be looked up again at ${clockTime(o.retryAt)}, in about ${inMinutes(o.retryAfterSeconds)}.`;
}

function RefusalNote({ outcome, onRetry }: { outcome: Extract<InstantStickerOutcome, { kind: "refused" }>; onRetry: () => void }) {
  const retry = retryText(outcome);
  const again = <AdminButton onClick={onRetry}>Try again</AdminButton>;
  switch (outcome.refusal) {
    case "disabled":
      return <InlineNote tone="neutral" title="Instant VIN is not switched on for this rooftop">An administrator turns it on for the rooftop. Nothing was looked up and nothing was charged.</InlineNote>;
    case "not_configured":
      return <InlineNote tone="neutral" title="Instant VIN is not configured yet">The decode provider is not set up on the server. Nothing was looked up.</InlineNote>;
    case "emergency_stop":
      return <InlineNote tone="danger" title="Instant VIN lookups are stopped">The owner has paused every lookup. Nothing was looked up and nothing was charged.</InlineNote>;
    case "budget":
      return <InlineNote tone="warning" title="The lookup allowance is used up">No further lookups run until the allowance resets or is raised. Nothing was charged for this scan.{retry ? ` ${retry}` : ""}</InlineNote>;
    case "duplicate_recent_pull":
      return (
        <InlineNote tone="warning" title="This VIN was looked up recently">
          It is not bought twice in a row, so nothing was looked up. {retry ?? "It can be looked up again later."} A sticker opened on this device stays available for this session.
        </InlineNote>
      );
    case "in_flight":
      return (
        <InlineNote tone="info" title="This VIN is being looked up right now" action={again}>
          Another scan of it has not finished. {retry ?? "Try again in a moment."}
        </InlineNote>
      );
    case "unsupported":
      return <InlineNote tone="warning" title="No build data for this VIN">The decode provider has no build record for it, so no sticker can be drawn.</InlineNote>;
    case "provider_unavailable":
      return (
        <InlineNote tone="danger" title="The VIN lookup did not finish" action={again}>
          {/rate_limited/.test(outcome.reason) ? "The decode provider is busy." : /timeout/.test(outcome.reason) ? "The decode provider did not answer in time." : "The lookup failed."} Nothing was drawn. It is not retried on its own.
        </InlineNote>
      );
    default:
      return <InlineNote tone="danger" title="instant-vin refused the request">{outcome.reason || outcome.refusal}. Nothing was drawn.</InlineNote>;
  }
}

function OutcomeNote({ outcome, onRetry, inStockHref }: {
  outcome: Exclude<InstantStickerOutcome, { kind: "result" }>; onRetry: () => void; inStockHref: (v: InventoryVehicleRef) => string;
}) {
  switch (outcome.kind) {
    case "invalid_vin":
      return <InlineNote tone="danger" title="That is not a valid VIN">{outcome.message} No lookup was made.</InlineNote>;
    case "unauthorized":
      return <InlineNote tone="danger" title="Not allowed">{DENIAL_TEXT[outcome.denial]} No lookup was made.</InlineNote>;
    case "stock_miss":
      return (
        <InlineNote tone="warning" title={`Stock number ${outcome.stock} was not found`}>
          {outcome.lookupConnected
            ? "No vehicle in this dealership's inventory carries that stock number. Enter the 17-character VIN instead. No lookup was made."
            : "Stock number lookup is not connected yet. Enter the 17-character VIN instead. No lookup was made."}
        </InlineNote>
      );
    case "ambiguous_match":
      return (
        <InlineNote tone="warning" title={outcome.count ? `${outcome.count} inventory records match this VIN` : "More than one inventory record matches this VIN"}>
          Resolve the duplicate in Inventory first. No sticker was built and no lookup was made.
        </InlineNote>
      );
    case "lookup_failed":
      return (
        <InlineNote tone="danger" title="Inventory could not be checked" action={<AdminButton onClick={onRetry}>Try again</AdminButton>}>
          {outcome.where === "server" ? "instant-vin could not confirm this dealership's inventory. " : ""}Without that check the VIN is not looked up, so nothing was requested.
        </InlineNote>
      );
    case "in_stock":
      return (
        <InlineNote
          tone="success"
          title="This vehicle is already in inventory"
          action={<AdminLinkButton variant="primary" to={inStockHref(outcome.vehicle)}>Open its window sticker</AdminLinkButton>}
        >
          {outcome.vehicle.label ?? outcome.vehicle.vin}. Its sticker is built from the saved vehicle record, as before.
        </InlineNote>
      );
    case "server_match":
      return (
        <InlineNote tone="success" title="This VIN is in your inventory" action={<AdminLinkButton to="/inventory">Open Inventory</AdminLinkButton>}>
          instant-vin found it in this dealership's inventory feed, so nothing was looked up. Open the vehicle from Inventory to print its sticker.
        </InlineNote>
      );
    case "refused":
      return <RefusalNote outcome={outcome} onRetry={onRetry} />;
    case "service_error": {
      const copy: Record<typeof outcome.why, [string, string]> = {
        network: ["instant-vin could not be reached", "Check the connection and try again. Nothing was drawn."],
        not_deployed: ["instant-vin is not available", "The lookup service did not answer. Nothing was looked up."],
        contract_mismatch: ["instant-vin answered in a form this screen does not read", "The answer is not shown. Nothing was drawn."],
        malformed: ["instant-vin sent an answer this screen could not read", "The answer is not shown. Nothing was drawn."],
        vin_mismatch: ["The answer was for another VIN", "It is not shown, so one car's sticker never appears for another."],
        live_off: ["Live VIN lookups are off in this app", "The VIN is not in inventory, and this build does not send it to instant-vin."],
      };
      const [title, body] = copy[outcome.why];
      return <InlineNote tone="danger" title={title} action={outcome.why === "network" ? <AdminButton onClick={onRetry}>Try again</AdminButton> : undefined}>{body}</InlineNote>;
    }
    case "cancelled":
      return <InlineNote tone="neutral" title="Cancelled">Nothing was built.</InlineNote>;
  }
}

const STEPS: Array<{ phase: FlowPhase | "draw"; label: string }> = [
  { phase: "inventory", label: "Inventory check" },
  { phase: "lookup", label: "VIN lookup" },
  { phase: "draw", label: "Sticker" },
];

function Steps({ phase }: { phase: FlowPhase | null }) {
  const at = phase === "render" || phase === "reuse" ? 1 : phase === "lookup" ? 1 : 0;
  return (
    <ol className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] leading-[18px]" aria-label="Progress">
      {STEPS.map((s, i) => (
        <li key={s.phase} className={cn("flex items-center gap-2", i < at ? "text-adm-success" : i === at ? "font-semibold text-adm-ink" : "text-adm-muted")} aria-current={i === at ? "step" : undefined}>
          {i === at ? <Loader2 className={`${ICON.inline} flex-shrink-0 animate-spin text-adm-primary`} aria-hidden="true" /> : <span className={cn("inline-block h-2.5 w-2.5 rounded-full", i < at ? "bg-adm-success" : "bg-adm-border")} aria-hidden="true" />}
          {s.phase === "lookup" && (phase === "render" || phase === "reuse") ? "Sticker from this session" : s.label}
        </li>
      ))}
    </ol>
  );
}

const PHASE_TEXT: Record<FlowPhase, string> = {
  inventory: "Checking inventory",
  reuse: "Checking this session",
  lookup: "Looking up the VIN and drawing its sticker",
  render: "Redrawing the sticker from this session",
};

/** The page skeleton, in the same grid as the result, shown the moment a VIN is entered. */
function ScanSkeleton({ vin, phase, onCancel }: { vin: string | null; phase: FlowPhase | null; onCancel: () => void }) {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <AdminCard
          title={<span className="flex items-center gap-3"><Loader2 className={`${ICON.status} flex-shrink-0 animate-spin text-adm-primary`} aria-hidden="true" />{phase ? PHASE_TEXT[phase] : "Starting"}</span>}
          description={vin ? <span className="font-mono">{vin}</span> : undefined}
          action={<AdminButton onClick={onCancel}><X className={ICON.button} aria-hidden="true" /> Cancel</AdminButton>}
        >
          <div className="space-y-3">
            <Steps phase={phase} />
            <SkeletonBlock className="h-10 w-full max-w-[420px]" />
            <div className="rounded-[6px] border border-adm-border bg-adm-preview p-4">
              <div className="relative mx-auto w-full bg-white shadow-sm" style={{ aspectRatio: "792 / 612" }}>
                <SkeletonBlock className="absolute inset-0 rounded-none" />
              </div>
            </div>
          </div>
        </AdminCard>
        <div className="space-y-4">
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
      </div>
    </div>
  );
}

const COMPLETENESS: Record<string, { tone: "success" | "warning" | "neutral"; label: string }> = {
  complete: { tone: "success", label: "Complete" },
  partial: { tone: "warning", label: "Partial" },
  unsupported: { tone: "neutral", label: "No sticker" },
  unavailable: { tone: "neutral", label: "No build data" },
};

const VIA_LABEL: Record<StickerVia, string | null> = {
  lookup: null,
  session: "Kept for this session",
  render: "Redrawn from this session",
};

const IDENTITY_ROWS: Array<[keyof StickerAnswer["result"]["identity"], string]> = [
  ["version", "Version"], ["body", "Body"], ["engine", "Engine"], ["transmission", "Transmission"], ["drivetrain", "Drivetrain"], ["fuel_type", "Fuel"],
];

function StickerResult({
  vin, answer, via, trace, sampleData, canPrint, identity, instantVin, reuse, startedAt, onTiming,
}: {
  vin: string; answer: StickerAnswer; via: StickerVia; trace: InstantStickerTrace; sampleData: boolean; canPrint: boolean;
  identity: ScanIdentity | null; instantVin: InstantVinPort; reuse: ReuseStore; startedAt: number; onTiming?: (t: ScanTiming) => void;
}) {
  const { result, previewSvg } = answer;
  const title = vehicleTitle(result);
  const state = COMPLETENESS[result.state] ?? COMPLETENESS.unavailable;
  const page = useMemo(() => (previewSvg ? svgPageSize(previewSvg) : null), [previewSvg]);
  const filename = `${sampleData ? "SAMPLE-" : ""}window-sticker-${vin}.pdf`;
  const [shownMs, setShownMs] = useState<number | null>(null);
  const [pdf, setPdf] = useState<{ status: "idle" | "working" | "failed"; blob: Blob | null; note: string | null }>({ status: "idle", blob: null, note: null });
  const [shareRetry, setShareRetry] = useState(false);
  const shareable = useMemo(() => canSharePdf(), []);
  const pdfController = useRef<AbortController | null>(null);
  useEffect(() => () => pdfController.current?.abort(), []);

  const onShown = useCallback(() => {
    const t = performance.now() - startedAt;
    setShownMs(t);
    onTiming?.({ vin, via, startedAt, shownMs: t, trace });
  }, [startedAt, onTiming, vin, via, trace]);

  const getPdf = async (): Promise<Blob | null> => {
    if (pdf.blob) return pdf.blob;
    if (!identity) return null;
    pdfController.current?.abort();
    const mine = new AbortController();
    pdfController.current = mine;
    setPdf({ status: "working", blob: null, note: null });
    const got = await stickerPdf({ identity, vin, instantVin, reuse, signal: mine.signal });
    if (mine.signal.aborted) return null;
    if (got.ok) {
      const blob = pdfBlob(got.bytes);
      setPdf({ status: "idle", blob, note: null });
      return blob;
    }
    const o = got.outcome;
    const note = o.kind === "refused" && o.refusal === "duplicate_recent_pull"
      ? `The PDF needs a fresh lookup, and this VIN was looked up recently.${o.retryAt ? ` Try after ${clockTime(o.retryAt)}.` : ""} Print still works.`
      : o.kind === "refused" && o.refusal === "budget"
        ? "The PDF needs a fresh lookup, and the lookup allowance is used up. Print still works."
        : o.kind === "service_error" && o.why === "network"
          ? "instant-vin could not be reached for the PDF. Print still works."
          : "The PDF could not be prepared. Print still works.";
    setPdf({ status: "failed", blob: null, note });
    return null;
  };

  const download = async () => {
    const blob = await getPdf();
    if (blob) downloadBlob(blob, filename);
  };

  const share = async () => {
    const blob = await getPdf();
    if (!blob) return;
    if (!shareable) {
      downloadBlob(blob, filename);
      toast.message("This browser cannot share files, so the PDF was downloaded.");
      return;
    }
    try {
      const outcome = await sharePdf(blob, filename, `Window sticker ${title}`);
      setShareRetry(outcome === "needs_gesture");
    } catch {
      toast.error("The sticker could not be shared.");
    }
  };

  const working = pdf.status === "working";
  const actions = canPrint && previewSvg ? (
    <>
      <AdminButton variant="primary" onClick={() => void download()} disabled={working} aria-busy={working} className="flex-1 sm:flex-none">
        {working ? <Loader2 className={`${ICON.button} animate-spin`} aria-hidden="true" /> : <Download className={ICON.button} aria-hidden="true" />}
        {working ? "Preparing PDF" : "Download PDF"}
      </AdminButton>
      <AdminButton onClick={() => page && printSvg(previewSvg, page.width, page.height, `Window sticker ${vin}`)} disabled={!page} title="Print" className="min-w-[44px]">
        <Printer className={ICON.button} aria-hidden="true" /> <span className="max-sm:sr-only">Print</span>
      </AdminButton>
      <AdminButton
        onClick={() => void share()}
        disabled={working}
        title={shareable ? "Share the PDF" : "This browser cannot share files; the PDF is downloaded instead"}
        className="min-w-[44px]"
      >
        <Share2 className={ICON.button} aria-hidden="true" /> <span className="max-sm:sr-only">{shareRetry ? "Share now" : "Share"}</span>
      </AdminButton>
    </>
  ) : null;

  const rows = priceRows(result);
  const ext = result.colors.exterior?.status === "available" ? result.colors.exterior.value : null;
  const int = result.colors.interior?.status === "available" ? result.colors.interior.value : null;
  const rev = answer.dataRevision;
  const template = result.template;

  return (
    <div className="space-y-4">
      <InlineNote tone="info" title={result.document_label || "Reconstructed factory build report"}>
        {result.disclosure}
      </InlineNote>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <AdminCard
          title={<span id="instant-sticker-result-title" tabIndex={-1} className="focus:outline-none">{title}</span>}
          description={<span className="font-mono">{vin}</span>}
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <StatusChip tone={state.tone}>{state.label}</StatusChip>
              {VIA_LABEL[via] && <StatusChip tone="info">{VIA_LABEL[via]}</StatusChip>}
              {sampleData && <StatusChip tone="warning">Sample data</StatusChip>}
            </div>
          }
        >
          {previewSvg ? (
            <StickerViewer svg={previewSvg} title={title} vin={vin} onShown={onShown} actions={actions} />
          ) : (
            <InlineNote tone="warning" title="No sticker was drawn for this vehicle">
              {template.status === "selected"
                ? "The approved template could not hold this vehicle's content, so nothing was drawn."
                : `A sticker is drawn only on an owner-approved template for the vehicle's own make and powertrain${template.reason ? ` (${template.reason.replace(/_/g, " ")})` : ""}. The decoded details are on the right.`}
            </InlineNote>
          )}
          {previewSvg && !canPrint && <p className="mt-2 text-[13px] leading-[18px] text-adm-muted">Your role can view this sticker but cannot print, download or share it.</p>}
          {pdf.note && <p role="alert" className="mt-2 text-[13px] leading-[18px] text-adm-danger">{pdf.note}</p>}
          {shareRetry && <p role="status" className="mt-2 text-[13px] leading-[18px] text-adm-muted">The PDF is ready. Tap Share now to open the share sheet.</p>}

          <dl className="mt-4 space-y-1 text-[13px] leading-[18px] text-adm-muted">
            {template.status === "selected" && (
              <div className="flex flex-wrap gap-x-2">
                <dt>Template</dt>
                <dd className="min-w-0 break-all font-mono text-[12px] text-adm-ink">{template.template_key ?? template.layout_family}</dd>
              </div>
            )}
            <div className="flex flex-wrap gap-x-2">
              <dt>Data revision</dt>
              <dd className="flex min-w-0 flex-wrap gap-x-3 font-mono text-[12px] text-adm-ink">
                {rev
                  ? [rev.decode, rev.epa && `EPA ${rev.epa}`, rev.nhtsa && `NHTSA ${rev.nhtsa}`, rev.templates && `templates ${rev.templates}`]
                    .filter((x): x is string => !!x).map((x) => <span key={x} className="break-all">{x}</span>)
                  : <span>Not stated by the server</span>}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2"><dt>Decoded</dt><dd className="text-adm-ink">{new Date(result.generated_at).toLocaleString("en-US")}</dd></div>
          </dl>
          <p className="mt-2 text-[12px] leading-[18px] text-adm-muted" data-testid="instant-sticker-timing">
            {shownMs !== null ? <>Sticker on screen {ms(shownMs)} after the scan. </> : null}
            Inventory check {ms(trace.inventoryMs)}. {via === "lookup" ? <>VIN lookup {ms(trace.lookupMs)}.</> : via === "render" ? <>Redraw {ms(trace.renderMs)}; no lookup.</> : <>No lookup: shown from this session.</>}
            {sampleData && <> Sample-data timings do not measure the live service.</>}
          </p>
        </AdminCard>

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
            <p className="text-[13px] leading-[18px] text-adm-ink" data-instant="epa">{epaLine(result.epa)}</p>
            <p className="mt-2 text-[13px] leading-[18px] text-adm-ink" data-instant="nhtsa">{safetyLine(result.nhtsa)}</p>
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
      </div>
    </div>
  );
}

export interface InstantStickerViewProps {
  access: InstantStickerAccess;
  /** The signed-in person and the rooftop they are working in; null when they have no dealership. */
  identity: ScanIdentity | null;
  inventory: InventoryPort;
  instantVin: InstantVinPort;
  reuse: ReuseStore;
  /** Reading the printed VIN; absent leaves barcode and typing only. */
  ocr?: VinOcrReader;
  /** Whether this person may print, download and share documents. */
  canPrint: boolean;
  /** False keeps a confirmed miss on this side (INSTANT_STICKER_FLAGS.liveProvider). */
  liveLookups: boolean;
  /** Sample vehicles to offer; present only on the sample-data screen. */
  scenarios?: readonly FixtureScenario[];
  inStockHref?: (vehicle: InventoryVehicleRef) => string;
  onTiming?: (t: ScanTiming) => void;
}

export default function InstantStickerView({
  access, identity, inventory, instantVin, reuse, ocr, canPrint, liveLookups, scenarios, inStockHref, onTiming,
}: InstantStickerViewProps) {
  const sampleData = instantVin.origin === "fixture" || inventory.origin === "fixture";
  const [entry, setEntry] = useState("");
  const [state, setState] = useState<ViewState>({ step: "idle" });
  const [scannerOpen, setScannerOpen] = useState(false);
  const [announce, setAnnounce] = useState("");
  const controller = useRef<AbortController | null>(null);
  const last = useRef<{ raw: string; source: EntrySource } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const start = useCallback(async (raw: string, source: EntrySource) => {
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    last.current = { raw, source };
    const startedAt = performance.now();
    const parsed = parseEntry(raw, source);
    setState({ step: "running", vin: parsed.kind === "vin" ? parsed.vin : null, phase: null, startedAt });
    // On a phone the answer lands below the entry card; bring it up rather than leave it under the fold.
    requestAnimationFrame(() => {
      const r = resultRef.current;
      if (r && typeof r.scrollIntoView === "function" && r.getBoundingClientRect().top > window.innerHeight * 0.6) r.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    const { outcome, trace } = await runInstantSticker({
      raw, source, access, identity, inventory, instantVin, reuse, liveLookups, signal: mine.signal,
      onPhase: (phase, vin) => {
        if (controller.current !== mine) return;
        setState({ step: "running", vin, phase, startedAt });
        setAnnounce(PHASE_TEXT[phase]);
      },
    });
    // A newer scan owns the screen; this one's answer is dropped.
    if (controller.current !== mine) return;
    controller.current = null;
    if (outcome.kind === "result") {
      setState({ step: "sticker", vin: outcome.vin, answer: outcome.answer, via: outcome.via, trace, startedAt });
      setAnnounce(`${vehicleTitle(outcome.answer.result)} is ready.`);
      requestAnimationFrame(() => document.getElementById("instant-sticker-result-title")?.focus());
    } else {
      setState({ step: "done", outcome, trace });
      setAnnounce("");
      requestAnimationFrame(() => resultRef.current?.focus());
    }
  }, [access, identity, inventory, instantVin, reuse, liveLookups]);

  useEffect(() => () => controller.current?.abort(), []);

  const cancel = () => controller.current?.abort();

  const onChange = (value: string) => {
    const text = value.toUpperCase();
    setEntry(text);
    // A complete VIN needs no further tap. A stock number waits for Enter,
    // because a longer one may still be on its way.
    if (text.replace(/[^A-Z0-9]/g, "").length === 17 && parseEntry(text, "typed").kind !== "stock") void start(text, "typed");
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void start(entry, "typed");
  };

  const running = state.step === "running";
  const href = inStockHref ?? ((v: InventoryVehicleRef) => `/factory-sticker/${v.id}`);

  return (
    <div className="space-y-5">
      {scannerOpen && (
        <VinBarcodeScanner
          formats={VIN_BARCODE_FORMATS}
          ocr={ocr}
          onClose={() => setScannerOpen(false)}
          onDetected={(vin: string, via?: VinDetectedVia) => {
            setScannerOpen(false);
            setEntry(vin);
            void start(vin, via === "ocr" ? "ocr" : via === "typed" ? "typed" : "barcode");
          }}
        />
      )}
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      {sampleData && (
        <InlineNote tone="warning" title="Sample data">
          Every vehicle on this screen is made up. Answers come from the shared instant-vin/1 fixtures, not from a live lookup or this dealership's inventory.
        </InlineNote>
      )}

      <AdminCard title="Scan or enter a vehicle" description="Scan the door-jamb barcode, read the printed VIN with the camera, or type it. A stock number is checked against inventory only.">
        <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="instant-sticker-entry" className="block text-[13px] font-semibold leading-[18px] text-adm-ink">VIN or stock number</label>
            <input
              id="instant-sticker-entry"
              value={entry}
              onChange={(e) => onChange(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={40}
              aria-describedby="instant-sticker-entry-help"
              className="mt-1 h-11 w-full rounded-md border border-adm-border bg-adm-surface px-3 font-mono text-[16px] tracking-[0.04em] text-adm-ink placeholder:text-adm-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary"
              placeholder="17-character VIN"
            />
            <p id="instant-sticker-entry-help" className="mt-1 text-[12px] leading-[18px] text-adm-muted">
              The VIN is on the driver's door jamb and the dashboard plate. A VIN looked up in this browser tab opens again without a new lookup.
            </p>
          </div>
          <div className="flex gap-2 sm:pb-[22px]">
            <AdminButton type="submit" variant="primary" disabled={running || !entry.trim()} className="min-h-[44px] flex-1 sm:flex-none">
              <FileText className={ICON.button} aria-hidden="true" /> Build sticker
            </AdminButton>
            <AdminButton onClick={() => setScannerOpen(true)} disabled={running} className="min-h-[44px] flex-1 sm:flex-none">
              <ScanLine className={ICON.button} aria-hidden="true" /> Scan
            </AdminButton>
          </div>
        </form>

        {scenarios && scenarios.length > 0 && (
          <fieldset className="mt-5 border-t border-adm-border pt-4">
            <legend className="float-left mb-2 w-full text-[13px] font-semibold leading-[18px] text-adm-ink">Sample vehicles and cases</legend>
            <div className="clear-both grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {scenarios.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={running}
                  data-scenario={s.id}
                  onClick={() => { setEntry(s.entry); void start(s.entry, "typed"); }}
                  className="min-h-[44px] rounded-md border border-adm-border bg-adm-surface px-3 py-2 text-left hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary disabled:opacity-50"
                >
                  <span className="block text-[13px] font-semibold leading-[18px] text-adm-ink">{s.label}</span>
                  <span className="block text-[12px] leading-[16px] text-adm-muted">{s.expects}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}
      </AdminCard>

      <div ref={resultRef} tabIndex={-1} className="space-y-3 focus:outline-none" data-step={state.step}>
        {state.step === "idle" && (
          <AdminCard>
            <EmptyState compact title="No vehicle yet" detail="Scan or type a VIN. A vehicle already in inventory opens its saved sticker; any other valid VIN is looked up once and drawn on its approved factory template." />
          </AdminCard>
        )}

        {state.step === "running" && <ScanSkeleton vin={state.vin} phase={state.phase} onCancel={cancel} />}

        {state.step === "done" && (
          <>
            <OutcomeNote outcome={state.outcome} onRetry={() => last.current && void start(last.current.raw, last.current.source)} inStockHref={href} />
            {state.outcome.kind !== "cancelled" && (
              <p className="text-[12px] leading-[18px] text-adm-muted">
                Inventory check {ms(state.trace.inventoryMs)}. VIN lookup {ms(state.trace.lookupMs)}.
              </p>
            )}
          </>
        )}

        {state.step === "sticker" && (
          <StickerResult
            key={`${state.vin}-${state.startedAt}`}
            vin={state.vin}
            answer={state.answer}
            via={state.via}
            trace={state.trace}
            sampleData={sampleData}
            canPrint={canPrint}
            identity={identity}
            instantVin={instantVin}
            reuse={reuse}
            startedAt={state.startedAt}
            onTiming={onTiming}
          />
        )}
      </div>
    </div>
  );
}
