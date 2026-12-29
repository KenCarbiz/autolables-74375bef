import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Loader2, Printer, Share2 } from "lucide-react";
import { toast } from "sonner";
import { AdminButton, ICON } from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";
import { canSharePdfFiles, downloadPdf, isReadablePdf, printPdf, sharePdf, type OutputMeta } from "@/lib/instantSticker/output";
import { printSvg } from "./stickerFiles";
import { TOUCH_TARGET } from "./touch";

// Download, Print and Share for one reconstructed build report. Every action
// waits on the caller's loadPdf (the decode session the preview came from,
// which buys nothing); the tapped button says so and the others stay usable.
// The file goes out through src/lib/instantSticker/output.ts with the
// caller's authorization, and a failure leaves every button usable with a
// note saying what happened.

export type StickerAction = "download" | "print" | "share";

/** The PDF, or why there is none. offer "relookup": a PDF now needs a new, paid lookup. */
export type PdfLoad = { ok: true; blob: Blob } | { ok: false; note: string; offer?: "relookup" };

/** How a file leaves the browser; src/lib/instantSticker/output.ts unless a test stands in. */
export interface StickerOutput {
  download: typeof downloadPdf;
  print: typeof printPdf;
  share: typeof sharePdf;
  printDrawing: typeof printSvg;
  canShareFiles: () => boolean;
}

export const browserOutput: StickerOutput = {
  download: downloadPdf, print: printPdf, share: sharePdf, printDrawing: printSvg, canShareFiles: () => canSharePdfFiles(),
};

export interface StickerActionsProps {
  /** A signed-in person, in a dealership, whose role may print and share. Without it nothing is offered. */
  authorized: boolean;
  meta: OutputMeta;
  /** False while the drawing is not on screen yet: the buttons hold their place, disabled. */
  ready?: boolean;
  /** The PDF for this drawing. It may reject; the buttons recover either way. */
  loadPdf: () => Promise<PdfLoad>;
  /** Starts the PDF early, on the first sign the person is about to use an action. It never disables a button. */
  onWarm?: () => void;
  /** The drawing on screen, printed when no PDF can be had. */
  fallbackSvg?: { svg: string; width: number; height: number } | null;
  /** Offered with a note whose PDF needs a new lookup; the caller asks before buying. */
  onRelookup?: () => void;
  output?: Partial<StickerOutput>;
}

/** info: what was done instead, not a failure. */
type Note = { text: string; offer?: "relookup"; tone?: "info" };

const UNREADABLE = "The PDF that came back could not be read, so nothing was saved, printed or shared. Try again.";
const NOT_PREPARED = "The PDF could not be prepared.";
const PRINT_DOWNLOADED = "This browser has no PDF viewer of its own, so the PDF was downloaded instead of opened for printing. Open the downloaded file to print it.";

