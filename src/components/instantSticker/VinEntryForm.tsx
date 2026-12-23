import { useState, type FormEvent } from "react";
import { FileText, ScanLine } from "lucide-react";
import { AdminButton, ICON } from "@/components/admin/v2/primitives";
import VinProposals from "@/components/scan/VinProposals";
import { cn } from "@/lib/utils";
import { isChoiceReason, normalizeScannedVin, type VinScanChoiceReason, type VinScanProposal } from "@/lib/vinScan";
import { TOUCH_TARGET } from "./touch";

// The typed entry for a VIN or a stock number. A complete VIN whose check
// digit passes starts the scan on its own. Anything the entry could mean more
// than one way (I, O or Q typed for 1 or 0, or more characters than a VIN
// that hold several) is put back to the person as buttons, and only the VIN
// they press is used. A VIN no check digit can verify (one from outside North
// America) waits for a deliberate press, because a mistyped character in it
// would still buy a lookup. When a stray character is left out, the field
// shows the VIN that was used.

export interface VinEntryFormProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Starts the scan for exactly these characters. */
  onStart: (raw: string) => void;
  onScan: () => void;
  /** Build sticker and Scan wait while a scan is running. */
  running?: boolean;
  /** Nothing can be entered yet (the store is not chosen); `hint` says why. */
  disabled?: boolean;
  hint?: string | null;
  /** Whether the text is a stock number (orchestrate parseEntry); those go through unchanged. */
  isStock: (text: string) => boolean;
}

type Pending = { reason: VinScanChoiceReason; proposals: VinScanProposal[] } | null;

export default function VinEntryForm({ value, onValueChange, onStart, onScan, running = false, disabled = false, hint, isStock }: VinEntryFormProps) {
  const [pending, setPending] = useState<Pending>(null);
  const [used, setUsed] = useState<string | null>(null);

  // Resolves what to send, or holds it for the person; true when something was started.
  // `deliberate` is a press of Build sticker, as opposed to the 17th keystroke.
  const go = (text: string, deliberate: boolean): boolean => {
    if (isStock(text)) { onStart(text); return true; }
    const read = normalizeScannedVin(text, "typed");
    if (!read.ok && isChoiceReason(read.reason) && read.proposals.length) {
      setPending({ reason: read.reason, proposals: read.proposals });
      return false;
    }
    if (read.ok && !deliberate && read.checkDigit === "not_applicable") {
      setPending({ reason: "unverified", proposals: [{ vin: read.vin, checkDigit: read.checkDigit, corrections: [], dropped: read.dropped }] });
      return false;
    }
    if (read.ok && read.trimmed) {
      const left = [read.dropped.before && `${read.dropped.before} at the start`, read.dropped.after && `${read.dropped.after} at the end`].filter(Boolean).join(" and ");
      setUsed(`Looked up ${read.vin}, the one part of the entry whose check digit passes. Left out ${left}.`);
      onValueChange(read.vin);
      onStart(read.vin);
      return true;
    }
    onStart(text);
    return true;
  };

  const onChange = (raw: string) => {
    if (disabled) return;
    const text = raw.toUpperCase();
    onValueChange(text);
    setPending(null);
    setUsed(null);
    // A complete VIN needs no further tap. A stock number waits for Enter,
    // because a longer one may still be on its way.
    if (text.replace(/[^A-Z0-9]/g, "").length === 17 && !isStock(text)) go(text, false);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    setPending(null);
    setUsed(null);
    go(value, true);
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor="instant-sticker-entry" className="block text-[13px] font-semibold leading-[18px] text-adm-ink">VIN or stock number</label>
          <input
            id="instant-sticker-entry"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={40}
            disabled={disabled}
            aria-describedby="instant-sticker-entry-help"
            className="mt-1 h-11 w-full rounded-md border border-adm-border bg-adm-surface px-3 font-mono text-[16px] tracking-[0.04em] text-adm-ink placeholder:text-adm-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary disabled:cursor-not-allowed disabled:bg-adm-workspace"
            placeholder="17-character VIN"
          />
          <p id="instant-sticker-entry-help" className="mt-1 text-[12px] leading-[18px] text-adm-muted">
            {hint || "The VIN is on the driver's door jamb and the dashboard plate. A VIN looked up in this browser tab opens again without a new lookup."}
          </p>
        </div>
        <div className="flex gap-2 sm:pb-[22px]">
          <AdminButton type="submit" variant="primary" disabled={disabled || running || !value.trim()} className={cn("min-h-[44px] flex-1 sm:flex-none", TOUCH_TARGET)}>
            <FileText className={`${ICON.button} flex-shrink-0`} aria-hidden="true" /> Build sticker
          </AdminButton>
          <AdminButton onClick={onScan} disabled={disabled || running} className={cn("min-h-[44px] flex-1 sm:flex-none", TOUCH_TARGET)}>
            <ScanLine className={`${ICON.button} flex-shrink-0`} aria-hidden="true" /> Scan
          </AdminButton>
        </div>
      </div>
      {used && <p role="status" className="text-[13px] leading-[18px] text-adm-ink" data-entry-used="">{used}</p>}
      {pending && (
        <VinProposals
          reason={pending.reason}
          proposals={pending.proposals}
          onUse={(vin) => { setPending(null); onValueChange(vin); onStart(vin); }}
          onDismiss={() => { setPending(null); document.getElementById("instant-sticker-entry")?.focus(); }}
          dismissLabel="Edit the entry"
        />
      )}
    </form>
  );
}
