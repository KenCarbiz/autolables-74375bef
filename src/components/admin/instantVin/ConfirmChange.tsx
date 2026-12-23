import { useEffect, useId, useState, type ReactNode } from "react";
import { AdminButton, InlineNote } from "@/components/admin/v2/primitives";
import { ReviewDialog } from "@/components/admin/v2/ReviewDialog";
import { reasonProblem, INSTANT_VIN_LIMITS } from "@/lib/instantVinAdmin";
import { cn } from "@/lib/utils";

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
  /** An extra choice shown as a checkbox, passed to onConfirm. */
  option?: string;
  /** Returns an error to show, or null when the change was accepted. */
  onConfirm: (reason: string, option: boolean) => Promise<string | null>;
}

export const DANGER_FILLED = "bg-adm-danger text-white border border-adm-danger hover:bg-adm-danger/90 hover:text-white";

export function ConfirmChange({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [option, setOption] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const reasonId = useId();
  const ackId = useId();
  const optionId = useId();

  useEffect(() => {
    setReason(""); setAck(false); setOption(false); setError(null); setPending(false); setTouched(false);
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
    const err = await request.onConfirm(reason.trim(), option);
    setPending(false);
    if (err) setError(err);
    else onClose();
  };

  return (
    <ReviewDialog
      open
      title={request.title}
      subtitle={request.subtitle}
      onClose={onClose}
      className="max-w-[640px]"
      footer={
        <>
          <AdminButton onClick={onClose} disabled={pending}>Cancel</AdminButton>
          <AdminButton
            variant={request.tone === "danger" ? "danger" : "primary"}
            className={cn(request.tone === "danger" && DANGER_FILLED, "max-sm:flex-1")}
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
        <div className="space-y-1.5">
          <label htmlFor={reasonId} className="block text-[14px] font-semibold text-adm-ink">
            {request.reasonLabel ?? "Reason"}{mode === "optional" && <span className="font-normal text-adm-muted"> (optional)</span>}
          </label>
          <textarea
            id={reasonId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => setTouched(true)}
            rows={3}
            maxLength={INSTANT_VIN_LIMITS.noteMax + 50}
            aria-invalid={touched && !!problem}
            aria-describedby={`${reasonId}-hint`}
            className="w-full rounded-md border border-adm-border bg-adm-surface px-3 py-2 text-[14px] leading-[20px] text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary"
          />
          <p id={`${reasonId}-hint`} className={cn("text-[12px] leading-[18px]", touched && problem ? "text-adm-danger" : "text-adm-muted")}>
            {touched && problem ? problem : `Kept in the audit log. ${INSTANT_VIN_LIMITS.noteMin} to ${INSTANT_VIN_LIMITS.noteMax} characters.`}
          </p>
        </div>
      )}
      {request.option && (
        <label htmlFor={optionId} className="flex items-start gap-3 text-[14px] leading-[20px] text-adm-ink">
          <input id={optionId} type="checkbox" checked={option} onChange={(e) => setOption(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[rgb(var(--adm-primary))]" />
          <span>{request.option}</span>
        </label>
      )}
      {request.acknowledge && (
        <label htmlFor={ackId} className="flex items-start gap-3 rounded-md border border-[#F3B4AE] bg-adm-danger-bg px-3 py-2.5 text-[14px] leading-[20px] text-adm-ink">
          <input id={ackId} type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[rgb(var(--adm-danger))]" data-testid="ivadmin-ack" />
          <span>{request.acknowledge}</span>
        </label>
      )}
      {error && <InlineNote tone="danger" title="Not saved">{error}</InlineNote>}
    </ReviewDialog>
  );
}
