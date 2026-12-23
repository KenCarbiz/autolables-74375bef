import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Ban, CalendarDays, CopyCheck, OctagonAlert, RefreshCw, Scale, ShieldCheck, ShieldOff, Store, Sun, Timer } from "lucide-react";
import {
  AdminButton, AdminCard, AdminTable, EmptyState, ICON, InlineNote, KeyValueList, SkeletonBlock, StatTile, StatusChip, Td, Th,
  type StatAccent,
} from "@/components/admin/v2/primitives";
import { INSTANT_STICKER_FLAGS, INSTANT_STICKER_FLAG_LABEL, type InstantStickerFlagKey } from "@/lib/instantSticker/flags";
import {
  DECISION_LABEL, DECODE_TIMEOUT_MS, INSTANT_VIN_ADMIN_MIGRATION, INSTANT_VIN_CLAIMS_PROPOSAL, INSTANT_VIN_ENV_SWITCHES, INSTANT_VIN_GUARD_MIGRATION,
  INSTANT_VIN_LIMITS, STATUS_LABEL, approvalProblems, budgetDraftFrom, budgetPatch, capUse, datasetHealth, decisionTone, duplicatesPrevented, hostOf,
  latencyVerdict, normalizeVin, providerVerdict, pullState, reasonProblem, rooftopDraftFrom, rooftopPatch, rooftopVerdict, statusTone,
  storeCapUse, storeDraftFrom, storePatch, storeVerdict,
  type AdminResult, type AdminRpc, type Approval, type AuthorizationPatch, type BudgetDraft, type DatasetHealth, type InstantVinAdminOverview,
  type LatencyWindow, type Percentiles, type ProviderWindow, type PullAuthorization, type ReconcileReport, type RooftopDraft, type RooftopPatch,
  type RooftopRow, type StoreChange, type StoreDraft, type StoreRow, type StoreSettings, type Tone, type Verdict,
} from "@/lib/instantVinAdmin";
import { cn } from "@/lib/utils";
import { ConfirmChange, DANGER_FILLED, ReasonField, TOUCH, type ConfirmRequest } from "./ConfirmChange";
import { ConsoleDialog } from "./ConsoleDialog";
import { useInstantVinAdmin } from "./useInstantVinAdmin";

// Instant VIN Super Admin console. Platform admins only: the route gate and
// the page check come first, and every function behind this screen checks
// the admin role again and writes an audit row. Each write goes through a
// confirmation; stopping pulls, releasing the stop, switching pull
// authorization and turning paid pulls on for a rooftop need a reason the
// server also requires.

const fmt = (n: number) => n.toLocaleString("en-US");
const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "Never";
const ago = (iso: string | null, now: string | null): string => {
  if (!iso) return "Never";
  const ms = (now ? Date.parse(now) : Date.now()) - Date.parse(iso);
  if (!Number.isFinite(ms)) return when(iso);
  const future = ms < 0;
  const m = Math.round(Math.abs(ms) / 60000);
  const span = m < 1 ? "under a minute" : m < 60 ? `${m} min` : m < 60 * 48 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
  if (m < 1 && !future) return "Just now";
  return future ? `in ${span}` : `${span} ago`;
};
const minutes = (s: number) => (s % 60 === 0 ? `${fmt(s / 60)} min` : `${fmt(s)} s`);
const shortId = (id: string | null) => (id ? `${id.slice(0, 8)}...` : null);
const failureText = <T,>(r: AdminResult<T>): string | null =>
  r.ok ? null : r.failure.kind === "invalid" || r.failure.kind === "failed" ? r.failure.message
    : r.failure.kind === "forbidden" ? "Only platform administrators can change this." : `The admin controls are not installed (migration ${INSTANT_VIN_ADMIN_MIGRATION} pending).`;

const ACCENT: Record<Tone, StatAccent> = { success: "green", danger: "red", warning: "purple", neutral: "blue", info: "blue" };
const PLAN_TONE = (s: string | null): Tone => (s === "active" ? "success" : s === "trial" ? "info" : s ? "warning" : "neutral");
const planLabel = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ") : "None");

const Row = ({ title, detail, children }: { title: ReactNode; detail?: ReactNode; children?: ReactNode }) => (
  <li className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0 max-sm:flex-col max-sm:gap-2">
    <div className="min-w-0">
      <p className="text-[14px] font-semibold leading-[20px] text-adm-ink [overflow-wrap:anywhere]">{title}</p>
      {detail && <p className="text-[13px] leading-[18px] text-adm-muted [overflow-wrap:anywhere]">{detail}</p>}
    </div>
    {children && <div className="flex flex-shrink-0 flex-wrap items-center gap-2">{children}</div>}
  </li>
);

const Bar = ({ percent, tone }: { percent: number | null; tone: Tone }) => (
  <div className="h-2 w-full overflow-hidden rounded-full bg-adm-workspace" aria-hidden="true">
    {percent !== null && (
      <div
        className={cn("h-full rounded-full", tone === "danger" ? "bg-adm-danger" : tone === "warning" ? "bg-adm-warning" : tone === "success" ? "bg-adm-success" : "bg-adm-muted")}
        style={{ width: `${Math.max(percent, percent > 0 ? 2 : 0)}%` }}
      />
    )}
  </div>
);

const Meter = ({ label, used, cap }: { label: string; used: number; cap: number | null }) => {
  const u = capUse(used, cap);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[13px] leading-[18px]"><span className="font-semibold text-adm-ink">{label}</span><span className="tabular-nums text-adm-muted">{u.label}</span></div>
      <Bar percent={u.percent} tone={u.tone} />
    </div>
  );
};

type Ask = (r: ConfirmRequest) => void;
type Patch = (p: AuthorizationPatch) => Promise<string | null>;

export interface InstantVinConsoleProps {
  rpc: AdminRpc;
  /** Sample data: shows a notice that the figures are made up. */
  fixture?: boolean;
  /** data/reference/manifest.json, when this build bundles one. */
  manifest?: unknown;
  /** Sticker drawing time measured in this browser on sample stickers. */
  drawing?: { count: number; medianMs: number | null } | null;
  onStatus?: (v: Verdict | null) => void;
  children?: ReactNode;
}

export default function InstantVinConsole({ rpc, fixture = false, manifest, drawing = null, onStatus, children }: InstantVinConsoleProps) {
  const admin = useInstantVinAdmin(rpc);
  const { state, busy, reload } = admin;
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [editing, setEditing] = useState<RooftopRow | null>(null);
  const [editingStore, setEditingStore] = useState<{ tenantId: string; storeId: string } | null>(null);
  const [approving, setApproving] = useState<{ tenantId: string; vin: string } | null>(null);
  const datasets = useMemo(() => datasetHealth(manifest), [manifest]);
  const overview = state.status === "ready" ? state.overview : null;

  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  useEffect(() => {
    statusRef.current?.(overview ? pullState(overview.authorization) : null);
  }, [overview]);

  const patch: Patch = (p) => admin.update(p).then(failureText);

  return (
    <>
      <div className="space-y-5" data-testid="ivadmin-console" aria-busy={busy || state.status === "loading"}>
        {fixture && (
          <InlineNote tone="warning" title="Sample data">
            Rooftops, claims, provider health and latency on this screen are made up. Template coverage and reference datasets are read from this build.
          </InlineNote>
        )}

        {state.status === "loading" && (
          <div className="space-y-5" aria-label="Loading Instant VIN controls">
            <SkeletonBlock className="h-[88px] w-full" />
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
              {[0, 1, 2, 3, 4].map((i) => <SkeletonBlock key={i} className="h-[80px]" />)}
            </div>
            <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
              {[0, 1].map((i) => <SkeletonBlock key={i} className="h-[280px]" />)}
            </div>
          </div>
        )}

        {state.status === "not_installed" && (
          <InlineNote tone="warning" title="Controls not installed (migration pending)">
            <span data-testid="ivadmin-not-installed">
              The Super Admin functions are not in this database yet. Apply {INSTANT_VIN_CLAIMS_PROPOSAL} (the claim ledger), then {INSTANT_VIN_ADMIN_MIGRATION} (these controls) and {INSTANT_VIN_GUARD_MIGRATION} (the settings guard). Until then nothing on this screen can change a switch, a cap or a rooftop, and the live per-pull gate keeps its 0093 settings.
            </span>
          </InlineNote>
        )}

        {state.status === "forbidden" && (
          <InlineNote tone="danger" title="Platform administrators only">
            The server refused this account. Instant VIN controls are limited to platform administrators.
          </InlineNote>
        )}

        {state.status === "failed" && (
          <InlineNote tone="danger" title="Could not load Instant VIN controls" action={<AdminButton className={TOUCH} onClick={() => void reload()}><RefreshCw className={ICON.button} aria-hidden="true" />Retry</AdminButton>}>
            {state.message} Nothing is shown rather than a guess.
          </InlineNote>
        )}

        {overview && (
          <>
            <EmergencyCard a={overview.authorization} onAsk={setConfirm} patch={patch} />
            <Tiles o={overview} />
            <div className="grid gap-5 xl:grid-cols-2 xl:items-start [&>*]:min-w-0">
              <div className="space-y-5">
                <ActivationCard o={overview} onAsk={setConfirm} patch={patch} />
                <ProviderHealthCard o={overview} />
              </div>
              <div className="space-y-5">
                <BudgetsCard o={overview} onAsk={setConfirm} patch={patch} />
                <LatencyCard o={overview} drawing={drawing} />
              </div>
            </div>
            <RooftopsCard o={overview} onEdit={setEditing} onEditStore={(r, st) => setEditingStore({ tenantId: r.tenantId, storeId: st.storeId })} />
            <div className="grid gap-5 xl:grid-cols-2 xl:items-start [&>*]:min-w-0">
              <ApprovalsCard o={overview} onApprove={setApproving} onAsk={setConfirm} revoke={(id, reason) => admin.revoke(id, reason).then(failureText)} />
              <ReconcileCard run={admin.reconcile} onAsk={setConfirm} />
            </div>
            <RecentClaimsCard o={overview} />
            <DatasetsCard datasets={datasets} />
          </>
        )}

        {!overview && state.status !== "loading" && (
          <div className="grid gap-5 xl:grid-cols-2 xl:items-start [&>*]:min-w-0">
            <EnvironmentCard />
            <DatasetsCard datasets={datasets} />
          </div>
        )}

        {children}
      </div>
      <ConfirmChange request={confirm} onClose={() => setConfirm(null)} />
      {editing && overview && (
        <RooftopEditor
          row={editing}
          a={overview.authorization}
          onClose={() => setEditing(null)}
          save={(p) => admin.rooftop(editing.tenantId, p).then(failureText)}
        />
      )}
      {editingStore && overview && (() => {
        const row = overview.rooftops.find((r) => r.tenantId === editingStore.tenantId);
        const st = row?.stores.find((x) => x.storeId === editingStore.storeId);
        return row && st ? (
          <StoreEditor
            row={row}
            store={st}
            a={overview.authorization}
            onClose={() => setEditingStore(null)}
            save={(v) => admin.store(row.tenantId, st.storeId, v).then(failureText)}
          />
        ) : null;
      })()}
      {approving && overview && (
        <ApproveDialog
          o={overview}
          initial={approving}
          onClose={() => setApproving(null)}
          approve={(t, v, m, n) => admin.approve(t, v, m, n).then(failureText)}
        />
      )}
    </>
  );
}

