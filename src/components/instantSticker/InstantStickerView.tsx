import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Download, FileText, Loader2, Printer, ScanLine, Share2, X } from "lucide-react";
import { toast } from "sonner";
import VinBarcodeScanner from "@/components/scan/VinBarcodeScanner";
import {
  AdminButton, AdminCard, AdminLinkButton, EmptyState, ICON, InlineNote, KeyValueList, StatusChip,
} from "@/components/admin/v2/primitives";
import { layoutToSvg } from "@/lib/factorySticker/render/previewSvg.ts";
import type { VinScanSource } from "@/lib/vinScan";
import type {
  AccessDenial, InstantStickerAccess, InstantStickerOutcome, InstantStickerTrace, InventoryPort,
  VinIntelligencePort, VinIntelligenceReport,
} from "@/lib/instantSticker/contract";
import { parseEntry, runInstantSticker } from "@/lib/instantSticker/orchestrate";
import { FUEL_LABEL, prepareSticker, type FactRow, type PreparedSticker } from "@/lib/instantSticker/prepare";
import type { FixtureScenario } from "@/lib/instantSticker/fixtures/v1";
import { canShareFile, downloadBlob, printSvg, shareBlob, stickerPdf } from "./stickerFiles";

type Phase = "inventory" | "provider";

type ViewState =
  | { step: "idle" }
  | { step: "running"; phase: Phase | null }
  | { step: "done"; outcome: Exclude<InstantStickerOutcome, { kind: "report" }>; trace: InstantStickerTrace }
  | { step: "sticker"; report: VinIntelligenceReport; prepared: PreparedSticker; trace: InstantStickerTrace };

const DENIAL_TEXT: Record<AccessDenial | "inventory" | "provider", string> = {
  feature_off: "Instant Sticker is switched off for this dealership.",
  rooftop_not_permitted: "Instant Sticker is not enabled for this rooftop.",
  no_entitlement: "This dealership's AutoLabels subscription is not active.",
  no_capability: "Your role cannot create documents, so it cannot build a sticker.",
  inventory: "You do not have access to this dealership's inventory.",
  provider: "The VIN service refused this request.",
};

const ROUTE_KIND: Record<string, string> = {
  exact_variant: "Exact model template",
  make_master: "Make-wide master",
  catalog_exact: "Catalog template",
  catalog_brand: "Brand template",
};

const ms = (n: number | null): string => (n === null ? "not run" : n < 1 ? "under 1 ms" : `${Math.round(n)} ms`);

const FactList = ({ rows, emptyLabel = "Not provided" }: { rows: FactRow[]; emptyLabel?: string }) => (
  <KeyValueList
    divided
    className="grid-cols-[minmax(0,1fr)_auto]"
    rows={rows.map((r) => ({
      label: r.label,
      value: r.value === null
        ? <span className="text-adm-muted">{emptyLabel}</span>
        : <span className="font-semibold tabular-nums">{r.value}</span>,
    }))}
  />
);

const Timings = ({ trace, buildMs, sampleData }: { trace: InstantStickerTrace; buildMs: number | null; sampleData: boolean }) => (
  <p className="text-[12px] leading-[18px] text-adm-muted">
    Inventory check {ms(trace.inventoryMs)}. VIN lookup {ms(trace.providerMs)}.
    {buildMs !== null && <> Sticker drawn in {ms(buildMs)}.</>}
    {sampleData && <> These are sample-data timings and do not measure the live VIN service.</>}
  </p>
);

