import { useEffect, useId, useState, type ReactNode } from "react";
import { AdminButton, InlineNote } from "@/components/admin/v2/primitives";
import { reasonProblem, INSTANT_VIN_LIMITS } from "@/lib/instantVinAdmin";
import { cn } from "@/lib/utils";
import { ConsoleDialog } from "./ConsoleDialog";

export interface ConfirmRequest {
  title: string;
  subtitle?: string;
  body: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  /** required: the server refuses without one; optional: recorded in the audit row when given. */
  reason?: "required" | "optional" | "none";
  reasonLabel?: string;
  /** A statement the admin must tick before the action is enabled. */
  acknowledge?: string;
  /** Returns an error to show, or null when the change was accepted. */
  onConfirm: (reason: string) => Promise<string | null>;
}

export const DANGER_FILLED = "bg-adm-danger text-white border border-adm-danger hover:bg-adm-danger/90 hover:text-white";
/** Touch targets: every action in the console is at least 44px tall on a coarse pointer or a phone. */
export const TOUCH = "max-sm:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px]";

export function ReasonField({ id, label, mode, value, onChange, touched, onBlur, problem }: {
  id: string; label: string; mode: "required" | "optional"; value: string; onChange: (v: string) => void; touched: boolean; onBlur: () => void; problem: string | null;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[14px] font-semibold text-adm-ink">
        {label}{mode === "optional" && <span className="font-normal text-adm-muted"> (optional)</span>}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        rows={3}
        maxLength={INSTANT_VIN_LIMITS.noteMax + 50}
        aria-invalid={touched && !!problem}
        aria-describedby={`${id}-hint`}
        className="w-full rounded-md border border-adm-border bg-adm-surface px-3 py-2 text-[14px] leading-[20px] text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary"
      />
      <p id={`${id}-hint`} className={cn("text-[12px] leading-[18px]", touched && problem ? "text-adm-danger" : "text-adm-muted")}>
        {touched && problem ? problem : `Kept in the audit log. ${INSTANT_VIN_LIMITS.noteMin} to ${INSTANT_VIN_LIMITS.noteMax} characters.`}
      </p>
    </div>
  );
}

export function ConfirmChange({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const reasonId = useId();
  const ackId = useId();

  useEffect(() => {
    setReason(""); setAck(false); setError(null); setPending(false); setTouched(false);
  }, [request]);

  if (!request) return null;
  const mode = request.reason ?? "none";
  const problem = mode === "required" ? reasonProblem(reason) : mode === "optional" && reason.trim() ? reasonProblem(reason) : null;
  const blocked = pending || !!problem || (!!request.acknowledge && !ack);

  const submit = async () => {
    setTouched(true);
    if (blocked) return;
    setPending(true);
    setError(null);
    const err = await request.onConfirm(reason.trim());
    setPending(false);
    if (err) setError(err);
    else onClose();
  };

  return (
    <ConsoleDialog
      title={request.title}
      subtitle={request.subtitle}
      onClose={onClose}
      testId="ivadmin-dialog"
      footer={
        <>
          <AdminButton onClick={onClose} disabled={pending} className={TOUCH}>Cancel</AdminButton>
          <AdminButton
            variant={request.tone === "danger" ? "danger" : "primary"}
            className={cn(request.tone === "danger" && DANGER_FILLED, TOUCH, "max-sm:flex-1")}
            onClick={submit}
            disabled={blocked}
            data-testid="ivadmin-confirm"
          >
            {pending ? "Saving..." : request.confirmLabel}
          </AdminButton>
        </>
      }
    >
      <div className="space-y-3 text-[14px] leading-[20px] text-adm-ink">{request.body}</div>
      {mode !== "none" && (
        <ReasonField
          id={reasonId}
          label={request.reasonLabel ?? "Reason"}
          mode={mode}
          value={reason}
          onChange={setReason}
          touched={touched}
          onBlur={() => setTouched(true)}
          problem={problem}
        />
      )}
      {request.acknowledge && (
        <label htmlFor={ackId} className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-[#F3B4AE] bg-adm-danger-bg px-3 py-2.5 text-[14px] leading-[20px] text-adm-ink">
          <input id={ackId} type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[rgb(var(--adm-danger))]" data-testid="ivadmin-ack" />
          <span>{request.acknowledge}</span>
        </label>
      )}
      {error && <InlineNote tone="danger" title="Not saved">{error}</InlineNote>}
    </ConsoleDialog>
  );
}
