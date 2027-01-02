import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Copy, Info, Lock, XCircle, type LucideIcon } from "lucide-react";
import { Chip } from "@/components/platformConsole/ui";
import type { Tone } from "@/lib/platformConsole/types";
import { shortId } from "@/lib/marketpass/adminSystem";
import { Btn } from "../controls";
import type { Resource } from "./useAdminResource";

export const FIELD = "mt-1 block min-h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal text-[#132A42] disabled:bg-[#F4F6F9] disabled:text-[#52677C]";
export const LABEL = "block min-w-0 text-[13px] font-bold text-[#132A42]";
export const MUTED = "text-[12px] leading-[16px] text-[#52677C]";

/** A state as icon and words, never colour alone. */
export function State({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon: LucideIcon = tone === "good" ? CheckCircle2 : tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : tone === "info" ? Info : CircleDashed;
  return <Chip tone={tone} className="gap-1.5"><Icon size={16} aria-hidden />{children}</Chip>;
}

export function Limit({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-2 text-[12px] leading-[16px] text-[#52677C]"><Info size={20} aria-hidden className="shrink-0" /><span>{children}</span></p>;
}

export function Closed({ children }: { children: ReactNode }) {
  return <p className="mt-1 flex items-start gap-1.5 text-[12px] font-semibold leading-[16px] text-[#885608]"><Lock size={16} aria-hidden className="shrink-0" /><span>{children}</span></p>;
}

/** A long identifier or digest, shortened on screen, with the full value one press away. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setState("copied"); } catch { setState("failed"); }
  };
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-1 align-middle">
      <span className="font-mono text-[12px]" title={value}>{shortId(value)}</span>
      <button type="button" onClick={() => void copy()} aria-label={`Copy ${label} ${value}`} className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] text-[#075BE8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075BE8]">
        {state === "copied" ? <CheckCircle2 size={20} aria-hidden /> : <Copy size={20} aria-hidden />}
      </button>
      <span role="status" className={state === "idle" ? "sr-only" : "text-[12px] text-[#52677C]"}>{state === "copied" ? "Copied" : state === "failed" ? <>Copy blocked. <span className="break-all font-mono">{value}</span></> : ""}</span>
    </span>
  );
}

const WAITING = {
  loading: ["Reading the server records", "Nothing is shown until they arrive."],
  denied: ["Access refused", "The server checked this account and refused it."],
  unavailable: ["Server unavailable", "The server did not answer, so no records are shown."],
  invalid: ["Server answer rejected", "The answer did not pass validation, so nothing is shown."],
} as const;

export function ResourceGate<T>({ resource, what, children }: { resource: Resource<T>; what: string; children: (data: T) => ReactNode }) {
  if (resource.status === "ready" && resource.data !== null) return <>{children(resource.data)}</>;
  const status = resource.status === "ready" ? "invalid" : resource.status;
  return (
    <div role="status" aria-label={`${what}: ${WAITING[status][0]}`} className="rounded-[6px] border border-[#D7E1ED] bg-white px-4 py-3 text-[13px] text-[#132A42]">
      <strong>{what}: {WAITING[status][0]}</strong>
      <p className="mt-1 text-[#52677C]">{WAITING[status][1]}{resource.message ? ` ${resource.message}` : ""}</p>
      {status !== "loading" && <div className="mt-2"><Btn onClick={() => void resource.reload()}>Try again</Btn></div>}
    </div>
  );
}

export interface ConfirmRequest { title: string; body: ReactNode; confirmLabel: string; danger?: boolean; run: () => Promise<unknown> }

/** For the commands that record no reason: one explicit confirmation before sending. */
export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => { setBusy(false); if (request) setTimeout(() => cancel.current?.focus(), 0); }, [request]);
  if (!request) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#132A42]/40 sm:items-center sm:p-6" onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} data-mp-admin className="w-full max-w-[520px] rounded-t-[12px] bg-white p-5 shadow-xl sm:rounded-[12px]">
        <h2 id={titleId} className="text-[18px] font-bold text-[#132A42]">{request.title}</h2>
        <div className="mt-2 break-words text-[13px] leading-[18px] text-[#52677C]">{request.body}</div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={cancel} type="button" disabled={busy} onClick={onClose} className="h-11 rounded-[6px] border border-[#D7E1ED] bg-white px-4 text-[13px] font-bold text-[#132A42]">Cancel</button>
          <Btn tone={request.danger ? "danger" : "primary"} disabled={busy} onClick={() => { setBusy(true); void request.run().finally(onClose); }}>{busy ? "Waiting for the server…" : request.confirmLabel}</Btn>
        </div>
      </div>
    </div>
  );
}

const PAGE = 10;

/** A long list, drawn ten at a time. The count says how many are not yet drawn. */
export function usePaged<T>(all: T[], resetKey: string) {
  const [state, setState] = useState({ key: resetKey, limit: PAGE });
  const limit = state.key === resetKey ? state.limit : PAGE;
  const rows = all.slice(0, limit);
  const more = all.length > limit
    ? <div className="mt-3 flex flex-wrap items-center gap-3"><Btn onClick={() => setState({ key: resetKey, limit: limit + PAGE })}>Show more</Btn><span role="status" className={MUTED}>{rows.length} of {all.length} shown</span></div>
    : null;
  return { rows, more };
}