function EmergencyCard({ a, onAsk, patch }: { a: PullAuthorization | null; onAsk: Ask; patch: Patch }) {
  if (a?.emergencyStop) {
    return (
      <section role="alert" data-testid="ivadmin-stopped" className="rounded-[6px] border-2 border-adm-danger bg-adm-danger-bg px-5 py-4 sm:px-6">
        <div className="flex items-start gap-4 max-sm:flex-col">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[6px] bg-adm-danger text-white">
            <OctagonAlert className={ICON.inSquareLg} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[18px] font-bold leading-[26px] text-adm-danger">Emergency stop engaged</h2>
            <p className="mt-0.5 text-[14px] leading-[20px] text-adm-ink">Every Instant VIN pull is refused, for every rooftop and both products. Pull authorization is off.</p>
            {a.emergencyNote && <p className="mt-2 text-[14px] leading-[20px] text-adm-ink [overflow-wrap:anywhere]"><span className="font-semibold">Reason given:</span> {a.emergencyNote}</p>}
            <p className="mt-1 text-[12px] leading-[18px] text-adm-muted">Since {when(a.emergencyAt ?? a.updatedAt)}</p>
          </div>
          <AdminButton
            variant="secondary"
            className={cn("min-h-[44px] max-sm:w-full")}
            data-testid="ivadmin-release"
            onClick={() => onAsk({
              title: "Release the emergency stop",
              body: <p>Pulls stay refused after the release: pull authorization is turned back on as its own change, from Activation, so the audit log shows both.</p>,
              confirmLabel: "Release stop",
              reason: "required",
              reasonLabel: "Why is it safe to release?",
              onConfirm: (reason) => patch({ emergency_stop: false, reason }),
            })}
          >
            Release stop
          </AdminButton>
        </div>
      </section>
    );
  }
  return (
    <section data-testid="ivadmin-emergency" className="rounded-[6px] border border-[#F3B4AE] bg-adm-surface px-5 py-4 sm:px-6">
      <div className="flex items-center gap-4 max-sm:flex-col max-sm:items-stretch">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[6px] bg-adm-danger-bg text-adm-danger max-sm:hidden">
          <Ban className={ICON.inSquareLg} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-bold leading-[22px] text-adm-ink">Emergency shutoff</h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-adm-muted">Refuses every NeoVIN pull from the next request, for every rooftop and both products. It waits for a claim already being decided, so none is authorized against the old setting. A reason is required and kept in the audit log.</p>
        </div>
        <AdminButton
          variant="danger"
          className={cn(DANGER_FILLED, "min-h-[44px] px-5 max-sm:w-full")}
          data-testid="ivadmin-stop"
          disabled={!a}
          onClick={() => onAsk({
            title: "Stop every Instant VIN pull",
            subtitle: "Takes effect on the next pull. Lookups already running finish.",
            tone: "danger",
            body: (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Every NeoVIN decode is refused, for every rooftop, in AutoLabels and in AutoFilm.</li>
                <li>Pull authorization is switched off too, because the live per-pull check reads only that switch.</li>
                <li>Releasing the stop later needs a reason and leaves pull authorization off until it is turned back on.</li>
              </ul>
            ),
            confirmLabel: "Stop all pulls",
            reason: "required",
            reasonLabel: "Why are pulls being stopped?",
            acknowledge: "I understand every rooftop loses Instant VIN lookups until the stop is released.",
            onConfirm: (reason) => patch({ emergency_stop: true, emergency_note: reason }),
          })}
        >
          <OctagonAlert className={ICON.button} aria-hidden="true" />
          Stop all pulls
        </AdminButton>
      </div>
    </section>
  );
}

function Tiles({ o }: { o: InstantVinAdminOverview }) {
  const a = o.authorization;
  const state = pullState(a);
  const month = capUse(o.spend.month.total, o.spend.month.cap);
  const day = capUse(o.spend.day.total, o.spend.day.cap);
  const dupToday = duplicatesPrevented(o.decisions.today);
  const lat = latencyVerdict(o.latency.day.provider);
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5" data-testid="ivadmin-tiles">
      <StatTile icon={a?.enabled && !a.emergencyStop ? ShieldCheck : ShieldOff} accent={ACCENT[state.tone]} label="Pull authorization" value={state.label} hint={a?.updatedAt ? `Changed ${ago(a.updatedAt, o.generatedAt)}` : "Never changed"} />
      <StatTile icon={CalendarDays} accent={ACCENT[month.tone]} label="Paid pulls this month" value={fmt(o.spend.month.total)} hint={`of ${fmt(o.spend.month.cap)}, UTC month`} />
      <StatTile icon={Sun} accent={ACCENT[day.tone]} label="Paid pulls today" value={fmt(o.spend.day.total)} hint={`of ${fmt(o.spend.day.cap)}, UTC day`} />
      <StatTile icon={CopyCheck} accent="blue" label="Repeat buys prevented today" value={fmt(dupToday)} hint={`${fmt(duplicatesPrevented(o.decisions.month))} this month`} />
      <StatTile icon={Timer} accent={ACCENT[lat.tone]} label="NeoVIN p95, last 24 h" value={o.latency.day.provider.p95 === null ? "Not measured" : `${fmt(o.latency.day.provider.p95)} ms`} hint={o.latency.day.provider.p50 === null ? "No decode recorded" : `p50 ${fmt(o.latency.day.provider.p50)} ms`} />
    </div>
  );
}

function EnvironmentCard() {
  return (
    <AdminCard title="Function environment" description="Switches set on the instant-vin edge function. They cannot be read from the browser.">
      <ul className="divide-y divide-adm-border">
        {INSTANT_VIN_ENV_SWITCHES.map((s) => (
          <Row key={s.name} title={<span>{s.label} <span className="font-mono text-[12px] font-normal text-adm-muted">{s.name}</span></span>} detail={s.detail}>
            <StatusChip tone="neutral">Set in the function</StatusChip>
          </Row>
        ))}
      </ul>
    </AdminCard>
  );
}

const FLAG_DETAIL: Record<InstantStickerFlagKey, { on: string; off: string }> = {
  enabled: {
    on: "The standalone scan-to-sticker screen is shown to AutoLabels users.",
    off: "This build hides the standalone scan-to-sticker screen in AutoLabels. It does not switch rooftops off: a rooftop that is on below still gets Instant VIN through AutoFilm.",
  },
  liveProvider: {
    on: "A confirmed inventory miss on that screen may reach instant-vin.",
    off: "That screen never reaches instant-vin from this build. AutoFilm calls are not affected.",
  },
};

