import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { AdminCommandError } from "@/lib/marketpass/adminTransport";

export type Notice = { tone: "done"; text: string } | { tone: "error"; kind: string; text: string } | null;

export const noticeFromError = (e: unknown): Notice =>
  e instanceof AdminCommandError ? { tone: "error", kind: e.kind, text: e.message } : { tone: "error", kind: "unavailable", text: "The server did not answer." };

export const confirmed = (what: string, revision: string | null): Notice => ({ tone: "done", text: `${what} confirmed by the server${revision ? ` · revision ${revision}` : ""}.` });

const HEADLINE: Record<string, string> = {
  disagrees: "The digest is now blocked.",
  stale: "Someone changed this first. Nothing was saved.",
  "not-ready": "A record this needs is not there yet. Nothing was saved.",
  duplicate: "This is already recorded. Nothing new was saved.",
  forbidden: "The server refused this account or this choice. Nothing was saved.",
  invalid: "The server did not accept the values. Nothing was saved.",
  unavailable: "The result was not verified. Check the audit before retrying.",
  network: "No answer from the server. The result is unknown, so reload before retrying.",
};

/** Server outcome of the last command. Every refusal offers a reload; nothing here is shown as success until the server confirmed it. */
export function CommandNotice({ notice, onReload, onDismiss }: { notice: Notice; onReload: () => void; onDismiss: () => void }) {
  if (!notice) return null;
  return (
    <div role={notice.tone === "error" ? "alert" : "status"} className={cn("flex flex-wrap items-start gap-3 rounded-[8px] border px-4 py-3 text-[13px]",
      notice.tone === "done" ? "border-[#B9DFCB] bg-[#E8F5EF] text-[#11734E]" : "border-[#F2C4C9] bg-[#FFF0F1] text-[#B42332]")}>
      {notice.tone === "done" ? <CheckCircle2 size={20} aria-hidden className="shrink-0" /> : <AlertTriangle size={20} aria-hidden className="shrink-0" />}
      <div className="min-w-[180px] flex-1">
        {notice.tone === "error" && <p className="font-bold">{HEADLINE[notice.kind] ?? "The change did not go through."}</p>}
        <p className="break-words">{notice.text}</p>
      </div>
      {notice.tone === "error" && <button type="button" onClick={onReload} className="inline-flex h-11 items-center gap-2 rounded-[6px] border border-current px-3 font-bold"><RefreshCw size={20} aria-hidden />Reload current state</button>}
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="inline-flex h-11 w-11 items-center justify-center rounded-[6px]"><X size={20} aria-hidden /></button>
    </div>
  );
}