function OutcomeNote({ outcome, onRetry }: { outcome: Exclude<InstantStickerOutcome, { kind: "report" }>; onRetry: () => void }) {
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
        <InlineNote tone="warning" title={`${outcome.count} inventory records match this VIN`}>
          Resolve the duplicate in Inventory first. No sticker was built and no lookup was made.
        </InlineNote>
      );
    case "lookup_failed":
      return (
        <InlineNote tone="danger" title="Inventory could not be checked" action={<AdminButton onClick={onRetry}>Try again</AdminButton>}>
          Without that check the VIN is not looked up, so nothing was requested.
        </InlineNote>
      );
    case "in_stock":
      return (
        <InlineNote
          tone="success"
          title="This vehicle is already in inventory"
          action={<AdminLinkButton variant="primary" to={`/factory-sticker/${outcome.vehicle.id}`}>Open its window sticker</AdminLinkButton>}
        >
          {outcome.vehicle.label ?? outcome.vehicle.vin}. Its sticker is built from the saved vehicle record, as before.
        </InlineNote>
      );
    case "not_found":
      return <InlineNote tone="warning" title="No build data for this VIN">The VIN service has no record of {outcome.vin}, so there is nothing to print.</InlineNote>;
    case "ambiguous_variant":
      return (
        <InlineNote tone="warning" title="More than one build matches this VIN">
          {outcome.candidates.join(", ")}. A sticker is not built from a guess, so none was drawn.
        </InlineNote>
      );
    case "provider_failed":
      return (
        <InlineNote
          tone="danger"
          title={outcome.reason === "budget" ? "The VIN lookup budget is used up" : outcome.reason === "unavailable" ? "The VIN service is not connected" : "The VIN lookup failed"}
          action={outcome.retryable ? <AdminButton onClick={onRetry}>Try again</AdminButton> : undefined}
        >
          {outcome.reason === "budget"
            ? "No further lookups run until the budget is raised in Administration."
            : outcome.reason === "unavailable"
              ? "Live lookups stay off until the shared VIN service is connected and approved."
              : "Nothing was drawn. It was tried once and is not retried on its own."}
        </InlineNote>
      );
    case "cancelled":
      return <InlineNote tone="neutral" title="Cancelled">Nothing was built.</InlineNote>;
  }
}