export function useStickerActions({
  authorized, meta, ready = true, loadPdf, onWarm, fallbackSvg, onRelookup, output,
}: StickerActionsProps): { actions: ReactNode; notes: ReactNode; pending: StickerAction | null } {
  const out = useMemo<StickerOutput>(() => ({ ...browserOutput, ...output }), [output]);
  const shareable = useMemo(() => out.canShareFiles(), [out]);
  const [pending, setPending] = useState<StickerAction | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [again, setAgain] = useState<"print" | "share" | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const opts = { authorized, meta };

  // One PDF request per tap; a tap while one is on its way starts nothing. Only the wait for the
  // PDF holds the buttons: a print or share sheet the browser is slow to open holds none of them.
  const run = async (action: StickerAction, use: (blob: Blob | null) => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setAgain(null);
    setNote(null);
    let blob: Blob | null = null;
    try {
      let got: PdfLoad;
      try {
        got = await loadPdf();
      } catch {
        got = { ok: false, note: NOT_PREPARED };
      }
      if (got.ok && (await isReadablePdf(got.blob))) blob = got.blob;
      else if (mounted.current) setNote(got.ok ? { text: UNREADABLE } : { text: got.note, offer: got.offer });
    } finally {
      busy.current = false;
      if (mounted.current) setPending(null);
    }
    if (mounted.current) await use(blob);
  };

  const download = () => run("download", async (blob) => {
    if (!blob) return;
    const r = await out.download(blob, opts);
    if (!r.ok) setNote({ text: UNREADABLE });
  });

  const print = () => run("print", async (blob) => {
    if (blob) {
      const r = await out.print(blob, opts);
      if (!r.ok) {
        if (r.reason === "blocked") setAgain("print");
        else setNote({ text: UNREADABLE });
      } else if (r.via === "download") setNote({ text: PRINT_DOWNLOADED, tone: "info" });
      return;
    }
    // No PDF without a new lookup: the drawing on screen prints instead (the PDF is drawn from the same layout).
    if (fallbackSvg && out.printDrawing(fallbackSvg.svg, fallbackSvg.width, fallbackSvg.height, opts)) {
      setNote((n) => ({ ...n, text: `${n?.text ?? NOT_PREPARED} The drawing on screen was printed instead.` }));
    }
  });

  const share = () => run("share", async (blob) => {
    if (!blob) return;
    try {
      const r = await out.share(blob, opts);
      if (r.ok && r.via === "download") toast.message("This browser cannot share files, so the PDF was downloaded.");
      if (!r.ok && r.reason === "needs_gesture") setAgain("share");
      if (!r.ok && (r.reason === "unreadable" || r.reason === "unauthorized")) setNote({ text: UNREADABLE });
    } catch {
      toast.error("The sticker could not be shared.");
    }
  });

  if (!authorized) return { actions: null, notes: null, pending: null };

  const warm = onWarm ? { onPointerEnter: onWarm, onPointerDown: onWarm, onFocus: onWarm } : {};
  const spin = <Loader2 className={`${ICON.button} flex-shrink-0 animate-spin`} aria-hidden="true" />;
  const actions = (
    <>
      <AdminButton variant="primary" onClick={() => void download()} disabled={!ready} aria-busy={pending === "download"} className={cn("flex-1 sm:flex-none", TOUCH_TARGET)} {...warm}>
        {pending === "download" ? spin : <Download className={`${ICON.button} flex-shrink-0`} aria-hidden="true" />}
        {pending === "download" ? "Preparing PDF" : "Download PDF"}
      </AdminButton>
      <AdminButton onClick={() => void print()} disabled={!ready} aria-busy={pending === "print"} title="Print the PDF" className={cn("min-w-[44px]", TOUCH_TARGET)} {...warm}>
        {pending === "print" ? spin : <Printer className={`${ICON.button} flex-shrink-0`} aria-hidden="true" />} <span className="max-sm:sr-only">{again === "print" ? "Print now" : "Print"}</span>
      </AdminButton>
      <AdminButton
        onClick={() => void share()}
        disabled={!ready}
        aria-busy={pending === "share"}
        title={shareable ? "Share the PDF" : "This browser cannot share files; the PDF is downloaded instead"}
        className={cn("min-w-[44px]", TOUCH_TARGET)}
        {...warm}
      >
        {pending === "share" ? spin : <Share2 className={`${ICON.button} flex-shrink-0`} aria-hidden="true" />} <span className="max-sm:sr-only">{again === "share" ? "Share now" : "Share"}</span>
      </AdminButton>
    </>
  );

  const notes = (
    <>
      {note && (
        <p
          role={note.tone === "info" ? "status" : "alert"}
          className={cn("mt-2 text-[13px] leading-[18px]", note.tone === "info" ? "text-adm-ink" : "text-adm-danger")}
          data-sticker-output="note"
        >
          {note.text}
          {note.offer === "relookup" && onRelookup && (
            <AdminButton variant="outline" size="sm" className={cn("ml-2 align-middle", TOUCH_TARGET)} onClick={onRelookup}>Look it up again</AdminButton>
          )}
        </p>
      )}
      {again && (
        <p role="status" className="mt-2 text-[13px] leading-[18px] text-adm-muted" data-sticker-output="again">
          The PDF is ready. Tap {again === "print" ? "Print now to open it for printing" : "Share now to open the share sheet"}.
        </p>
      )}
    </>
  );

  return { actions, notes, pending };
}