function ActivationCard({ o, onAsk, patch }: { o: InstantVinAdminOverview; onAsk: Ask; patch: Patch }) {
  const a = o.authorization;
  const state = pullState(a);
  const flags = Object.keys(INSTANT_STICKER_FLAGS) as InstantStickerFlagKey[];
  const toggleProduct = (key: "product_autolabels" | "product_autofilm", label: string, on: boolean) => onAsk({
    title: `${on ? "Turn off" : "Turn on"} ${label} pulls`,
    body: <p>{on ? `New pulls requested from ${label} are refused for every rooftop. ` : `${label} may request pulls again, within the caps. `}The product is read from how the request arrives (a signed-in member or the AutoFilm secret), never from what the caller says.</p>,
    confirmLabel: on ? `Turn off ${label}` : `Turn on ${label}`,
    tone: on ? "danger" : "primary",
    reason: "optional",
    onConfirm: (reason) => {
      const change: AuthorizationPatch = key === "product_autolabels" ? { product_autolabels: !on } : { product_autofilm: !on };
      return patch(reason ? { ...change, reason } : change);
    },
  });
  const fns = o.functions;
  return (
    <AdminCard title="Activation" description="What has to be on, in order, before a NeoVIN pull is bought.">
      <ul className="divide-y divide-adm-border">
        <Row title="1. Function environment" detail={'INSTANT_VIN_MASTER must be "on" in the instant-vin edge function. Not readable from the browser.'}>
          <StatusChip tone="neutral">Set in the function</StatusChip>
        </Row>
        <Row title="2. Pull authorization (master)" detail={state.detail}>
          <StatusChip tone={state.tone}>{state.label}</StatusChip>
          {a && !a.emergencyStop && (
            <AdminButton
              variant={a.enabled ? "danger" : "primary"}
              className={TOUCH}
              data-testid="ivadmin-toggle-enabled"
              onClick={() => onAsk({
                title: a.enabled ? "Turn pull authorization off" : "Turn pull authorization on",
                body: a.enabled
                  ? <p>No new NeoVIN pull is authorized for any rooftop until it is turned back on. For an incident, use the emergency shutoff instead.</p>
                  : <p>Pulls become possible for rooftops that are on, within the caps. Each pull is a paid NeoVIN decode.</p>,
                confirmLabel: a.enabled ? "Turn off" : "Turn on",
                tone: a.enabled ? "danger" : "primary",
                reason: "required",
                onConfirm: (reason) => patch({ enabled: !a.enabled, reason }),
              })}
            >
              {a.enabled ? "Turn off" : "Turn on"}
            </AdminButton>
          )}
        </Row>
        {a && (["product_autolabels", "product_autofilm"] as const).map((key) => {
          const label = key === "product_autolabels" ? "AutoLabels" : "AutoFilm";
          const on = key === "product_autolabels" ? a.productAutolabels : a.productAutofilm;
          return (
            <Row key={key} title={`3. Product: ${label}`} detail={key === "product_autolabels" ? "Signed-in AutoLabels members scanning a VIN." : "AutoFilm calls presenting the lookup secret, for rooftops with AutoFilm bound below."}>
              <StatusChip tone={on ? "success" : "neutral"}>{on ? "On" : "Off"}</StatusChip>
              <AdminButton variant={on ? "secondary" : "primary"} className={TOUCH} onClick={() => toggleProduct(key, label, on)} data-testid={`ivadmin-toggle-${key}`}>{on ? "Turn off" : "Turn on"}</AdminButton>
            </Row>
          );
        })}
        <Row title="4. Rooftop" detail="Each rooftop's own ledger row: on or off, its caps, AutoFilm binding and approval mode, in Rooftops below." />
        <Row
          title="Claim ledger"
          detail={fns.claimDecode
            ? "Every decode is claimed under one lock before the provider is asked, so a VIN is bought once per rooftop even across servers, and every outcome is settled."
            : "The claim ledger is not installed: the edge uses the live per-pull gate (0093)."}
        >
          <StatusChip tone={fns.claimDecode && fns.settleClaim ? "success" : "warning"}>Claims {fns.claimDecode ? "installed" : "missing"}</StatusChip>
          <StatusChip tone={fns.authorizePullV1 ? "success" : "danger"}>v1 {fns.authorizePullV1 ? "installed" : "missing"}</StatusChip>
          <StatusChip tone={fns.settingsGuard ? "success" : "warning"}>Settings guard {fns.settingsGuard ? "on" : "not installed"}</StatusChip>
        </Row>
        <Row title="Other function switches" detail={INSTANT_VIN_ENV_SWITCHES.filter((s) => s.name !== "INSTANT_VIN_MASTER").map((s) => s.name).join(", ") + ". Set in the function, not readable here."} />
        {flags.map((key) => (
          <Row key={key} title={`AutoLabels screen: ${INSTANT_STICKER_FLAG_LABEL[key].label}`} detail={INSTANT_STICKER_FLAGS[key] ? FLAG_DETAIL[key].on : FLAG_DETAIL[key].off}>
            <StatusChip tone={INSTANT_STICKER_FLAGS[key] ? "success" : "neutral"}>{INSTANT_STICKER_FLAGS[key] ? "Shown" : "Hidden in this build"}</StatusChip>
          </Row>
        ))}
      </ul>
    </AdminCard>
  );
}

const FIELD_LABEL: Record<keyof BudgetDraft, string> = {
  monthlyPullCap: "Monthly pulls, all rooftops",
  perTenantMonthlyCap: "Monthly pulls per rooftop",
  dailyPullCap: "Daily pulls, all rooftops",
  reuseWindowMinutes: "Reuse window (minutes)",
  pendingTimeoutSeconds: "Pending timeout (seconds)",
  note: "Owner note",
};
const PATCH_FIELD: Record<string, keyof BudgetDraft> = {
  monthly_pull_cap: "monthlyPullCap",
  per_tenant_monthly_cap: "perTenantMonthlyCap",
  daily_pull_cap: "dailyPullCap",
  reuse_window_seconds: "reuseWindowMinutes",
  pending_timeout_seconds: "pendingTimeoutSeconds",
  note: "note",
};