function StickerResult({
  report, prepared, trace, sampleData, canPrint,
}: {
  report: VinIntelligenceReport; prepared: PreparedSticker; trace: InstantStickerTrace; sampleData: boolean; canPrint: boolean;
}) {
  const data = report.renderData;
  const vehicle = [data.identity.year, data.identity.make, data.identity.model, data.identity.trim].filter(Boolean).join(" ");
  const ready = prepared.kind === "ready" ? prepared : null;
  const svg = useMemo(() => (ready ? layoutToSvg(ready.model) : null), [ready]);
  const filename = `${sampleData ? "SAMPLE-" : ""}window-sticker-${report.vin}.pdf`;

  const [pdf, setPdf] = useState<Blob | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [actualSize, setActualSize] = useState(false);

  // Built after the sticker is on screen, so the PDF never delays it and the
  // download click stays a plain synchronous action.
  useEffect(() => {
    setPdf(null);
    setPdfFailed(false);
    if (!ready || !canPrint) return;
    let live = true;
    stickerPdf(ready.model)
      .then((blob) => { if (live) setPdf(blob); })
      .catch(() => { if (live) setPdfFailed(true); });
    return () => { live = false; };
  }, [ready, canPrint]);

  const equipment = ready && ready.model.fit.ok ? ready.model.fit.equipmentCounts ?? null : null;
  const trimmed = ready && ready.model.fit.ok && ready.model.fit.equipmentScope === "selected" && equipment;
  const { facts } = prepared;

  return (
    <div className="space-y-4">
      <InlineNote tone="info" title="Reconstructed report">
        Rebuilt from decoded vehicle data. This is not the original Monroney label the manufacturer issued for this vehicle.
      </InlineNote>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <AdminCard
          title={<span>{vehicle}</span>}
          description={<span className="font-mono">{report.vin}</span>}
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              {facts.fuelClass && <StatusChip tone="info">{FUEL_LABEL[facts.fuelClass]}</StatusChip>}
              {sampleData && <StatusChip tone="warning">Sample data</StatusChip>}
            </div>
          }
        >
          {ready && svg ? (
            <div className="space-y-3">
              <div
                tabIndex={0}
                role="group"
                aria-label="Sticker preview"
                className="overflow-auto rounded-[6px] border border-adm-border bg-adm-preview p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary"
              >
                <div
                  role="img"
                  aria-label={`Reconstructed window sticker for ${vehicle}, VIN ${report.vin}`}
                  data-product-surface="document"
                  className="bg-white shadow-sm [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
                  style={actualSize ? { width: (ready.model.width / 72) * 96 } : undefined}
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <AdminButton
                  variant="primary"
                  disabled={!canPrint || !pdf}
                  onClick={() => pdf && downloadBlob(pdf, filename)}
                >
                  {canPrint && !pdf && !pdfFailed
                    ? <Loader2 className={`${ICON.button} animate-spin`} aria-hidden="true" />
                    : <Download className={ICON.button} aria-hidden="true" />}
                  {canPrint && !pdf && !pdfFailed ? "Preparing PDF" : "Download PDF"}
                </AdminButton>
                <AdminButton
                  disabled={!canPrint}
                  onClick={() => printSvg(svg, ready.model.width, ready.model.height, `Window sticker ${report.vin}`)}
                >
                  <Printer className={ICON.button} aria-hidden="true" /> Print
                </AdminButton>
                {pdf && canShareFile(pdf, filename) && (
                  <AdminButton
                    disabled={!canPrint}
                    onClick={() => { shareBlob(pdf, filename, `Window sticker ${vehicle}`).catch(() => toast.error("The sticker could not be shared.")); }}
                  >
                    <Share2 className={ICON.button} aria-hidden="true" /> Share
                  </AdminButton>
                )}
                <AdminButton variant="ghost" aria-pressed={actualSize} onClick={() => setActualSize((v) => !v)}>
                  {actualSize ? "Fit to width" : "Actual size"}
                </AdminButton>
              </div>
              {!canPrint && <p className="text-[13px] leading-[18px] text-adm-muted">Your role can view this sticker but cannot print or share it.</p>}
              {pdfFailed && <p role="alert" className="text-[13px] leading-[18px] text-adm-danger">The PDF could not be prepared. Print still works.</p>}
              {trimmed && (
                <p className="text-[13px] leading-[18px] text-adm-muted">
                  {equipment.printed} of {equipment.total} standard equipment items fit on the page; the template prints the most significant ones.
                </p>
              )}
            </div>
          ) : prepared.kind === "unsupported_template" ? (
            <div className="space-y-3">
              <InlineNote tone="warning" title="No approved template for this vehicle">
                A sticker is drawn only on an owner-approved template for the vehicle's own make and powertrain, so none was drawn.
              </InlineNote>
              <ul className="list-disc space-y-1 pl-5 text-[14px] leading-[20px] text-adm-ink">
                {prepared.missing.map((m) => <li key={m}>{m}</li>)}
              </ul>
            </div>
          ) : prepared.kind === "needs_review" ? (
            <InlineNote tone="warning" title="This sticker needs a person to review it">
              {prepared.detail} Nothing was drawn.
            </InlineNote>
          ) : null}

          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] leading-[18px] text-adm-muted sm:grid-cols-2">
            {prepared.kind !== "unsupported_template" && (
              <div className="flex gap-2">
                <dt>Template</dt>
                <dd className="min-w-0 text-adm-ink">
                  {ROUTE_KIND[prepared.route.kind]} <span className="break-all font-mono text-[12px] text-adm-muted">{prepared.route.key}</span>
                </dd>
              </div>
            )}
            <div className="flex gap-2"><dt>Data revision</dt><dd className="font-mono text-[12px] text-adm-ink">{report.datasetRevision}</dd></div>
          </dl>
          <div className="mt-2"><Timings trace={trace} buildMs={ready ? ready.buildMs : null} sampleData={sampleData} /></div>
        </AdminCard>

        <div className="space-y-4">
          {facts.gaps.length > 0 && (
            <AdminCard title="Incomplete data" titleSize="sm" inset="sm" description="Missing values are left out. None is estimated or filled in.">
              <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[18px] text-adm-ink">
                {facts.gaps.map((g) => <li key={g}>{g}</li>)}
              </ul>
            </AdminCard>
          )}
          <AdminCard title="Fuel economy and environment" titleSize="sm" inset="sm" description="From the EPA record for this vehicle.">
            {facts.economy.length ? <FactList rows={facts.economy} /> : <p className="text-[13px] leading-[18px] text-adm-muted">{facts.economyNote}</p>}
          </AdminCard>
          <AdminCard title="Crash-test ratings" titleSize="sm" inset="sm" description="Verified NHTSA ratings only.">
            {facts.safety.length ? <FactList rows={facts.safety} emptyLabel="Not rated" /> : <p className="text-[13px] leading-[18px] text-adm-muted">{facts.safetyNote}</p>}
          </AdminCard>
        </div>
      </div>
    </div>
  );
}

