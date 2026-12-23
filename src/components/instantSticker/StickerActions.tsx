import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Loader2, Printer, Share2 } from "lucide-react";
import { toast } from "sonner";
import { AdminButton, ICON } from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";
import { canSharePdfFiles, downloadPdf, isReadablePdf, printPdf, sharePdf, type OutputMeta } from "@/lib/instantSticker/output";
import { printSvg } from "./stickerFiles";
import { TOUCH_TARGET } from "./touch";

// Download, Print and Share for one reconstructed build report. The PDF is
// asked for once, through the caller's loadPdf (the session the preview came
// from), and kept for the rest of this result; a failure leaves every button
// usable again with a note saying what happened.

export type PdfLoad = { ok: true; blob: Blob } | { ok: false; note: string };

export interface StickerActionsProps {
  /** A signed-in person, in a dealership, whose role may print and share. Without it nothing is offered. */
  authorized: boolean;
  meta: OutputMeta;
  /** Fetches the PDF for this result. It may reject; the buttons recover either way. */
  loadPdf: (signal: AbortSignal) => Promise<PdfLoad>;
  /** The drawing on screen, printed when no PDF can be prepared. */
  fallbackSvg?: { svg: string; width: number; height: number } | null;
}

type PdfState = { status: "idle" | "working" | "failed"; blob: Blob | null; note: string | null };
type Again = "print" | "share" | null;

const UNREADABLE = "The PDF that came back could not be read, so nothing was saved, printed or shared. Try again.";
const NOT_PREPARED = "The PDF could not be prepared.";

export function useStickerActions({ authorized, meta, loadPdf, fallbackSvg }: StickerActionsProps): { actions: ReactNode; notes: ReactNode; working: boolean } {
  const [pdf, setPdf] = useState<PdfState>({ status: "idle", blob: null, note: null });
  const [again, setAgain] = useState<Again>(null);
  const shareable = useMemo(() => canSharePdfFiles(), []);
  const controller = useRef<AbortController | null>(null);
  const held = useRef<Blob | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const ensurePdf = useCallback(async (): Promise<Blob | null> => {
    if (held.current) return held.current;
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    setPdf({ status: "working", blob: null, note: null });
    let got: PdfLoad;
    try {
      got = await loadPdf(mine.signal);
    } catch {
      got = { ok: false, note: NOT_PREPARED };
    }
    if (mine.signal.aborted) return null;
    if (got.ok && (await isReadablePdf(got.blob))) {
      held.current = got.blob;
      setPdf({ status: "idle", blob: got.blob, note: null });
      return got.blob;
    }
    setPdf({ status: "failed", blob: null, note: got.ok ? UNREADABLE : got.note });
    return null;
  }, [loadPdf]);

  const opts = useMemo(() => ({ authorized, meta }), [authorized, meta]);

  const download = async () => {
    const blob = await ensurePdf();
    if (blob) await downloadPdf(blob, opts);
  };

  const print = async () => {
    setAgain(null);
    const blob = await ensurePdf();
    if (blob) {
      const out = await printPdf(blob, opts);
      if (!out.ok && out.reason === "blocked") setAgain("print");
      return;
    }
    if (fallbackSvg && printSvg(fallbackSvg.svg, fallbackSvg.width, fallbackSvg.height, opts)) {
      setPdf((p) => ({ ...p, note: `${p.note ?? NOT_PREPARED} The drawing on screen was printed instead.` }));
    }
  };

  const share = async () => {
    setAgain(null);
    const blob = await ensurePdf();
    if (!blob) return;
    const out = await sharePdf(blob, opts);
    if (out.ok && out.via === "download") toast.message("This browser cannot share files, so the PDF was downloaded.");
    if (!out.ok && out.reason === "needs_gesture") setAgain("share");
  };

  const working = pdf.status === "working";
  if (!authorized) return { actions: null, notes: null, working: false };

  const actions = (
    <>
      <AdminButton variant="primary" onClick={() => void download()} disabled={working} aria-busy={working} className={cn("flex-1 sm:flex-none", TOUCH_TARGET)}>
        {working ? <Loader2 className={`${ICON.button} animate-spin`} aria-hidden="true" /> : <Download className={ICON.button} aria-hidden="true" />}
        {working ? "Preparing PDF" : "Download PDF"}
      </AdminButton>
      <AdminButton onClick={() => void print()} disabled={working} title="Print the PDF" className={cn("min-w-[44px]", TOUCH_TARGET)}>
        <Printer className={ICON.button} aria-hidden="true" /> <span className="max-sm:sr-only">{again === "print" ? "Print now" : "Print"}</span>
      </AdminButton>
      <AdminButton
        onClick={() => void share()}
        disabled={working}
        title={shareable ? "Share the PDF" : "This browser cannot share files; the PDF is downloaded instead"}
        className={cn("min-w-[44px]", TOUCH_TARGET)}
      >
        <Share2 className={ICON.button} aria-hidden="true" /> <span className="max-sm:sr-only">{again === "share" ? "Share now" : "Share"}</span>
      </AdminButton>
    </>
  );

  const notes = (
    <>
      {pdf.note && <p role="alert" className="mt-2 text-[13px] leading-[18px] text-adm-danger" data-sticker-output="note">{pdf.note}</p>}
      {again && (
        <p role="status" className="mt-2 text-[13px] leading-[18px] text-adm-muted" data-sticker-output="again">
          The PDF is ready. Tap {again === "print" ? "Print now to open it for printing" : "Share now to open the share sheet"}.
        </p>
      )}
    </>
  );

  return { actions, notes, working };
}