/** A real switch: it shows the server value, or the pending value while the server decides. Locked switches explain why. */
export function Toggle({ label, helper, checked, pending, lock, onChange, readOnlyNote }: { label: string; helper?: ReactNode; checked: boolean; pending?: boolean; lock?: string | null; onChange: (next: boolean) => void; readOnlyNote?: string }) {
  const id = useId();
  const disabled = !!lock || pending;
  return (
    <div className="flex min-h-[60px] items-start justify-between gap-4 border-b border-[#D7E1ED] py-3 last:border-b-0">
      <div className="min-w-0">
        <p id={id} className="text-[14px] font-bold text-[#132A42]">{label}</p>
        {helper && <p className="mt-1 text-[12px] leading-[16px] text-[#52677C]">{helper}</p>}
        {lock && <p className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-[#885608]"><Lock size={20} aria-hidden className="shrink-0" />{lock}</p>}
        {pending && <p className="mt-1 text-[12px] font-semibold text-[#075BE8]" role="status">Waiting for the server…</p>}
        {readOnlyNote && <p className="mt-1 text-[12px] text-[#52677C]">{readOnlyNote}</p>}
      </div>
      <button type="button" role="switch" aria-checked={checked} aria-labelledby={id} disabled={disabled} onClick={() => onChange(!checked)}
        className={cn("relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075BE8]",
          checked ? "bg-[#075BE8]" : "bg-[#B8C5D3]", disabled && "cursor-not-allowed opacity-60")}>
        <span className={cn("inline-block h-5 w-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", checked ? "translate-x-6" : "translate-x-1")} />
      </button>
    </div>
  );
}

export interface ReasonRequest { onClosed?: () => void; title: string; body: ReactNode; confirmLabel: string; danger?: boolean; typeToConfirm?: string; extra?: ReactNode; minReason?: number; run: (reason: string) => Promise<void> }

/** Every command needs a reason (1 to 256 characters, stored in the append-only audit). Dangerous ones need a typed word too. */
export function ReasonDialog({ request, onClose }: { request: ReasonRequest | null; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  useEffect(() => { setReason(""); setTyped(""); setBusy(false); if (request) setTimeout(() => ref.current?.focus(), 0); }, [request]);
  if (!request) return null;
  const min = request.minReason ?? 1;
  const ok = reason.trim().length >= min && reason.trim().length <= 256 && (!request.typeToConfirm || typed === request.typeToConfirm);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#132A42]/40 p-0 sm:items-center sm:p-6" onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} data-mp-admin className="w-full max-w-[520px] rounded-t-[12px] bg-white p-5 shadow-xl sm:rounded-[12px]">
        <h2 id={titleId} className="text-[18px] font-bold text-[#132A42]">{request.title}</h2>
        <div className="mt-2 text-[13px] leading-[18px] text-[#52677C]">{request.body}</div>
        {request.extra}
        {request.typeToConfirm && (
          <label className="mt-4 block text-[13px] font-bold text-[#132A42]">Type {request.typeToConfirm} to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px]" />
          </label>
        )}
        <label className="mt-4 block text-[13px] font-bold text-[#132A42]">{min > 1 ? `Reason, at least ${min} characters (recorded in the audit)` : "Reason (recorded in the audit)"}
          <textarea ref={ref} value={reason} maxLength={256} onChange={(e) => setReason(e.target.value)} rows={3} className="mt-1 block w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 py-2 text-[14px]" />
        </label>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" disabled={busy} onClick={onClose} className="h-11 rounded-[6px] border border-[#D7E1ED] bg-white px-4 text-[13px] font-bold text-[#132A42]">Cancel</button>
          <button type="button" disabled={!ok || busy} onClick={async () => { setBusy(true); try { await request.run(reason.trim()); } finally { onClose(); } }}
            className={cn("h-11 rounded-[6px] px-4 text-[13px] font-bold text-white disabled:opacity-50", request.danger ? "bg-[#B42332]" : "bg-[#075BE8]")}>
            {busy ? "Waiting for the server…" : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode }) {
  const titleId = useId();
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#132A42]/30" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <aside role="dialog" aria-modal="true" aria-labelledby={titleId} data-mp-admin className="flex h-full w-full max-w-[600px] flex-col overflow-hidden bg-white shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#D7E1ED] px-5 py-4">
          <div className="min-w-0"><h2 id={titleId} className="break-words text-[18px] font-bold text-[#132A42]">{title}</h2>{subtitle && <div className="mt-1 text-[12px] text-[#52677C]">{subtitle}</div>}</div>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] border border-[#D7E1ED]"><X size={20} aria-hidden /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </aside>
    </div>
  );
}

/** Null is Unknown: never a zero. */
export const known = (v: number | string | null | undefined) => (v === null || v === undefined ? "Unknown" : String(v));

export const Btn = ({ children, onClick, disabled, tone = "default", title }: { children: ReactNode; onClick: () => void; disabled?: boolean; tone?: "default" | "primary" | "danger"; title?: string }) => (
  <button type="button" onClick={onClick} disabled={disabled} title={title}
    className={cn("inline-flex h-11 items-center justify-center gap-2 rounded-[6px] px-4 text-[13px] font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075BE8] disabled:cursor-not-allowed disabled:opacity-50",
      tone === "primary" ? "bg-[#075BE8] text-white" : tone === "danger" ? "border border-[#B42332] bg-white text-[#B42332]" : "border border-[#D7E1ED] bg-white text-[#132A42]")}>
    {children}
  </button>
);
