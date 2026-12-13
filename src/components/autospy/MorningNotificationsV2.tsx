import { useEffect, useRef, useState } from "react";
import type { AutospyScope } from "@/lib/autospy/contracts";
import { oemLabel } from "@/lib/autospy/oemRuntime";
import {
  decodeMorningNotificationsV2,
  decodeMorningNotificationSeenV2,
  type MorningNotificationItemV2,
  type MorningNotificationsV2 as MorningNotificationsEnvelope,
} from "@/lib/autospy/morningNotificationsV2Contract";

export type MorningNotificationSeenAction = { reportId: string; itemVersion: string; commandId: string };
export type MorningNotificationsV2Props = {
  userId: string;
  scope: AutospyScope;
  loadList: (signal: AbortSignal) => Promise<unknown>;
  markSeen: (action: MorningNotificationSeenAction, signal: AbortSignal) => Promise<unknown>;
};
type ReadState = "loading" | "ready" | "unavailable" | "expired" | "paused" | "unconfirmed";
type Pending = "list" | "seen" | null;
type Actions = {
  refresh: () => void;
  seen: (item: MorningNotificationItemV2) => void;
  canOpen: (item: MorningNotificationItemV2) => boolean;
};
const REQUEST_TIMEOUT_MS = 15_000;
const RENEW_BEFORE_EXPIRY_MS = 2_000;
const MIN_RENEWAL_DELAY_MS = 1_000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const visibleAndOnline = () => document.visibilityState === "visible" && navigator.onLine !== false;
const inactiveActions: Actions = { refresh: () => {}, seen: () => {}, canOpen: () => false };
function dateTime(value: string, timezone = "UTC") {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium", timeZone: timezone }).format(new Date(value));
}
function responseDeadline(response: MorningNotificationsEnvelope) {
  return Math.min(Date.parse(response.validUntil), ...response.items.map(item => Date.parse(item.expiresAt)));
}

// Each authenticated scope owns its transient response and request lifecycle.
// No notification data enters the shared query cache, fixtures or storage.
export function MorningNotificationsV2(props: MorningNotificationsV2Props) {
  return <ScopedMorningNotifications key={JSON.stringify([props.userId, props.scope.tenantId, props.scope.rooftopId, props.scope.oem])} {...props} />;
}

