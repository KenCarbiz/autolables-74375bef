import type { ReactNode } from "react";
import { Download, Expand, Loader2, Maximize, Minus, Plus, Printer, Scan, Share2 } from "lucide-react";
import { AdminButton, ICON, SkeletonBlock } from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";
import StickerViewer from "../StickerViewer";

// The sticker's place on the screen, held from the moment a VIN is accepted.
// Until the server's drawing arrives, a stand-in with StickerViewer's own
// toolbar, viewport and hint, at the page size the VIN's manufacturer prints
// on, so nothing moves when the drawing lands. StickerFrame.test.tsx keeps the
// stand-in's classes in step with StickerViewer's.

export const VIEWER_HINT = "Pinch or use plus and minus to zoom, 0 to fit, 1 for actual size, F for full screen.";
const TOOL = "min-h-[40px] min-w-[40px] px-2 max-sm:min-w-[44px] text-adm-ink";
const BORDERED = "border border-adm-border bg-adm-surface";

/**
 * StickerViewer fades its image in over 150 ms after it loads, which holds
 * the first paint back (PERF-6). Its skeleton already covers the image until
 * it loads, so the fade is switched off from here.
 */
export const NO_FADE = "[&_img]:!opacity-100 [&_img]:!transition-none";
/**
 * When enrichment redraws a sticker already on screen, the browser keeps the
 * old drawing until the new one has decoded; the viewer's loading skeleton
 * would cover both for that moment, so it is not shown for a redraw.
 */
export const KEEP_PREVIOUS = "[&_.animate-pulse]:hidden";

function StandInTool({ children, bordered }: { children: ReactNode; bordered?: boolean }) {
  return (
    <AdminButton variant="ghost" disabled tabIndex={-1} aria-hidden="true" className={cn(TOOL, bordered && BORDERED)}>
      {children}
    </AdminButton>
  );
}

export function StickerStandIn({ page, actions, label }: { page: { width: number; height: number }; actions?: ReactNode; label: string }) {
  return (
    <section aria-label="Sticker viewer" aria-busy="true" data-sticker-frame="stand-in" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className={cn("flex items-center rounded-md border", "border-adm-border bg-adm-surface")}>
          <StandInTool><Minus className={ICON.button} aria-hidden="true" /></StandInTool>
          <span aria-hidden="true" className="min-w-[56px] px-1 text-center text-[13px] font-semibold tabular-nums text-adm-muted">100%</span>
          <StandInTool><Plus className={ICON.button} aria-hidden="true" /></StandInTool>
        </div>
        <StandInTool bordered><Scan className={ICON.button} aria-hidden="true" /></StandInTool>
        <StandInTool bordered><Expand className={ICON.button} aria-hidden="true" /></StandInTool>
        <StandInTool bordered><Maximize className={ICON.button} aria-hidden="true" /></StandInTool>
        {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">{actions}</div>}
      </div>
      <div className="relative overflow-hidden rounded-[6px] border border-adm-border bg-adm-preview">
        <div className="flex p-4">
          <div
            className="relative m-auto w-full flex-shrink-0 bg-white shadow-sm"
            style={{ aspectRatio: `${page.width} / ${page.height}` }}
            data-product-surface="document"
            role="img"
            aria-label={label}
          >
            <SkeletonBlock className="absolute inset-0 rounded-none" />
          </div>
        </div>
      </div>
      <p className="text-[12px] leading-[18px] text-adm-muted">{VIEWER_HINT}</p>
    </section>
  );
}

export function StickerFrame({ svg, page, title, vin, actions, onShown, standInLabel, redraw = false }: {
  svg: string | null;
  /** The drawing replaces one already on screen (enrichment), so the previous one stays until it loads. */
  redraw?: boolean;
  page: { width: number; height: number };
  title: string;
  vin: string;
  actions?: ReactNode;
  onShown?: () => void;
  standInLabel: string;
}) {
  if (!svg) return <StickerStandIn page={page} actions={actions} label={standInLabel} />;
  return <StickerViewer svg={svg} title={title} vin={vin} onShown={onShown} actions={actions} className={redraw ? `${NO_FADE} ${KEEP_PREVIOUS}` : NO_FADE} />;
}

export type StickerAction = "download" | "print" | "share";

export function StickerActions({ ready, pending, shareLabel, shareTitle, onDownload, onPrint, onShare, onWarm }: {
  /** False while the drawing is not there yet: the buttons hold their place, disabled. */
  ready: boolean;
  /** The action the person tapped that is waiting for the PDF; the others stay usable. */
  pending: StickerAction | null;
  shareLabel: string;
  shareTitle: string;
  onDownload: () => void;
  onPrint: () => void;
  onShare: () => void;
  /** Starts the PDF early, on the first sign the person is about to use an action. It never disables a button. */
  onWarm: () => void;
}) {
  const warm = { onPointerEnter: onWarm, onPointerDown: onWarm, onFocus: onWarm };
  const spin = <Loader2 className={`${ICON.button} animate-spin`} aria-hidden="true" />;
  return (
    <>
      <AdminButton variant="primary" onClick={onDownload} disabled={!ready} aria-busy={pending === "download"} className="flex-1 sm:flex-none" {...warm}>
        {pending === "download" ? spin : <Download className={ICON.button} aria-hidden="true" />}
        {pending === "download" ? "Preparing PDF" : "Download PDF"}
      </AdminButton>
      <AdminButton onClick={onPrint} disabled={!ready} aria-busy={pending === "print"} title="Print" className="min-w-[44px]" {...warm}>
        {pending === "print" ? spin : <Printer className={ICON.button} aria-hidden="true" />} <span className="max-sm:sr-only">Print</span>
      </AdminButton>
      <AdminButton onClick={onShare} disabled={!ready} aria-busy={pending === "share"} title={shareTitle} className="min-w-[44px]" {...warm}>
        {pending === "share" ? spin : <Share2 className={ICON.button} aria-hidden="true" />} <span className="max-sm:sr-only">{shareLabel}</span>
      </AdminButton>
    </>
  );
}