function TextField({ label, value, onChange, error, hint, numeric, placeholder, mono }: {
  label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string; numeric?: boolean; placeholder?: string; mono?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[13px] font-semibold leading-[18px] text-adm-ink">{label}</label>
      <input
        id={id}
        inputMode={numeric ? "numeric" : "text"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={!!error}
        aria-describedby={`${id}-hint`}
        className={cn("h-10 w-full rounded-md border bg-adm-surface px-3 text-[14px] text-adm-ink tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary max-sm:h-11 [@media(pointer:coarse)]:h-11",
          mono && "font-mono text-[13px]", error ? "border-adm-danger" : "border-adm-border")}
      />
      <p id={`${id}-hint`} className={cn("text-[12px] leading-[16px]", error ? "text-adm-danger" : "text-adm-muted")}>{error ?? hint ?? "\u00a0"}</p>
    </div>
  );
}

function BudgetsCard({ o, onAsk, patch }: { o: InstantVinAdminOverview; onAsk: Ask; patch: Patch }) {
  const a = o.authorization;
  const [draft, setDraft] = useState<BudgetDraft | null>(a ? budgetDraftFrom(a) : null);
  useEffect(() => { setDraft(a ? budgetDraftFrom(a) : null); }, [a]);
  if (!a || !draft) {
    return <AdminCard title="Caps and duplicate prevention"><EmptyState compact title="No authorization row" detail="instant_vin_authorization has no row, so there is no cap to show and every pull is refused." /></AdminCard>;
  }
  const { patch: changes, errors } = budgetPatch(a, draft);
  const keys = Object.keys(changes);
  const set = (k: keyof BudgetDraft) => (v: string) => setDraft({ ...draft, [k]: v });
  const show = (k: string, v: unknown) => (v === null || v === "" ? "None" : k === "reuse_window_seconds" ? minutes(v as number) : k === "pending_timeout_seconds" ? `${fmt(v as number)} s` : typeof v === "number" ? fmt(v) : String(v));
  const before: Record<string, unknown> = {
    monthly_pull_cap: a.monthlyPullCap, per_tenant_monthly_cap: a.perTenantMonthlyCap, daily_pull_cap: a.dailyPullCap,
    reuse_window_seconds: a.reuseWindowSeconds, pending_timeout_seconds: a.pendingTimeoutSeconds, note: a.note,
  };
  const dup = o.decisions.today;
  return (
    <AdminCard title="Caps and duplicate prevention" description="A pull counts when it reached, or may have reached, NeoVIN: decoded, not supported, errored, rate limited, possibly charged or still in flight. A pull the shared provider gate refused before sending does not. Windows are UTC days and months.">
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Meter label="This month" used={o.spend.month.total} cap={o.spend.month.cap} />
          <Meter label="Today" used={o.spend.day.total} cap={o.spend.day.cap} />
        </div>
        <p className="text-[12px] leading-[18px] text-adm-muted">
          {fmt(o.spend.month.claims)} claimed through the ledger and {fmt(o.spend.month.legacy)} through the live per-pull gate this month, each counted once.
          AutoLabels {fmt(o.spend.month.byProduct.autolabels)} · AutoFilm {fmt(o.spend.month.byProduct.autofilm)}.
        </p>
        <KeyValueList
          className="text-[13px]"
          rows={[
            { label: "Repeat buys prevented today", value: <span className="tabular-nums">{fmt(dup.recently_decoded ?? 0)} recently decoded · {fmt(dup.in_flight ?? 0)} already in flight · {fmt(dup.charge_uncertain ?? 0)} possible charge</span> },
            { label: "Abandoned claims", value: o.stalePending ? <span className="font-semibold text-adm-warning">{fmt(o.stalePending)} pending past the timeout; reconcile below</span> : <span className="text-adm-muted">None</span> },
          ]}
        />
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField label={FIELD_LABEL.monthlyPullCap} value={draft.monthlyPullCap} onChange={set("monthlyPullCap")} error={errors.monthlyPullCap} numeric hint={`Up to ${fmt(INSTANT_VIN_LIMITS.maxCap)}.`} />
          <TextField label={FIELD_LABEL.perTenantMonthlyCap} value={draft.perTenantMonthlyCap} onChange={set("perTenantMonthlyCap")} error={errors.perTenantMonthlyCap} numeric hint="A rooftop's own cap applies too; the lower wins." />
          <TextField label={FIELD_LABEL.dailyPullCap} value={draft.dailyPullCap} onChange={set("dailyPullCap")} error={errors.dailyPullCap} numeric hint="0 refuses every pull. No more than the monthly cap." />
          <TextField label={FIELD_LABEL.reuseWindowMinutes} value={draft.reuseWindowMinutes} onChange={set("reuseWindowMinutes")} error={errors.reuseWindowMinutes} numeric hint="A VIN decoded for a rooftop within this window is not bought again unless the user confirms. 0 to 1,440." />
          <TextField label={FIELD_LABEL.pendingTimeoutSeconds} value={draft.pendingTimeoutSeconds} onChange={set("pendingTimeoutSeconds")} error={errors.pendingTimeoutSeconds} numeric hint="A claim nobody settles in time is a possible charge, never retried blindly. 5 to 600." />
          <TextField label={FIELD_LABEL.note} value={draft.note} onChange={set("note")} error={errors.note} hint="Shown here only." />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <AdminButton className={TOUCH} onClick={() => setDraft(budgetDraftFrom(a))} disabled={!keys.length && !Object.keys(errors).length}>Reset</AdminButton>
          <AdminButton
            variant="primary"
            className={TOUCH}
            data-testid="ivadmin-save-budgets"
            disabled={!keys.length || !!Object.keys(errors).length}
            onClick={() => onAsk({
              title: "Apply cap changes",
              body: (
                <KeyValueList divided rows={keys.map((k) => ({ label: FIELD_LABEL[PATCH_FIELD[k]], value: <span className="tabular-nums">{show(k, before[k])} <span aria-hidden="true">→</span><span className="sr-only">to</span> <span className="font-semibold">{show(k, (changes as Record<string, unknown>)[k])}</span></span> }))} />
              ),
              confirmLabel: "Apply",
              reason: "optional",
              onConfirm: (reason) => patch(reason ? { ...changes, reason } : changes),
            })}
          >
            Review changes
          </AdminButton>
        </div>
      </div>
    </AdminCard>
  );
}

const pctLine = (p: Percentiles, unit = "") => p.n && p.p50 !== null && p.p95 !== null
  ? <span className="tabular-nums">p50 {fmt(p.p50)} ms · p95 {fmt(p.p95)} ms <span className="text-adm-muted">({fmt(p.n)}{unit})</span></span>
  : <span className="text-adm-muted">Not measured</span>;

function LatencyCard({ o, drawing }: { o: InstantVinAdminOverview; drawing: { count: number; medianMs: number | null } | null }) {
  const v = latencyVerdict(o.latency.day.provider);
  const rows = (w: LatencyWindow) => [
    { label: "Every request", value: pctLine(w.requests, " requests") },
    { label: "With a new decode", value: pctLine(w.decoded, " requests") },
    { label: "From the decode session", value: pctLine(w.reused, " requests") },
    { label: "NeoVIN alone", value: pctLine(w.provider, " decodes") },
  ];
  return (
    <AdminCard title="Latency" description="Request time recorded by instant-vin (no vehicle data) and the provider time settled on each claim." action={<StatusChip tone={v.tone}>{v.label}</StatusChip>}>
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-adm-ink">Last 24 hours</p>
          <KeyValueList className="text-[13px]" rows={rows(o.latency.day)} />
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-adm-ink">Last 7 days</p>
          <KeyValueList className="text-[13px]" rows={rows(o.latency.week)} />
        </div>
        <KeyValueList
          className="text-[13px]"
          rows={[
            { label: "Decode timeout", value: <span className="tabular-nums">{fmt(DECODE_TIMEOUT_MS)} ms by default; a timeout is settled as a possible charge and never retried</span> },
            {
              label: "Sticker drawing",
              value: drawing && drawing.medianMs !== null
                ? <span className="tabular-nums">{Math.max(1, Math.round(drawing.medianMs))} ms median over {drawing.count} sample stickers, in this browser</span>
                : <span className="text-adm-muted">Not measured here</span>,
            },
          ]}
        />
      </div>
    </AdminCard>
  );
}

const PROVIDER_OUTCOME: Record<string, string> = {
  ok: "Decoded", no_result: "No result", refused_quota: "Quota refused", refused_rate: "Rate limited", refused_auth: "Key refused",
  provider_error: "Provider error", transport_error: "Network error", budget_denied: "Refused by the shared gate", admitted: "No outcome yet",
};

function ProviderHealthCard({ o }: { o: InstantVinAdminOverview }) {
  const p = o.provider;
  const windows: Array<{ label: string; w: ProviderWindow }> = [{ label: "Last 24 h", w: p.day }, { label: "Last 7 days", w: p.week }];
  const outcomes = Array.from(new Set([...Object.keys(p.day.byOutcome), ...Object.keys(p.week.byOutcome)])).sort();
  return (
    <AdminCard flush title="Provider health" description="NeoVIN calls from instant-vin in the shared provider call ledger (read only). A call with no outcome is never counted as healthy.">
      {!p.available ? (
        <div className="px-5 pb-5 sm:px-6"><EmptyState compact title="Not available" detail="The shared provider call ledger is not in this database." /></div>
      ) : (
        <>
          <AdminTable caption="NeoVIN calls by outcome" inset minWidth={420}>
            <thead>
              <tr><Th>Outcome</Th>{windows.map((x) => <Th key={x.label} align="right">{x.label}</Th>)}</tr>
            </thead>
            <tbody>
              <tr>
                <Td className="font-semibold">Verdict</Td>
                {windows.map((x) => { const v = providerVerdict(p, x.w); return <Td key={x.label} align="right"><StatusChip tone={v.tone}>{v.label}</StatusChip></Td>; })}
              </tr>
              <tr><Td className="font-semibold">Calls</Td>{windows.map((x) => <Td key={x.label} align="right" className="font-semibold">{fmt(x.w.total)}</Td>)}</tr>
              {outcomes.map((k) => (
                <tr key={k}><Td>{PROVIDER_OUTCOME[k] ?? k}</Td>{windows.map((x) => <Td key={x.label} align="right">{fmt(x.w.byOutcome[k] ?? 0)}</Td>)}</tr>
              ))}
              <tr><Td>Last error</Td>{windows.map((x) => <Td key={x.label} align="right" className="text-[13px]">{when(x.w.lastErrorAt)}</Td>)}</tr>
              <tr><Td className="border-b-0">Last decoded</Td>{windows.map((x) => <Td key={x.label} align="right" className="border-b-0 text-[13px]">{when(x.w.lastOkAt)}</Td>)}</tr>
            </tbody>
          </AdminTable>
          {p.account && (
            <p className="px-5 pb-5 pt-3 text-[12px] leading-[18px] text-adm-muted sm:px-6">
              MarketCheck account: {p.account.monthCalls === null ? "calls not counted" : `${fmt(p.account.monthCalls)} calls this month`}
              {p.account.monthlyCallCap !== null ? ` of ${fmt(p.account.monthlyCallCap)}` : ""}{p.account.enabled === false ? ", gate switched off" : ""}. Shared with every caller, not only Instant VIN.
            </p>
          )}
        </>
      )}
    </AdminCard>
  );
}

function DatasetsCard({ datasets }: { datasets: DatasetHealth[] }) {
  return (
    <AdminCard title="Reference datasets" description="EPA and NHTSA data bundled with this build (data/reference/manifest.json). Used when INSTANT_VIN_REFERENCE is local.">
      <ul className="grid gap-x-6 divide-y divide-adm-border lg:grid-cols-2 lg:divide-y-0" data-testid="ivadmin-datasets">
        {datasets.map((d) => (
          <li key={d.key} className="space-y-2 py-3 first:pt-0 last:pb-0 lg:py-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold leading-[20px] text-adm-ink">{d.label}</p>
                <p className="text-[13px] leading-[18px] text-adm-muted [overflow-wrap:anywhere]">{d.verdict.detail}</p>
              </div>
              <StatusChip tone={d.verdict.tone}>{d.verdict.label}</StatusChip>
            </div>
            {d.active && (
              <KeyValueList
                className="text-[13px]"
                rows={[
                  { label: "Revision", value: <span className="font-mono text-[12px] [overflow-wrap:anywhere]">{d.active.revision}</span> },
                  { label: "Source", value: hostOf(d.active.sourceUrl) ?? <span className="text-adm-muted">Not recorded</span> },
                  { label: "Retrieved", value: d.active.retrievedAt ? when(d.active.retrievedAt) : <span className="text-adm-muted">Not recorded</span> },
                  { label: "Rows", value: d.active.rows === null ? <span className="text-adm-muted">Not recorded</span> : <span className="tabular-nums">{fmt(d.active.rows)}</span> },
                  { label: "Model years", value: d.active.modelYears ? `${d.active.modelYears[0]} to ${d.active.modelYears[1]}` : <span className="text-adm-muted">Not recorded</span> },
                  { label: "SHA-256", value: d.active.sha256 ? <span className="font-mono text-[12px]" title={d.active.sha256}>{d.active.sha256.slice(0, 16)}...</span> : <span className="text-adm-muted">Not recorded</span> },
                  { label: "Checks", value: d.active.checks.length ? `${d.active.checks.filter((c) => c.ok).length} of ${d.active.checks.length} passed` : <span className="text-adm-muted">None recorded</span> },
                ]}
              />
            )}
            {d.others.length > 0 && (
              <p className="text-[12px] leading-[18px] text-adm-muted [overflow-wrap:anywhere]">Other revisions: {d.others.map((r) => `${r.revision} (${r.status.replace(/_/g, " ")})`).join(", ")}</p>
            )}
          </li>
        ))}
      </ul>
    </AdminCard>
  );
}

function RooftopSettingsLine({ r }: { r: RooftopRow }) {
  return (
    <span className="text-[12px] leading-[16px] text-adm-muted">
      Settings: Instant VIN {r.settings.enabled ? "on" : "off"} · automatic miss {r.settings.automaticMiss ? "on" : "off"} · AutoFilm {r.settings.autofilm ? "on" : "off"}
    </span>
  );
}

function RooftopsCard({ o, onEdit, onEditStore }: { o: InstantVinAdminOverview; onEdit: (r: RooftopRow) => void; onEditStore: (r: RooftopRow, s: StoreRow) => void }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const q = query.trim().toLowerCase();
  const rows = o.rooftops.filter((r) => !q || r.name.toLowerCase().includes(q));
  const manage = (r: RooftopRow, where: "card" | "row") => (
    <AdminButton
      variant={r.ledger ? "secondary" : "primary"}
      className={cn(TOUCH, "whitespace-nowrap")}
      data-testid={where === "row" ? `ivadmin-manage-${r.tenantId}` : `ivadmin-manage-card-${r.tenantId}`}
      aria-label={`${r.ledger ? "Manage" : "Activate"} ${r.name}`}
      onClick={() => onEdit(r)}
    >
      {r.ledger ? "Manage" : "Activate"}
    </AdminButton>
  );
  return (
    <AdminCard
      flush
      headerClassName="max-sm:flex-col max-sm:items-stretch"
      title="Rooftops"
      description={`Each rooftop group's ledger row and the dealership switches the edge reads, written together so they never disagree, with its stores below it: a store buys only when it is on. ${o.rooftopsTotal > o.rooftops.length ? `Showing ${fmt(o.rooftops.length)} of ${fmt(o.rooftopsTotal)}.` : `${fmt(o.rooftopsTotal)} listed.`}`}
      action={
        <span className="max-sm:w-full">
          <label htmlFor={searchId} className="sr-only">Find a rooftop</label>
          <input id={searchId} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a rooftop" className="h-10 w-[220px] rounded-md border border-adm-border bg-adm-surface px-3 text-[14px] text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary max-sm:h-11 [@media(pointer:coarse)]:h-11 max-sm:w-full" />
        </span>
      }
    >
      {o.rooftops.length === 0 ? (
        <div className="px-5 pb-5 sm:px-6"><EmptyState compact title="No rooftop yet" detail="No dealership has a ledger row, Instant VIN settings, an AutoLabels plan or a claim in the last 30 days." /></div>
      ) : (
        <>
          <ul className="divide-y divide-adm-border border-t border-adm-border lg:hidden" data-testid="ivadmin-rooftop-list">
            {rows.map((r) => {
              const v = rooftopVerdict(r, o.authorization);
              return (
                <li key={r.tenantId} className="space-y-2 px-5 py-4 sm:px-6" data-testid="ivadmin-rooftop-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold leading-[20px] text-adm-ink [overflow-wrap:anywhere]">{r.name}</p>
                      <p className="mt-0.5 text-[13px] leading-[18px] text-adm-muted">{v.detail}</p>
                    </div>
                    <StatusChip tone={v.tone}>{v.label}</StatusChip>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <StatusChip tone={PLAN_TONE(r.autolabelsStatus)}>AutoLabels {planLabel(r.autolabelsStatus)}</StatusChip>
                    {r.ledger && <StatusChip tone={r.ledger.autofilmEnabled ? "success" : "neutral"}>AutoFilm {r.ledger.autofilmEnabled ? "on" : "off"}</StatusChip>}
                    {r.ledger?.approvalMode === "approval_required" && <StatusChip tone="info">Approval required</StatusChip>}
                    {r.awaitingApproval > 0 && <StatusChip tone="warning">{fmt(r.awaitingApproval)} waiting</StatusChip>}
                  </div>
                  <p className="text-[13px] tabular-nums text-adm-ink">
                    Month {fmt(r.spend.month)}{r.spend.monthCap !== null ? ` of ${fmt(r.spend.monthCap)}` : ""} · Today {fmt(r.spend.day)}{r.spend.dayCap !== null ? ` of ${fmt(r.spend.dayCap)}` : ""}
                  </p>
                  <RooftopSettingsLine r={r} />
                  <div className="pt-1">{manage(r, "card")}</div>
                  <StoreList r={r} a={o.authorization} onEdit={(st) => onEditStore(r, st)} />
                </li>
              );
            })}
            {rows.length === 0 && <li className="px-5 py-4 text-center text-[14px] text-adm-muted">No rooftop matches "{query}".</li>}
          </ul>
          <div className="max-lg:hidden">
            <AdminTable caption="Rooftop Instant VIN activation" inset minWidth={1040}>
              <thead>
                <tr>
                  <Th>Rooftop</Th><Th>Status</Th><Th>AutoFilm</Th><Th>Approval</Th>
                  <Th align="right">This month</Th><Th align="right">Today</Th><Th>Last claim</Th><Th><span className="sr-only">Action</span></Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const v = rooftopVerdict(r, o.authorization);
                  const overMonth = r.spend.monthCap !== null && r.spend.month >= r.spend.monthCap;
                  return (
                    <Fragment key={r.tenantId}>
                    <tr data-testid="ivadmin-rooftop">
                      <Td>
                        <span className="block font-semibold">{r.name}</span>
                        <span className="block"><RooftopSettingsLine r={r} /></span>
                        {!r.settings.valid && <span className="block text-[12px] text-adm-warning">Instant VIN settings unreadable; saving rewrites them from the ledger</span>}
                        {!r.isActive && <span className="block text-[12px] text-adm-muted">Inactive dealership</span>}
                      </Td>
                      <Td>
                        <StatusChip tone={v.tone}>{v.label}</StatusChip>
                        <span className="mt-1 block text-[12px] text-adm-muted">AutoLabels {planLabel(r.autolabelsStatus).toLowerCase()}</span>
                      </Td>
                      <Td>
                        {r.ledger ? (
                          <>
                            <StatusChip tone={r.ledger.autofilmEnabled ? "success" : "neutral"}>{r.ledger.autofilmEnabled ? "On" : "Off"}</StatusChip>
                            <span className="mt-1 block font-mono text-[12px] text-adm-muted" title={r.ledger.autofilmRooftopId ?? undefined}>{shortId(r.ledger.autofilmRooftopId) ?? "Not bound"}</span>
                          </>
                        ) : <span className="text-adm-muted">None</span>}
                      </Td>
                      <Td>
                        {r.ledger ? (r.ledger.approvalMode === "approval_required" ? <StatusChip tone="info">Each pull</StatusChip> : <span className="text-[13px] text-adm-muted">Automatic</span>) : <span className="text-adm-muted">None</span>}
                        {(r.awaitingApproval > 0 || r.openApprovals > 0) && (
                          <span className="mt-1 block text-[12px] text-adm-muted">{fmt(r.awaitingApproval)} waiting · {fmt(r.openApprovals)} open</span>
                        )}
                      </Td>
                      <Td align="right">
                        <span className={cn("tabular-nums", overMonth && "font-semibold text-adm-danger")}>{fmt(r.spend.month)}</span>
                        <span className="block text-[12px] text-adm-muted">{r.spend.monthCap === null ? "no cap" : `of ${fmt(r.spend.monthCap)}`}</span>
                      </Td>
                      <Td align="right">
                        <span className="tabular-nums">{fmt(r.spend.day)}</span>
                        <span className="block text-[12px] text-adm-muted">{r.spend.dayCap === null ? "no cap" : `of ${fmt(r.spend.dayCap)}`}</span>
                      </Td>
                      <Td className="text-[13px]">
                        {r.lastClaim ? <><span className="block">{DECISION_LABEL[r.lastClaim.decision] ?? r.lastClaim.decision}</span><span className="block text-adm-muted">{ago(r.lastClaim.at, o.generatedAt)}</span></> : <span className="text-adm-muted">None</span>}
                      </Td>
                      <Td align="right">{manage(r, "row")}</Td>
                    </tr>
                    {r.stores.length > 0 && (
                      <tr data-testid="ivadmin-store-group">
                        <td colSpan={8} className="border-b border-adm-border bg-adm-workspace px-3 py-3">
                          <StoreList r={r} a={o.authorization} onEdit={(st) => onEditStore(r, st)} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
                {rows.length === 0 && <tr><Td colSpan={8} className="text-center text-adm-muted">No rooftop matches "{query}".</Td></tr>}
              </tbody>
            </AdminTable>
          </div>
        </>
      )}
    </AdminCard>
  );
}

function Toggle({ label, detail, checked, onChange, testId }: { label: string; detail: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-adm-border px-3 py-2.5">
      <input id={id} type="checkbox" role="switch" aria-checked={checked} checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId}
        className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[rgb(var(--adm-primary))]" />
      <span className="min-w-0">
        <span className="block text-[14px] font-semibold leading-[20px] text-adm-ink">{label}</span>
        <span className="block text-[13px] leading-[18px] text-adm-muted">{detail}</span>
      </span>
    </label>
  );
}

const ROOFTOP_LABEL: Record<keyof RooftopPatch, string> = {
  enabled: "Instant VIN", automatic_miss: "Automatic miss", autofilm: "AutoFilm", autofilm_rooftop_id: "AutoFilm rooftop id",
  monthly_cap: "Monthly pulls", daily_cap: "Daily pulls", per_employee_daily_cap: "Daily pulls per employee", approval_mode: "Approval",
  note: "Note", reason: "Reason",
};
const showRooftop = (k: keyof RooftopPatch, v: unknown): string =>
  typeof v === "boolean" ? (v ? "On" : "Off") : v === null || v === undefined || v === "" ? "None"
    : k === "approval_mode" ? (v === "approval_required" ? "Each pull approved" : "Automatic") : typeof v === "number" ? fmt(v) : String(v);

function RooftopEditor({ row, a, onClose, save }: { row: RooftopRow; a: PullAuthorization | null; onClose: () => void; save: (p: RooftopPatch) => Promise<string | null> }) {
  const [draft, setDraft] = useState<RooftopDraft>(() => rooftopDraftFrom(row));
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const { patch, errors, needsReason } = rooftopPatch(row, draft);
  const keys = Object.keys(patch) as Array<keyof RooftopPatch>;
  const problem = needsReason ? reasonProblem(reason) : reason.trim() ? reasonProblem(reason) : null;
  const disabled = pending || !keys.length || !!Object.keys(errors).length;
  const set = <K extends keyof RooftopDraft>(k: K) => (v: RooftopDraft[K]) => setDraft({ ...draft, [k]: v });
  const before = rooftopDraftFrom(row);
  const beforeValue = (k: keyof RooftopPatch): unknown => ({
    enabled: row.ledger?.enabled ?? null, automatic_miss: before.automaticMiss, autofilm: row.ledger?.autofilmEnabled ?? null,
    autofilm_rooftop_id: row.ledger?.autofilmRooftopId ?? null, monthly_cap: row.ledger?.monthlyCap ?? null, daily_cap: row.ledger?.dailyCap ?? null,
    per_employee_daily_cap: row.ledger?.perEmployeeDailyCap ?? null, approval_mode: row.ledger?.approvalMode ?? null, note: row.ledger?.note ?? null, reason: null,
  } as Record<string, unknown>)[k];

  const submit = async () => {
    setTouched(true);
    if (disabled || problem) return;
    setPending(true);
    setError(null);
    const err = await save(reason.trim() ? { ...patch, reason: reason.trim() } : patch);
    setPending(false);
    if (err) setError(err); else onClose();
  };

  return (
    <ConsoleDialog
      title={row.ledger ? "Manage rooftop" : "Activate rooftop"}
      subtitle={row.name}
      onClose={onClose}
      testId="ivadmin-rooftop-editor"
      className="max-w-[720px]"
      footer={
        <>
          <AdminButton onClick={onClose} disabled={pending} className={TOUCH}>Cancel</AdminButton>
          <AdminButton variant="primary" className={cn(TOUCH, "max-sm:flex-1")} onClick={submit} disabled={disabled} data-testid="ivadmin-rooftop-save">
            {pending ? "Saving..." : keys.length ? `Save ${keys.length} change${keys.length === 1 ? "" : "s"}` : "No changes"}
          </AdminButton>
        </>
      }
    >
      {!row.ledger && (
        <InlineNote tone={row.settings.enabled ? "warning" : "info"} title={row.settings.enabled ? "Settings say on, ledger says nothing" : "Not activated"}>
          {row.settings.enabled
            ? "This rooftop's settings say Instant VIN is on, but it has no ledger row, so it cannot buy a decode. Saving writes both, so they agree."
            : "This rooftop has no ledger row yet. Turning Instant VIN on writes its row and its settings together."}
        </InlineNote>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle label="Instant VIN" detail="This rooftop may buy NeoVIN decodes within its caps." checked={draft.enabled} onChange={set("enabled")} testId="ivadmin-rooftop-enabled" />
        <Toggle label="Automatic miss" detail="A VIN confirmed absent from inventory is decoded without asking." checked={draft.automaticMiss} onChange={set("automaticMiss")} testId="ivadmin-rooftop-miss" />
        <Toggle label="AutoFilm" detail="AutoFilm may buy decodes for this rooftop with its secret." checked={draft.autofilm} onChange={set("autofilm")} testId="ivadmin-rooftop-autofilm" />
        <TextField label="AutoFilm rooftop id" value={draft.autofilmRooftopId} onChange={set("autofilmRooftopId")} error={errors.autofilmRooftopId} mono placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" hint="AutoFilm calls must name this rooftop, or they are refused." />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-[13px] font-semibold leading-[18px] text-adm-ink">Pull approval</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["automatic", "approval_required"] as const).map((m) => (
            <label key={m} className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-adm-border px-3 py-2.5">
              <input type="radio" name={`${reasonId}-mode`} value={m} checked={draft.approvalMode === m} onChange={() => set("approvalMode")(m)} data-testid={`ivadmin-rooftop-mode-${m}`}
                className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[rgb(var(--adm-primary))]" />
              <span>
                <span className="block text-[14px] font-semibold leading-[20px] text-adm-ink">{m === "automatic" ? "Automatic" : "Each pull approved"}</span>
                <span className="block text-[13px] leading-[18px] text-adm-muted">{m === "automatic" ? "Pulls are bought within the caps." : "A pull is bought only after a platform admin approves that VIN, once, for a limited time."}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
        <TextField label="Monthly pulls" value={draft.monthlyCap} onChange={set("monthlyCap")} error={errors.monthlyCap} numeric hint={a ? `The lower of this and ${fmt(a.perTenantMonthlyCap)} applies.` : undefined} />
        <TextField label="Daily pulls" value={draft.dailyCap} onChange={set("dailyCap")} error={errors.dailyCap} numeric hint="0 refuses every pull." />
        <TextField label="Daily pulls per employee" value={draft.perEmployeeDailyCap} onChange={set("perEmployeeDailyCap")} error={errors.perEmployeeDailyCap} numeric hint="0 for no employee cap." />
      </div>
      <TextField label="Note" value={draft.note} onChange={set("note")} error={errors.note} hint="Kept on the rooftop's ledger row." />
      {keys.length > 0 && (
        <div className="rounded-md border border-adm-border bg-adm-workspace px-3 py-2.5" data-testid="ivadmin-rooftop-changes">
          <p className="mb-1.5 text-[13px] font-semibold text-adm-ink">Changes</p>
          <KeyValueList className="text-[13px]" rows={keys.map((k) => ({
            label: ROOFTOP_LABEL[k],
            value: <span className="tabular-nums [overflow-wrap:anywhere]">{showRooftop(k, beforeValue(k))} <span aria-hidden="true">→</span><span className="sr-only">to</span> <span className="font-semibold">{showRooftop(k, patch[k])}</span></span>,
          }))} />
          <p className="mt-2 text-[12px] leading-[16px] text-adm-muted">Only dealer_profiles.settings.instant_vin changes in the dealership's settings; every other key is kept.</p>
        </div>
      )}
      <ReasonField id={reasonId} label={needsReason ? "Why are paid pulls being turned on for this rooftop?" : "Reason"} mode={needsReason ? "required" : "optional"}
        value={reason} onChange={setReason} touched={touched} onBlur={() => setTouched(true)} problem={problem} />
      {error && <InlineNote tone="danger" title="Not saved">{error}</InlineNote>}
    </ConsoleDialog>
  );
}

function StoreList({ r, a, onEdit }: { r: RooftopRow; a: PullAuthorization | null; onEdit: (s: StoreRow) => void }) {
  if (!r.stores.length) return null;
  return (
    <div className="space-y-2" data-testid={`ivadmin-stores-${r.tenantId}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-[13px] font-semibold leading-[18px] text-adm-ink">
          Stores: {fmt(r.enabledStores)} of {fmt(r.activeStores)} active on
        </p>
        {r.storeRequired && <StatusChip tone="info">store_id required</StatusChip>}
        {!r.storeList.present && r.activeStores > 0 && <StatusChip tone="warning">No stores list</StatusChip>}
        {r.storeList.present && !r.storeList.valid && <StatusChip tone="danger">Stores list unreadable</StatusChip>}
      </div>
      {!r.storeList.present && r.activeStores > 0 && (
        <p className="text-[12px] leading-[16px] text-adm-muted">
          Until a store is saved here, every active store of this group may buy before the ledger. The first save writes the list with only the stores that are on.
        </p>
      )}
      <ul className="divide-y divide-adm-border overflow-hidden rounded-md border border-adm-border bg-adm-surface">
        {r.stores.map((st) => {
          const v = storeVerdict(st, r, a);
          const action = st.ledger ? "Manage" : st.status === "active" ? "Activate" : "View";
          const month = storeCapUse(st.spend.month, st.ledger?.monthlyCap ?? 0);
          const day = storeCapUse(st.spend.day, st.ledger?.dailyCap ?? 0);
          return (
            <li key={st.storeId} data-testid="ivadmin-store" data-store={st.storeId}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-3 py-2.5 lg:grid-cols-[minmax(0,1.5fr)_256px_minmax(0,1fr)_minmax(0,1fr)_104px] lg:items-center lg:gap-x-4">
              <div className="col-start-1 row-start-1 flex min-w-0 items-start gap-2.5">
                <Store className={cn(ICON.inline, "mt-px flex-shrink-0 text-adm-muted")} aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold leading-[20px] text-adm-ink [overflow-wrap:anywhere]">{st.name}</p>
                  <p className="text-[12px] leading-[16px] text-adm-muted">
                    {st.status === "active" ? "Active" : "Inactive"} · {st.listed === null ? "no stores list" : st.listed ? "in the stores list" : "not in the stores list"}
                  </p>
                </div>
              </div>
              <div className="col-start-2 row-start-1 self-start lg:col-start-5 lg:self-center">
                <AdminButton
                  variant="secondary"
                  className={cn(TOUCH, "whitespace-nowrap lg:w-full")}
                  data-testid={`ivadmin-store-manage-${st.storeId}`}
                  aria-label={`${action} store ${st.name}`}
                  onClick={() => onEdit(st)}
                >
                  {action}
                </AdminButton>
              </div>
              <div className="col-span-2 flex flex-wrap items-center gap-1.5 pl-[30px] lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:pl-0" title={v.detail}>
                <StatusChip tone={v.tone}>{v.label}</StatusChip>
                <StatusChip tone={st.ledger?.autofilmEnabled ? "success" : "neutral"}>AutoFilm {st.ledger?.autofilmEnabled ? "on" : "off"}</StatusChip>
              </div>
              <div className="col-span-2 grid grid-cols-2 gap-3 pl-[30px] lg:contents">
                <div className="min-w-0 space-y-1 lg:col-start-3 lg:row-start-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[12px] leading-[16px]"><span className="text-adm-muted">This month</span><span className="tabular-nums text-adm-ink">{month.label}</span></div>
                  <Bar percent={month.percent} tone={month.tone} />
                </div>
                <div className="min-w-0 space-y-1 lg:col-start-4 lg:row-start-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[12px] leading-[16px]"><span className="text-adm-muted">Today</span><span className="tabular-nums text-adm-ink">{day.label}</span></div>
                  <Bar percent={day.percent} tone={day.tone} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const STORE_LABEL: Record<StoreChange, string> = {
  enabled: "Instant VIN", autofilm: "AutoFilm", monthlyCap: "Monthly pulls", dailyCap: "Daily pulls", note: "Note", list: "Stores list",
};

function StoreEditor({ row, store, a, onClose, save }: {
  row: RooftopRow; store: StoreRow; a: PullAuthorization | null; onClose: () => void; save: (v: StoreSettings) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<StoreDraft>(() => storeDraftFrom(store));
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();
  const { value, changes, errors, needsNote } = storePatch(store, draft);
  const set = <K extends keyof StoreDraft>(k: K) => (v: StoreDraft[K]) => setDraft({ ...draft, [k]: v });
  const before = storeDraftFrom(store);
  const show = (k: StoreChange, side: "before" | "after"): string => {
    const d = side === "before" ? before : draft;
    if (k === "enabled") return side === "before" && !store.ledger ? "No row" : d.enabled ? "On" : "Off";
    if (k === "autofilm") return d.autofilm ? "On" : "Off";
    if (k === "monthlyCap" || k === "dailyCap") return Number(d[k]) > 0 ? fmt(Number(d[k])) : "No cap of its own";
    if (k === "note") return d.note.trim() || "None";
    return side === "before" ? (store.listed === null ? "No list" : store.listed ? "Listed" : "Not listed") : draft.enabled ? "Listed" : "Not listed";
  };
  // A missing note is shown when Save is pressed; any other problem keeps Save off.
  const disabled = pending || !changes.length || Object.keys(errors).some((k) => k !== "note");

  const submit = async () => {
    setTouched(true);
    if (!value) return;
    setPending(true);
    setError(null);
    const err = await save(value);
    setPending(false);
    if (err) setError(err); else onClose();
  };

  return (
    <ConsoleDialog
      title={store.ledger ? "Manage store" : "Activate store"}
      subtitle={`${store.name} · ${row.name}`}
      onClose={onClose}
      testId="ivadmin-store-editor"
      className="max-w-[640px]"
      footer={
        <>
          <AdminButton onClick={onClose} disabled={pending} className={TOUCH}>Cancel</AdminButton>
          <AdminButton variant="primary" className={cn(TOUCH, "max-sm:flex-1")} onClick={submit} disabled={disabled} data-testid="ivadmin-store-save">
            {pending ? "Saving..." : changes.length ? `Save ${changes.length} change${changes.length === 1 ? "" : "s"}` : "No changes"}
          </AdminButton>
        </>
      }
    >
      {store.status !== "active" && (
        <InlineNote tone="warning" title="Inactive store">An inactive store cannot be turned on. It can be switched off, and its caps and note changed.</InlineNote>
      )}
      {!row.storeList.present && (
        <InlineNote tone="warning" title="This group has no stores list yet">
          Today every active store of {row.name} may buy before the ledger. Saving writes the list with only the stores that are on, so every other store of the group stops buying.
        </InlineNote>
      )}
      {row.storeRequired && (
        <p className="text-[13px] leading-[18px] text-adm-muted">
          {row.name} has {fmt(row.activeStores)} active stores, so every lookup must name its store (store_id), AutoFilm's included.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle label="Instant VIN" detail="This store may buy NeoVIN decodes within its caps and its group's." checked={draft.enabled} onChange={set("enabled")} testId="ivadmin-store-enabled" />
        <Toggle label="AutoFilm" detail="AutoFilm may buy decodes for this store (the group's AutoFilm switch must be on too)." checked={draft.autofilm} onChange={set("autofilm")} testId="ivadmin-store-autofilm" />
      </div>
      {errors.enabled && <p className="text-[13px] text-adm-danger">{errors.enabled}</p>}
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <TextField label="Monthly pulls for this store" value={draft.monthlyCap} onChange={set("monthlyCap")} error={errors.monthlyCap} numeric
          hint={`0 for no cap of its own. The group's ${row.spend.monthCap !== null ? fmt(row.spend.monthCap) : "monthly cap"} still applies.`} />
        <TextField label="Daily pulls for this store" value={draft.dailyCap} onChange={set("dailyCap")} error={errors.dailyCap} numeric
          hint={`0 for no cap of its own. The group's ${row.ledger ? fmt(row.ledger.dailyCap) : "daily cap"} still applies.`} />
      </div>
      <ReasonField id={noteId} label={needsNote ? "Why are paid pulls being turned on for this store?" : "Note"} mode={needsNote ? "required" : "optional"}
        value={draft.note} onChange={set("note")} touched={touched} onBlur={() => setTouched(true)} problem={errors.note ?? null} />
      {changes.length > 0 && (
        <div className="rounded-md border border-adm-border bg-adm-workspace px-3 py-2.5" data-testid="ivadmin-store-changes">
          <p className="mb-1.5 text-[13px] font-semibold text-adm-ink">Changes</p>
          <KeyValueList className="text-[13px]" rows={changes.map((k) => ({
            label: STORE_LABEL[k],
            value: <span className="tabular-nums [overflow-wrap:anywhere]">{show(k, "before")} <span aria-hidden="true">→</span><span className="sr-only">to</span> <span className="font-semibold">{show(k, "after")}</span></span>,
          }))} />
          <p className="mt-2 text-[12px] leading-[16px] text-adm-muted">The store's ledger row and dealer_profiles.settings.instant_vin.stores are written together; every other settings key is kept.</p>
        </div>
      )}
      {a && (a.emergencyStop || !a.enabled) && <InlineNote tone="info" title="Pulls are held globally">This store's switch is saved, but nothing is bought until pull authorization is on.</InlineNote>}
      {error && <InlineNote tone="danger" title="Not saved">{error}</InlineNote>}
    </ConsoleDialog>
  );
}

const APPROVAL_TONE: Record<Approval["state"], Tone> = { open: "success", consumed: "info", revoked: "neutral", expired: "neutral" };
const APPROVAL_LABEL: Record<Approval["state"], string> = { open: "Open", consumed: "Used", revoked: "Revoked", expired: "Expired" };

function ApprovalsCard({ o, onApprove, onAsk, revoke }: {
  o: InstantVinAdminOverview; onApprove: (v: { tenantId: string; vin: string }) => void; onAsk: Ask; revoke: (id: number, reason: string | null) => Promise<string | null>;
}) {
  const modes = o.rooftops.filter((r) => r.ledger?.approvalMode === "approval_required").length;
  const first = o.rooftops.find((r) => r.ledger?.approvalMode === "approval_required") ?? o.rooftops.find((r) => r.ledger);
  return (
    <AdminCard
      headerClassName="max-sm:flex-col max-sm:items-stretch"
      title="Pull approvals"
      description={`For rooftops set to approve each pull (${fmt(modes)} now). An approval is for one rooftop and one VIN, lasts up to ${fmt(INSTANT_VIN_LIMITS.approvalMaxMinutes / 60)} hours and is used by one purchase. A pull the provider gate refused before sending gives it back.`}
      action={first ? <AdminButton variant="primary" className={TOUCH} data-testid="ivadmin-approve-new" onClick={() => onApprove({ tenantId: first.tenantId, vin: "" })}>Approve a pull</AdminButton> : undefined}
    >
      <div className="space-y-4" data-testid="ivadmin-approvals">
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-adm-ink">Waiting for approval, last 24 hours</p>
          {o.approvalRequests.length === 0 ? <p className="text-[13px] text-adm-muted">Nothing is waiting.</p> : (
            <ul className="divide-y divide-adm-border">
              {o.approvalRequests.map((q) => (
                <li key={`${q.tenantId}-${q.vin}`} className="flex items-center justify-between gap-3 py-2.5 max-sm:flex-col max-sm:items-stretch">
                  <div className="min-w-0">
                    <p className="font-mono text-[13px] text-adm-ink">{q.vin}</p>
                    <p className="text-[13px] text-adm-muted">{q.tenantName ?? "Unknown rooftop"} · {fmt(q.attempts)} attempt{q.attempts === 1 ? "" : "s"} · {ago(q.lastAt, o.generatedAt)}</p>
                  </div>
                  {q.openApproval ? <StatusChip tone="success">Approved</StatusChip> : (
                    <AdminButton variant="primary" className={TOUCH} data-testid={`ivadmin-approve-${q.vin}`} onClick={() => onApprove({ tenantId: q.tenantId, vin: q.vin })}>Approve</AdminButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-adm-ink">Approvals, open and last 24 hours</p>
          {o.approvals.length === 0 ? <p className="text-[13px] text-adm-muted">No approval yet.</p> : (
            <ul className="divide-y divide-adm-border">
              {o.approvals.map((ap) => (
                <li key={ap.id} className="flex items-center justify-between gap-3 py-2.5 max-sm:flex-col max-sm:items-stretch">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2"><span className="font-mono text-[13px] text-adm-ink">{ap.vin}</span><StatusChip tone={APPROVAL_TONE[ap.state]}>{APPROVAL_LABEL[ap.state]}</StatusChip></p>
                    <p className="text-[13px] text-adm-muted [overflow-wrap:anywhere]">
                      {ap.tenantName ?? "Unknown rooftop"} · {ap.state === "open" ? `expires ${ago(ap.expiresAt, o.generatedAt)}` : ap.state === "consumed" ? `used ${ago(ap.consumedAt, o.generatedAt)}` : ap.state === "revoked" ? `revoked ${ago(ap.revokedAt, o.generatedAt)}` : `expired ${ago(ap.expiresAt, o.generatedAt)}`}
                      {ap.note ? ` · ${ap.note}` : ""}
                    </p>
                  </div>
                  {ap.state === "open" && (
                    <AdminButton
                      variant="secondary"
                      className={TOUCH}
                      data-testid={`ivadmin-revoke-${ap.id}`}
                      onClick={() => onAsk({
                        title: "Revoke this approval",
                        subtitle: `${ap.vin} · ${ap.tenantName ?? "Unknown rooftop"}`,
                        body: <p>The next attempt for this VIN at this rooftop is refused again until someone approves it.</p>,
                        confirmLabel: "Revoke",
                        tone: "danger",
                        reason: "optional",
                        onConfirm: (reason) => revoke(ap.id, reason || null),
                      })}
                    >
                      Revoke
                    </AdminButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </AdminCard>
  );
}

function ApproveDialog({ o, initial, onClose, approve }: {
  o: InstantVinAdminOverview; initial: { tenantId: string; vin: string }; onClose: () => void; approve: (tenantId: string, vin: string, minutes: number, note: string | null) => Promise<string | null>;
}) {
  const choices = o.rooftops.filter((r) => r.ledger);
  const [tenantId, setTenantId] = useState(initial.tenantId);
  const [vin, setVin] = useState(initial.vin);
  const [mins, setMins] = useState("30");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();
  const errors = approvalProblems(vin, mins, note);
  const target = choices.find((r) => r.tenantId === tenantId);
  const shown: Record<string, string | undefined> = touched ? errors : { ...errors, vin: vin ? errors.vin : undefined };
  const blocked = pending || !target || !!Object.keys(errors).length;
  const submit = async () => {
    setTouched(true);
    if (blocked) return;
    setPending(true);
    setError(null);
    const err = await approve(tenantId, normalizeVin(vin), Number(mins.trim()), note.trim() || null);
    setPending(false);
    if (err) setError(err); else onClose();
  };
  return (
    <ConsoleDialog
      title="Approve one pull"
      subtitle="One rooftop, one VIN, one purchase. Audited."
      onClose={onClose}
      testId="ivadmin-approve-dialog"
      footer={
        <>
          <AdminButton onClick={onClose} disabled={pending} className={TOUCH}>Cancel</AdminButton>
          <AdminButton variant="primary" className={cn(TOUCH, "max-sm:flex-1")} onClick={submit} disabled={blocked} data-testid="ivadmin-approve-save">{pending ? "Saving..." : "Approve"}</AdminButton>
        </>
      }
    >
      <div className="space-y-1">
        <label htmlFor={selectId} className="block text-[13px] font-semibold leading-[18px] text-adm-ink">Rooftop</label>
        <select id={selectId} value={tenantId} onChange={(e) => setTenantId(e.target.value)} className="h-10 w-full rounded-md border border-adm-border bg-adm-surface px-3 text-[14px] text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary max-sm:h-11 [@media(pointer:coarse)]:h-11">
          {choices.map((r) => <option key={r.tenantId} value={r.tenantId}>{r.name}</option>)}
        </select>
        <p className="text-[12px] leading-[16px] text-adm-muted">
          {target?.ledger?.approvalMode === "approval_required" ? "This rooftop approves each pull." : "This rooftop buys automatically; an approval changes nothing until it is set to approve each pull."}
        </p>
      </div>
      <TextField label="VIN" value={vin} onChange={(v) => setVin(v.toUpperCase())} error={shown.vin} mono placeholder="17 characters" />
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <TextField label="Valid for (minutes)" value={mins} onChange={setMins} error={shown.minutes} numeric hint={`1 to ${fmt(INSTANT_VIN_LIMITS.approvalMaxMinutes)}.`} />
        <TextField label="Note" value={note} onChange={setNote} error={shown.note} hint="Optional, kept in the audit log." />
      </div>
      {error && <InlineNote tone="danger" title="Not saved">{error}</InlineNote>}
    </ConsoleDialog>
  );
}

function ReconcileCard({ run, onAsk }: { run: (apply: boolean) => Promise<AdminResult<ReconcileReport>>; onAsk: Ask }) {
  const [report, setReport] = useState<ReconcileReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const dry = async () => {
    setPending(true);
    setError(null);
    const r = await run(false);
    setPending(false);
    if (r.ok) setReport(r.value); else setError(failureText(r));
  };
  const apply = () => onAsk({
    title: "Apply the reconciliation",
    body: (
      <ul className="list-disc space-y-1.5 pl-5">
        <li>Every claim still pending past the timeout is settled as a possible charge: it keeps counting toward the caps and is never retried blindly.</li>
        <li>Nothing else changes. Claims without a provider event and events without a claim are listed for follow-up.</li>
        <li>One audit row records the settlement.</li>
      </ul>
    ),
    confirmLabel: "Apply",
    reason: "none",
    onConfirm: async () => {
      const r = await run(true);
      if (r.ok) { setReport(r.value); return null; }
      return failureText(r);
    },
  });
  const t = report?.totals;
  return (
    <AdminCard
      title="Reconciliation"
      description="Compares the claim ledger with the live per-pull ledger and the shared provider call ledger. A dry run changes nothing."
      action={<StatusChip tone={report ? (report.applied ? "success" : "info") : "neutral"}>{report ? (report.applied ? "Applied" : "Dry run") : "Not run"}</StatusChip>}
    >
      <div className="space-y-4" data-testid="ivadmin-reconcile">
        <div className="flex flex-wrap gap-2">
          <AdminButton className={TOUCH} onClick={() => void dry()} disabled={pending} data-testid="ivadmin-reconcile-dry"><Scale className={ICON.button} aria-hidden="true" />{pending ? "Checking..." : "Run dry run"}</AdminButton>
          <AdminButton variant="primary" className={TOUCH} onClick={apply} disabled={!report || report.stale.count === 0} data-testid="ivadmin-reconcile-apply">
            Settle {report ? fmt(report.stale.count) : ""} stale claim{report?.stale.count === 1 ? "" : "s"}
          </AdminButton>
        </div>
        {error && <InlineNote tone="danger" title="Could not reconcile">{error}</InlineNote>}
        {report && t && (
          <>
            <KeyValueList
              className="text-[13px]"
              rows={[
                { label: "Month, each pull once", value: <span className="tabular-nums">{fmt(t.month.total)} of {fmt(t.month.cap)} = {fmt(t.month.claims)} claims + {fmt(t.month.legacyUnlinked)} live-gate pulls</span> },
                { label: "Live ledger rows", value: <span className="tabular-nums">{fmt(t.month.legacyRows)} = {fmt(t.month.legacyLinked)} written by claims + {fmt(t.month.legacyUnlinked)} by the live gate</span> },
                { label: "Provider events", value: t.month.providerEvents === null ? <span className="text-adm-muted">Ledger not available</span> : <span className="tabular-nums">{fmt(t.month.providerEvents)} from instant-vin this month</span> },
                { label: "Today", value: <span className="tabular-nums">{fmt(t.day.total)} of {fmt(t.day.cap)}</span> },
                { label: "Stale pending", value: report.stale.count ? <span className="font-semibold text-adm-warning">{fmt(report.stale.count)} past {fmt(report.pendingTimeoutSeconds ?? 0)} s</span> : <span className="text-adm-muted">None</span> },
                ...(report.applied ? [{ label: "Settled now", value: <span className="tabular-nums">{fmt(report.settled)} as possible charges</span> }] : []),
                { label: "Claims without an event", value: report.claimsWithoutEvent.count ? <span className="text-adm-warning">{fmt(report.claimsWithoutEvent.count)}</span> : <span className="text-adm-muted">None</span> },
                { label: "Events without a claim", value: report.eventsWithoutClaim === null ? <span className="text-adm-muted">Ledger not available</span> : report.eventsWithoutClaim.count ? <span className="text-adm-warning">{fmt(report.eventsWithoutClaim.count)}</span> : <span className="text-adm-muted">None</span> },
                { label: "Rooftops over a cap", value: report.rooftops.some((r) => r.overCap) ? <span className="font-semibold text-adm-danger">{report.rooftops.filter((r) => r.overCap).map((r) => r.name ?? r.tenantId).join(", ")}</span> : <span className="text-adm-muted">None</span> },
              ]}
            />
            {(report.claimsWithoutEvent.count > 0 || (report.eventsWithoutClaim?.count ?? 0) > 0) && (
              <ul className="space-y-1 text-[12px] leading-[18px] text-adm-muted">
                {report.claimsWithoutEvent.claims.slice(0, 5).map((c) => <li key={`c${c.claimId}`} className="[overflow-wrap:anywhere]">Claim {c.claimId}: <span className="font-mono">{c.vin}</span>, {STATUS_LABEL[c.status] ?? c.status}, no provider event</li>)}
                {(report.eventsWithoutClaim?.events ?? []).slice(0, 5).map((e) => <li key={`e${e.eventId}`} className="[overflow-wrap:anywhere]">Event {e.eventId}: <span className="font-mono">{e.vin ?? "no VIN"}</span>, {PROVIDER_OUTCOME[e.outcome] ?? e.outcome}{e.legacyPullId !== null ? `, matches live-gate pull ${e.legacyPullId}` : ", no claim or pull"}</li>)}
              </ul>
            )}
            <p className="text-[12px] leading-[18px] text-adm-muted">Generated {when(report.generatedAt)}.</p>
          </>
        )}
      </div>
    </AdminCard>
  );
}

function RecentClaimsCard({ o }: { o: InstantVinAdminOverview }) {
  return (
    <AdminCard flush title="Recent claims" description="The 25 most recent decisions. Only authorized claims reach NeoVIN; the rest were refused before any request.">
      {o.recentClaims.length === 0 ? (
        <div className="px-5 pb-5 sm:px-6"><EmptyState compact title="No claim yet" detail="No Instant VIN decode has been asked for." /></div>
      ) : (
        <AdminTable caption="Recent Instant VIN claims" inset minWidth={900}>
          <thead>
            <tr><Th>When</Th><Th>Rooftop</Th><Th>VIN</Th><Th>From</Th><Th>Decision</Th><Th>Outcome</Th><Th align="right">HTTP</Th><Th align="right">Latency</Th></tr>
          </thead>
          <tbody>
            {o.recentClaims.map((c) => (
              <tr key={c.id}>
                <Td className="whitespace-nowrap text-[13px]">{when(c.at)}</Td>
                <Td>{c.tenantName ?? <span className="text-adm-muted">Unknown</span>}</Td>
                <Td className="font-mono text-[12px]">{c.vin}</Td>
                <Td>{c.requestedVia === "sister_app" ? "AutoFilm" : "AutoLabels"}</Td>
                <Td><StatusChip tone={decisionTone(c.decision)}>{DECISION_LABEL[c.decision] ?? c.decision}</StatusChip></Td>
                <Td>
                  {c.decision === "authorized"
                    ? <StatusChip tone={statusTone(c.status)}>{STATUS_LABEL[c.status] ?? c.status}</StatusChip>
                    : <span className="text-[13px] text-adm-muted">Not requested</span>}
                  {c.settledBy && c.settledBy !== "provider" && <span className="mt-0.5 block text-[12px] text-adm-muted">by {c.settledBy}</span>}
                </Td>
                <Td align="right">{c.httpStatus ?? <span className="text-adm-muted">None</span>}</Td>
                <Td align="right">{c.latencyMs === null ? <span className="text-adm-muted">None</span> : `${fmt(c.latencyMs)} ms`}</Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      )}
    </AdminCard>
  );
}
