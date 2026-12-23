import { useEffect, useState } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AdminButton, InlineNote } from "@/components/admin/v2/primitives";
import type { Notice } from "@/lib/instantSticker/notices";
import { TOUCH_TARGET } from "../touch";

/**
 * For a note with an action: on a phone the action sits under the text, so the
 * text keeps the note's width instead of a narrow column beside the button.
 */
export const NOTE_STACK = "max-sm:flex-wrap max-sm:[&>div:last-child]:basis-full max-sm:[&>div:last-child]:pl-10";

/** One answer that is not a sticker, with what the person may do next. */
export function FlowNotice({ notice, canRepurchase, onRetry, onRepurchase, onRelookup }: {
  notice: Notice;
  canRepurchase: boolean;
  onRetry: () => void;
  onRepurchase: () => void;
  onRelookup: () => void;
}) {
  const [asking, setAsking] = useState<"repurchase" | "relookup" | null>(null);
  const action = notice.offer === "retry"
    ? <AdminButton onClick={onRetry} className={TOUCH_TARGET}>Try again</AdminButton>
    : notice.offer === "repurchase" && canRepurchase
      ? <AdminButton variant="outline" onClick={() => setAsking("repurchase")} className={TOUCH_TARGET}>Look it up again</AdminButton>
      : notice.offer === "relookup"
        ? <AdminButton variant="outline" onClick={() => setAsking("relookup")} className={TOUCH_TARGET}>Look it up again</AdminButton>
        : undefined;
  return (
    <>
      <InlineNote tone={notice.tone} title={notice.title} action={action} className={action ? NOTE_STACK : undefined}>
        {notice.body}
        {notice.offer === "repurchase" && !canRepurchase && " Your role cannot buy a second lookup; a manager can."}
        {/* state / reason / detail is one unbroken run of characters: it may break anywhere rather than push the note wider. */}
        {notice.reference && <span className="block pt-1 font-mono text-[12px] opacity-80 [overflow-wrap:anywhere]" data-notice-reference>{notice.reference}</span>}
      </InlineNote>
      <PaidLookupConfirm
        open={asking !== null}
        why={`${notice.title}.`}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const what = asking;
          setAsking(null);
          if (what === "repurchase") onRepurchase();
          else onRelookup();
        }}
      />
    </>
  );
}

/** The explicit confirmation a paid lookup needs once this VIN has been decoded. */
export function PaidLookupConfirm({ open, why, onCancel, onConfirm }: { open: boolean; why: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Use a paid lookup for this VIN?</AlertDialogTitle>
          <AlertDialogDescription>
            {why} Looking it up again buys the decode again and counts against this dealership's allowance. It cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel} className={TOUCH_TARGET}>Keep it as it is</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className={TOUCH_TARGET}>Use a paid lookup</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Seconds left until `until` (epoch ms), ticking once a second. */
export function useCountdown(until: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until === null ? null : Math.max(0, Math.ceil((until - now) / 1000));
}