function ScopedMorningNotifications({ userId, scope, loadList, markSeen }: MorningNotificationsV2Props) {
  const [response, setResponse] = useState<MorningNotificationsEnvelope | null>(null);
  const [state, setState] = useState<ReadState>("loading");
  const [busy, setBusy] = useState<Pending>(null);
  const [canRead, setCanRead] = useState(visibleAndOnline);
  const [attempt, setAttempt] = useState(0);
  const actions = useRef<Actions>(inactiveActions);

  useEffect(() => {
    let alive = true;
    let pending: Pending = null;
    let currentResponse: MorningNotificationsEnvelope | null = null;
    let controller: AbortController | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let renewalTimer: ReturnType<typeof setTimeout> | undefined;
    let requestTimer: ReturnType<typeof setTimeout> | undefined;
    const clearResponseTimers = () => {
      if (expiryTimer) clearTimeout(expiryTimer);
      if (renewalTimer) clearTimeout(renewalTimer);
    };
    const clearTimers = () => {
      clearResponseTimers();
      if (requestTimer) clearTimeout(requestTimer);
    };
    const clearResponse = () => { currentResponse = null; setResponse(null); };
    const stop = (next: ReadState) => {
      alive = false;
      clearTimers();
      controller?.abort();
      clearResponse();
      setState(next);
      setBusy(null);
    };
    const environmentChanged = () => {
      const available = visibleAndOnline();
      setCanRead(available);
      if (!available) stop("paused");
    };
    const beginRequest = (kind: Exclude<Pending, null>) => {
      pending = kind;
      setBusy(kind);
      const requestController = new AbortController();
      controller = requestController;
      requestTimer = setTimeout(() => {
        if (alive && controller === requestController) stop(kind === "seen" ? "unconfirmed" : "unavailable");
      }, REQUEST_TIMEOUT_MS);
      return requestController;
    };
    const finishRequest = (requestController: AbortController) => {
      if (controller !== requestController) return;
      if (requestTimer) clearTimeout(requestTimer);
      pending = null;
      if (alive) setBusy(null);
    };
    const itemIsCurrent = (item: MorningNotificationItemV2) => {
      if (!alive || pending) return false;
      environmentChanged();
      if (!alive || !currentResponse) return false;
      const at = Date.now();
      if (Date.parse(currentResponse.asOf) > at || responseDeadline(currentResponse) <= at) {
        clearResponseTimers();
        clearResponse();
        setState("expired");
        return false;
      }
      return currentResponse.items.some(current => current.reportId === item.reportId && current.itemVersion === item.itemVersion);
    };
    const read = async () => {
      if (!alive || pending) return;
      environmentChanged();
      if (!alive) return;
      const requestController = beginRequest("list");
      try {
        const raw = await loadList(requestController.signal);
        if (!alive || requestController.signal.aborted) return;
        environmentChanged();
        if (!alive) return;
        const at = Date.now();
        const decoded = decodeMorningNotificationsV2(raw, scope, at);
        if (!decoded) { stop("unavailable"); return; }
        clearResponseTimers();
        currentResponse = decoded;
        setResponse(decoded);
        setState("ready");
        const remaining = responseDeadline(decoded) - at;
        // An in-flight read or acknowledgement never extends displayed access.
        expiryTimer = setTimeout(() => {
          if (alive) { clearResponse(); setState("expired"); }
        }, remaining);
        if (remaining > MIN_RENEWAL_DELAY_MS) {
          renewalTimer = setTimeout(() => { void read(); }, Math.max(MIN_RENEWAL_DELAY_MS, remaining - RENEW_BEFORE_EXPIRY_MS));
        }
      } catch {
        if (alive && !requestController.signal.aborted) stop("unavailable");
      } finally {
        finishRequest(requestController);
      }
    };
    const acknowledge = async (item: MorningNotificationItemV2) => {
      if (!itemIsCurrent(item)) return;
      const currentItem = currentResponse?.items.find(current => current.reportId === item.reportId && current.itemVersion === item.itemVersion);
      if (!currentItem || currentItem.seenAt !== null) return;
      let commandId: string;
      try { commandId = crypto.randomUUID(); } catch { stop("unconfirmed"); return; }
      if (!UUID.test(commandId)) { stop("unconfirmed"); return; }
      // Cancel renewal before claiming the same serial request lane. Retain only
      // the original display expiry while the explicit acknowledgement runs.
      if (renewalTimer) clearTimeout(renewalTimer);
      const requestController = beginRequest("seen");
      let refreshAfterSuccess = false;
      try {
        const raw = await markSeen({ reportId: item.reportId, itemVersion: item.itemVersion, commandId }, requestController.signal);
        if (!alive || requestController.signal.aborted) return;
        environmentChanged();
        if (!alive) return;
        const decoded = decodeMorningNotificationSeenV2(raw, scope, Date.now(), item.reportId, commandId);
        if (!decoded) { stop("unconfirmed"); return; }
        clearResponseTimers();
        clearResponse();
        setState("loading");
        refreshAfterSuccess = true;
      } catch {
        if (alive && !requestController.signal.aborted) stop("unconfirmed");
      } finally {
        finishRequest(requestController);
        // The receipt never updates local seen state. Only a fresh, authorized
        // list does. An uncertain mutation is never automatically retried.
        if (refreshAfterSuccess && alive) void read();
      }
    };
    actions.current = {
      refresh: () => {
        if ((pending && alive) || !visibleAndOnline()) return;
        stop("loading");
        setAttempt(value => value + 1);
      },
      seen: item => { void acknowledge(item); },
      canOpen: itemIsCurrent,
    };
    clearResponse();
    setState("loading");
    setBusy(null);
    setCanRead(visibleAndOnline());
    document.addEventListener("visibilitychange", environmentChanged);
    window.addEventListener("offline", environmentChanged);
    window.addEventListener("online", environmentChanged);
    if (!userId || !UUID.test(scope.tenantId) || !UUID.test(scope.rooftopId) || scope.oem !== "CHEVROLET") stop("unavailable");
    else void read();
    return () => {
      alive = false;
      currentResponse = null;
      actions.current = inactiveActions;
      clearTimers();
      controller?.abort();
      document.removeEventListener("visibilitychange", environmentChanged);
      window.removeEventListener("offline", environmentChanged);
      window.removeEventListener("online", environmentChanged);
    };
  }, [userId, scope.tenantId, scope.rooftopId, scope.oem, loadList, markSeen, attempt]);

  const at = Date.now();
  const current = response && state === "ready" && Date.parse(response.asOf) <= at && responseDeadline(response) > at ? response : null;
  const notice = state === "paused" ? "Notification access is paused while this page is hidden or offline. Refresh when you return." :
    state === "loading" ? "Loading authorized morning notifications…" :
    state === "unconfirmed" ? "The acknowledgement could not be confirmed. Refresh to check the notification’s current status before trying again." :
    state === "expired" || state === "ready" ? busy ? "Notification access expired. Waiting for the current request to finish…" : "Notification access expired. Refresh to recheck access." :
    "Morning notifications are unavailable for this store. Refresh to recheck access.";

  const brand = oemLabel(scope.oem);
  return <section aria-label={`${brand} morning notifications`} className="min-w-0 space-y-4 rounded-xl border border-adm-border bg-adm-surface p-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-widest text-adm-muted">{brand} · Authorized notifications</p>
        <h2 className="text-2xl font-bold">Morning notifications</h2>
        <p className="text-sm text-adm-muted">Due morning reports available for your current store.</p>
      </div>
      <button type="button" onClick={() => actions.current.refresh()} disabled={!!busy || state === "loading" || !canRead} className="min-h-[44px] rounded-lg border border-adm-border px-4 font-semibold">Refresh notifications</button>
    </header>
    <p className="text-sm text-adm-muted">Mark seen acknowledges the notification. It does not confirm that the report has been read.</p>
    {!current && <p role="status" className="rounded-lg border border-adm-border p-3 text-sm">{notice}</p>}
    {current && <>
      <p aria-live="polite" className="text-sm font-semibold">{current.unseenCount} unseen · {current.items.length - current.unseenCount} seen · {current.items.length} due {current.items.length === 1 ? "notification" : "notifications"}</p>
      <p className="text-xs text-adm-muted">Access checked <time dateTime={current.asOf}>{dateTime(current.asOf)} UTC</time>. Opening a report rechecks current access and evidence.</p>
      {busy === "seen" && <p role="status" className="text-sm">Saving acknowledgement…</p>}
      <div className="space-y-3" aria-label="Due morning notifications">
        {current.items.map(item => <article key={item.reportId} aria-label={`Notification for ${item.reportDate}`} className="min-w-0 space-y-3 rounded-lg border border-adm-border p-4">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><h3 className="font-semibold">Report for {item.reportDate}</h3><p className="break-words text-xs text-adm-muted">{item.timezone}</p></div>
            <span className="rounded-full border border-adm-border px-3 py-1 text-xs font-semibold">{item.seenAt ? "Seen" : "Unseen"}</span>
          </header>
          <dl className="grid gap-2 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-adm-muted">Due</dt><dd><time dateTime={item.dueAt}>{dateTime(item.dueAt, item.timezone)}</time></dd></div>
            <div><dt className="text-xs text-adm-muted">Published</dt><dd><time dateTime={item.publishedAt}>{dateTime(item.publishedAt, item.timezone)}</time></dd></div>
            <div><dt className="text-xs text-adm-muted">Available until</dt><dd><time dateTime={item.expiresAt}>{dateTime(item.expiresAt, item.timezone)}</time></dd></div>
          </dl>
          {item.seenAt && <p className="text-xs text-adm-muted">Marked seen <time dateTime={item.seenAt}>{dateTime(item.seenAt, item.timezone)}</time></p>}
          <div className="flex flex-wrap gap-3">
            <a href={`/autospy/chevrolet/morning-reports?report=${encodeURIComponent(item.reportId)}`} aria-label={`Open report for ${item.reportDate}`} aria-disabled={!!busy || !canRead} tabIndex={busy || !canRead ? -1 : undefined}
              onClick={event => { if (!actions.current.canOpen(item)) event.preventDefault(); }} className="inline-flex min-h-[44px] items-center rounded-lg bg-[#2457D6] px-4 font-semibold text-white aria-disabled:opacity-50">Open report</a>
            <button type="button" aria-label={`Mark notification for ${item.reportDate} seen`} disabled={!!busy || !canRead || item.seenAt !== null} onClick={() => actions.current.seen(item)} className="min-h-[44px] rounded-lg border border-adm-border px-4 font-semibold disabled:opacity-50">{item.seenAt ? "Marked seen" : "Mark seen"}</button>
          </div>
        </article>)}
        {!current.items.length && <p role="status" className="rounded-lg border border-adm-border p-4 text-sm">No morning notifications are due for this store.</p>}
      </div>
    </>}
  </section>;
}