export interface InstantStickerViewProps {
  inventory: InventoryPort;
  intelligence: VinIntelligencePort;
  access: InstantStickerAccess;
  /** Whether this person may print, download and share documents. */
  canPrint: boolean;
  /** Sample vehicles to offer; present only on the sample-data screen. */
  scenarios?: readonly FixtureScenario[];
}

export default function InstantStickerView({ inventory, intelligence, access, canPrint, scenarios }: InstantStickerViewProps) {
  const sampleData = intelligence.origin === "fixture" || inventory.origin === "fixture";
  const [entry, setEntry] = useState("");
  const [state, setState] = useState<ViewState>({ step: "idle" });
  const [scannerOpen, setScannerOpen] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const last = useRef<{ raw: string; source: VinScanSource } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const start = useCallback(async (raw: string, source: VinScanSource) => {
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    last.current = { raw, source };
    setState({ step: "running", phase: null });
    const { outcome, trace } = await runInstantSticker({
      raw, source, access, inventory, intelligence, signal: mine.signal,
      onPhase: (phase) => { if (controller.current === mine) setState({ step: "running", phase }); },
    });
    // A newer scan owns the screen; this one's answer is dropped.
    if (controller.current !== mine) return;
    controller.current = null;
    if (outcome.kind === "report") {
      setState({ step: "sticker", report: outcome.report, prepared: prepareSticker(outcome.report), trace });
    } else {
      setState({ step: "done", outcome, trace });
    }
    requestAnimationFrame(() => resultRef.current?.focus());
  }, [access, inventory, intelligence]);

  useEffect(() => () => controller.current?.abort(), []);

  const cancel = () => {
    controller.current?.abort();
  };

  const onChange = (value: string) => {
    const text = value.toUpperCase();
    setEntry(text);
    // A complete VIN needs no further tap. A stock number waits for Enter,
    // because a longer one may still be on its way.
    if (parseEntry(text, "typed").kind === "vin" && text.replace(/[^A-Z0-9]/g, "").length === 17) void start(text, "typed");
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void start(entry, "typed");
  };

  const running = state.step === "running";

  return (
    <div className="space-y-5">
      {scannerOpen && (
        <VinBarcodeScanner
          onClose={() => setScannerOpen(false)}
          onDetected={(vin) => { setScannerOpen(false); setEntry(vin); void start(vin, "barcode"); }}
        />
      )}

      {sampleData && (
        <InlineNote tone="warning" title="Sample data">
          Every vehicle on this screen is made up. Nothing here comes from a live VIN lookup or from this dealership's inventory.
        </InlineNote>
      )}

      <AdminCard title="Scan or enter a vehicle" description="A full VIN builds the sticker at once. A stock number is checked against inventory only.">
        <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="instant-sticker-entry" className="block text-[13px] font-semibold leading-[18px] text-adm-ink">VIN or stock number</label>
            <input
              id="instant-sticker-entry"
              ref={inputRef}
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
              The VIN is on the driver's door jamb and the dashboard plate.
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
            <div className="clear-both grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {scenarios.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={running}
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

      <div ref={resultRef} tabIndex={-1} aria-live="polite" className="space-y-3 focus:outline-none">
        {state.step === "idle" && (
          <AdminCard>
            <EmptyState compact title="No vehicle yet" detail="Scan the door-jamb barcode or type a VIN. A vehicle already in inventory opens its saved sticker; any other valid VIN is looked up once." />
          </AdminCard>
        )}

        {state.step === "running" && (
          <AdminCard>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-3 text-[14px] font-semibold leading-[20px] text-adm-ink">
                <Loader2 className={`${ICON.status} animate-spin text-adm-primary`} aria-hidden="true" />
                {state.phase === "provider" ? "Looking up the VIN" : "Checking inventory"}
              </p>
              <AdminButton onClick={cancel}><X className={ICON.button} aria-hidden="true" /> Cancel</AdminButton>
            </div>
          </AdminCard>
        )}

        {state.step === "done" && (
          <>
            <OutcomeNote outcome={state.outcome} onRetry={() => last.current && void start(last.current.raw, last.current.source)} />
            {state.outcome.kind !== "cancelled" && <Timings trace={state.trace} buildMs={null} sampleData={sampleData} />}
          </>
        )}

        {state.step === "sticker" && (
          <StickerResult report={state.report} prepared={state.prepared} trace={state.trace} sampleData={sampleData} canPrint={canPrint} />
        )}
      </div>

    </div>
  );
}
