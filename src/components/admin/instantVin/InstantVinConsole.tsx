import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, Ban, CalendarDays, Gauge, OctagonAlert, RefreshCw, ShieldCheck, ShieldOff, Timer } from "lucide-react";
import {
  AdminButton, AdminCard, AdminTable, EmptyState, ICON, InlineNote, KeyValueList, SkeletonBlock, StatTile, StatusChip, Td, Th,
  type StatAccent,
} from "@/components/admin/v2/primitives";
import { Switch } from "@/components/ui/switch";
import { INSTANT_STICKER_FLAGS, INSTANT_STICKER_FLAG_LABEL, type InstantStickerFlagKey } from "@/lib/instantSticker/flags";
import {
  DECODE_TIMEOUT_MS, INSTANT_VIN_ADMIN_MIGRATION, INSTANT_VIN_ENV_SWITCHES, INSTANT_VIN_LEDGER_MIGRATION, INSTANT_VIN_LIMITS, OUTCOME_LABEL,
  budgetDraftFrom, budgetPatch, capUse, datasetHealth, hostOf, latencyVerdict, outcomeTone, providerVerdict, pullState,
  type AdminResult, type AdminRpc, type AuthorizationPatch, type BudgetDraft, type DatasetHealth, type HealthWindow,
  type InstantVinAdminOverview, type PullAuthorization, type RooftopRow, type Tone, type Verdict,
} from "@/lib/instantVinAdmin";
import { cn } from "@/lib/utils";
import { ConfirmChange, DANGER_FILLED, type ConfirmRequest } from "./ConfirmChange";
import { useInstantVinAdmin } from "./useInstantVinAdmin";

// Instant VIN Super Admin console. Platform admins only: the route gate and
// the page check come first, and every function behind this screen checks
// the admin role again and writes an audit row. Each write goes through a
// confirmation; stopping pulls, releasing the stop and switching pull
// authorization need a reason the server also requires.

const fmt = (n: number) => n.toLocaleString("en-US");
const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "Never";
const ago = (iso: string | null, now: string | null): string => {
  if (!iso) return "Never";
  const ms = (now ? Date.parse(now) : Date.now()) - Date.parse(iso);
  if (!Number.isFinite(ms)) return when(iso);
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 48) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
const failureText = <T,>(r: AdminResult<T>): string | null =>
  r.ok ? null : r.failure.kind === "invalid" || r.failure.kind === "failed" ? r.failure.message
    : r.failure.kind === "forbidden" ? "Only platform administrators can change this." : `The admin controls are not installed (migration ${INSTANT_VIN_ADMIN_MIGRATION} pending).`;

const ACCENT: Record<Tone, StatAccent> = { success: "green", danger: "red", warning: "purple", neutral: "blue", info: "blue" };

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
  const { state, busy, reload, update, rooftop } = useInstantVinAdmin(rpc);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const datasets = useMemo(() => datasetHealth(manifest), [manifest]);
  const overview = state.status === "ready" ? state.overview : null;

  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  useEffect(() => {
    statusRef.current?.(overview ? pullState(overview.authorization) : null);
  }, [overview]);

  const patch = (p: AuthorizationPatch) => update(p).then(failureText);

  return (
    <div className="space-y-5" data-testid="ivadmin-console" aria-busy={busy || state.status === "loading"}>
      {fixture && (
        <InlineNote tone="warning" title="Sample data">
          Rooftops, pulls, provider health and latency on this screen are made up. Template coverage and reference datasets are read from this build.
        </InlineNote>
      )}

      {state.status === "loading" && (
        <div className="space-y-5" aria-label="Loading Instant VIN controls">
          <SkeletonBlock className="h-[88px] w-full" />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <SkeletonBlock key={i} className="h-[80px]" />)}
          </div>
          <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
            {[0, 1].map((i) => <SkeletonBlock key={i} className="h-[280px]" />)}
          </div>
        </div>
      )}

      {state.status === "not_installed" && (
        <div data-testid="ivadmin-not-installed" className="space-y-3">
          <InlineNote tone="warning" title="Controls not installed (migration pending)">
            The Super Admin functions are not in this database yet. Apply {INSTANT_VIN_LEDGER_MIGRATION} (pull ledger v2) and then {INSTANT_VIN_ADMIN_MIGRATION} (admin controls) to manage Instant VIN here. Until then nothing on this screen can change a switch, a budget or a rooftop.
          </InlineNote>
        </div>
      )}

      {state.status === "forbidden" && (
        <InlineNote tone="danger" title="Platform administrators only">
          The server refused this account. Instant VIN controls are limited to platform administrators.
        </InlineNote>
      )}

      {state.status === "failed" && (
        <InlineNote tone="danger" title="Could not load Instant VIN controls" action={<AdminButton size="sm" onClick={() => void reload()}><RefreshCw className={ICON.button} aria-hidden="true" />Retry</AdminButton>}>
          {state.message} Nothing is shown rather than a guess.
        </InlineNote>
      )}

      {overview && (
        <>
          <EmergencyCard a={overview.authorization} onAsk={setConfirm} patch={patch} />
          <Tiles o={overview} />
          <div className="grid gap-5 xl:grid-cols-2 xl:items-start [&>*]:min-w-0">
            <ActivationCard o={overview} onAsk={setConfirm} patch={patch} />
            <div className="space-y-5">
              <BudgetsCard o={overview} onAsk={setConfirm} patch={patch} />
              <LatencyCard o={overview} drawing={drawing} />
            </div>
            <ProviderHealthCard o={overview} />
            <DatasetsCard datasets={datasets} />
          </div>
          <RooftopsCard o={overview} onAsk={setConfirm} set={(c) => rooftop(c).then(failureText)} />
          <RecentPullsCard o={overview} />
        </>
      )}

      {!overview && state.status !== "loading" && (
        <div className="grid gap-5 xl:grid-cols-2 xl:items-start [&>*]:min-w-0">
          <EnvironmentCard />
          <DatasetsCard datasets={datasets} />
        </div>
      )}

      {children}
      <ConfirmChange request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

type Ask = (r: ConfirmRequest) => void;
type Patch = (p: AuthorizationPatch) => Promise<string | null>;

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
            {a.emergencyNote && <p className="mt-2 text-[14px] leading-[20px] text-adm-ink"><span className="font-semibold">Reason given:</span> {a.emergencyNote}</p>}
            <p className="mt-1 text-[12px] leading-[18px] text-adm-muted">Since {when(a.updatedAt)}</p>
          </div>
          <AdminButton
            variant="secondary"
            className="max-sm:w-full"
            onClick={() => onAsk({
              title: "Release the emergency stop",
              body: <p>Pulls stay refused until pull authorization is turned on. You can turn it on here in the same change, or later from Activation.</p>,
              confirmLabel: "Release stop",
              reason: "required",
              reasonLabel: "Why is it safe to release?",
              option: "Also turn pull authorization back on now",
              onConfirm: (reason, reopen) => patch(reopen ? { emergency_stop: false, enabled: true, reason } : { emergency_stop: false, reason }),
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
          <p className="mt-0.5 text-[13px] leading-[18px] text-adm-muted">Refuses every NeoVIN pull from the next request, for every rooftop and both products. A reason is required and kept in the audit log.</p>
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
                <li>Pull authorization is switched off too, because the original pull check reads only that switch.</li>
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
  const month = capUse(o.pulls.month, a ? a.monthlyPullCap : 0);
  const day = capUse(o.pulls.day, a ? a.dailyPullCap : null);
  const provider = providerVerdict(o.health.day);
  const latency = o.health.day.latency;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="ivadmin-tiles">
      <StatTile icon={a?.enabled && !a.emergencyStop ? ShieldCheck : ShieldOff} accent={ACCENT[state.tone]} label="Pull authorization" value={state.label} hint={a?.updatedAt ? `Changed ${ago(a.updatedAt, o.generatedAt)}` : "Never changed"} />
      <StatTile icon={CalendarDays} accent={ACCENT[month.tone]} label="Pulls this month" value={fmt(o.pulls.month)} hint={a ? `of ${fmt(a.monthlyPullCap)} since ${o.window.monthStart ? new Date(o.window.monthStart).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "the 1st"}` : "No cap row"} />
      <StatTile icon={Activity} accent={ACCENT[provider.tone]} label="NeoVIN, last 24 h" value={provider.label} hint={`${fmt(o.health.day.total)} pulls`} />
      <StatTile icon={Timer} accent={ACCENT[latencyVerdict(o.health.day).tone]} label="Decode p95, last 24 h" value={latency.p95 === null ? "Not measured" : `${fmt(latency.p95)} ms`} hint={latency.p50 === null ? "No latency recorded" : `p50 ${fmt(latency.p50)} ms · ${day.label} today`} />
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

function ActivationCard({ o, onAsk, patch }: { o: InstantVinAdminOverview; onAsk: Ask; patch: Patch }) {
  const a = o.authorization;
  const state = pullState(a);
  const lastPull = o.recentPulls[0]?.at ?? null;
  const flags = Object.keys(INSTANT_STICKER_FLAGS) as InstantStickerFlagKey[];
  const toggleProduct = (key: "product_autolabels" | "product_autofilm", label: string, on: boolean) => onAsk({
    title: `${on ? "Turn off" : "Turn on"} ${label} pulls`,
    body: <p>{on ? `New pulls requested from ${label} are refused. ` : `${label} may request pulls again, within the budgets. `}Read by the v2 pull check; the original v1 check does not distinguish products.</p>,
    confirmLabel: on ? `Turn off ${label}` : `Turn on ${label}`,
    tone: on ? "danger" : "primary",
    reason: "optional",
    onConfirm: (reason) => {
      const change: AuthorizationPatch = key === "product_autolabels" ? { product_autolabels: !on } : { product_autofilm: !on };
      return patch(reason ? { ...change, reason } : change);
    },
  });
  return (
    <AdminCard title="Activation" description="What has to be on, in order, before a NeoVIN pull is requested.">
      <ul className="divide-y divide-adm-border">
        <Row title="1. Function environment" detail={`INSTANT_VIN_MASTER must be "on" in the edge function. Not readable from the browser.${lastPull ? ` A pull was recorded ${ago(lastPull, o.generatedAt)}, so it was on then.` : ""}`}>
          <StatusChip tone="neutral">Set in the function</StatusChip>
        </Row>
        <Row title="2. Pull authorization" detail={state.detail}>
          <StatusChip tone={state.tone}>{state.label}</StatusChip>
          {a && !a.emergencyStop && (
            <AdminButton
              size="sm"
              variant={a.enabled ? "danger" : "primary"}
              data-testid="ivadmin-toggle-enabled"
              onClick={() => onAsk({
                title: a.enabled ? "Turn pull authorization off" : "Turn pull authorization on",
                body: a.enabled
                  ? <p>No new NeoVIN pull is authorized for any rooftop until it is turned back on. For an incident, use the emergency shutoff instead.</p>
                  : <p>Pulls become possible for rooftops that are on, within the budgets below. Each pull is a paid NeoVIN decode.</p>,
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
            <Row key={key} title={`3. Product: ${label}`} detail={key === "product_autolabels" ? "Signed-in AutoLabels members scanning a VIN." : "AutoFilm calls presenting the lookup secret, for rooftops allowed below."}>
              <StatusChip tone={on ? "success" : "neutral"}>{on ? "On" : "Off"}</StatusChip>
              <AdminButton size="sm" variant={on ? "secondary" : "primary"} onClick={() => toggleProduct(key, label, on)} data-testid={`ivadmin-toggle-${key}`}>{on ? "Turn off" : "Turn on"}</AdminButton>
            </Row>
          );
        })}
        <Row title="4. Rooftop" detail="Each rooftop's own switches, in the rooftop table below." />
        <Row title="Pull ledger" detail={o.functions.authorizePullV2 ? "v2 is installed: outcomes, latency, duplicate and daily checks are recorded." : `v2 (${INSTANT_VIN_LEDGER_MIGRATION}) is not installed: the edge uses v1, which checks only pull authorization and the monthly caps.`}>
          <StatusChip tone={o.functions.authorizePullV1 ? "success" : "danger"}>v1 {o.functions.authorizePullV1 ? "installed" : "missing"}</StatusChip>
          <StatusChip tone={o.functions.authorizePullV2 ? "success" : "warning"}>v2 {o.functions.authorizePullV2 ? "installed" : "not installed"}</StatusChip>
        </Row>
        <Row title="Other function switches" detail={INSTANT_VIN_ENV_SWITCHES.filter((s) => s.name !== "INSTANT_VIN_MASTER").map((s) => s.name).join(", ") + ". Set in the function, not readable here."} />
        {flags.map((key) => (
          <Row key={key} title={`App screen: ${INSTANT_STICKER_FLAG_LABEL[key].label}`} detail={INSTANT_STICKER_FLAG_LABEL[key].detail}>
            <StatusChip tone={INSTANT_STICKER_FLAGS[key] ? "success" : "neutral"}>{INSTANT_STICKER_FLAGS[key] ? "On" : "Off"}</StatusChip>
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
  perTenantDailyCap: "Daily pulls per rooftop",
  duplicateWindowMinutes: "Duplicate window (minutes)",
  note: "Owner note",
};
const PATCH_LABEL: Record<string, keyof BudgetDraft> = {
  monthly_pull_cap: "monthlyPullCap",
  per_tenant_monthly_cap: "perTenantMonthlyCap",
  daily_pull_cap: "dailyPullCap",
  per_tenant_daily_cap: "perTenantDailyCap",
  duplicate_window_minutes: "duplicateWindowMinutes",
  note: "note",
};

function BudgetField({ name, draft, setDraft, errors, hint }: { name: keyof BudgetDraft; draft: BudgetDraft; setDraft: (d: BudgetDraft) => void; errors: Record<string, string>; hint?: string }) {
  const id = useId();
  const err = errors[name];
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[13px] font-semibold leading-[18px] text-adm-ink">{FIELD_LABEL[name]}</label>
      <input
        id={id}
        inputMode={name === "note" ? "text" : "numeric"}
        value={draft[name]}
        onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
        placeholder={name === "dailyPullCap" || name === "perTenantDailyCap" ? "No daily cap" : undefined}
        aria-invalid={!!err}
        aria-describedby={`${id}-hint`}
        className={cn("h-10 w-full rounded-md border bg-adm-surface px-3 text-[14px] text-adm-ink tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary max-sm:h-11", err ? "border-adm-danger" : "border-adm-border")}
      />
      <p id={`${id}-hint`} className={cn("text-[12px] leading-[16px]", err ? "text-adm-danger" : "text-adm-muted")}>{err ?? hint ?? "\u00a0"}</p>
    </div>
  );
}

function BudgetsCard({ o, onAsk, patch }: { o: InstantVinAdminOverview; onAsk: Ask; patch: Patch }) {
  const a = o.authorization;
  const [draft, setDraft] = useState<BudgetDraft | null>(a ? budgetDraftFrom(a) : null);
  useEffect(() => { setDraft(a ? budgetDraftFrom(a) : null); }, [a]);
  if (!a || !draft) {
    return <AdminCard title="Budgets"><EmptyState compact title="No authorization row" detail="instant_vin_authorization has no row, so there is no budget to show and every pull is refused." /></AdminCard>;
  }
  const { patch: changes, errors } = budgetPatch(a, draft);
  const keys = Object.keys(changes);
  const month = capUse(o.pulls.month, a.monthlyPullCap);
  const day = capUse(o.pulls.day, a.dailyPullCap);
  const show = (k: string, v: unknown) => (v === null || v === "" ? (k.includes("daily") ? "No cap" : "None") : typeof v === "number" ? fmt(v) : String(v));
  const before: Record<string, unknown> = {
    monthly_pull_cap: a.monthlyPullCap, per_tenant_monthly_cap: a.perTenantMonthlyCap, daily_pull_cap: a.dailyPullCap,
    per_tenant_daily_cap: a.perTenantDailyCap, duplicate_window_minutes: a.duplicateWindowMinutes, note: a.note,
  };
  return (
    <AdminCard title="Budgets" description={`Every authorized pull counts, whatever its outcome. Month and day follow the database clock (${o.window.timezone ?? "time zone unknown"}).`}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[13px] leading-[18px]"><span className="font-semibold text-adm-ink">This month</span><span className="tabular-nums text-adm-muted">{month.label}</span></div>
            <Bar percent={month.percent} tone={month.tone} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[13px] leading-[18px]"><span className="font-semibold text-adm-ink">Today</span><span className="tabular-nums text-adm-muted">{day.label}</span></div>
            <Bar percent={day.percent} tone={day.tone} />
          </div>
        </div>
        <p className="text-[12px] leading-[18px] text-adm-muted">AutoLabels {fmt(o.pulls.monthByProduct.autolabels)} · AutoFilm {fmt(o.pulls.monthByProduct.autofilm)} this month. Daily caps and the duplicate window are enforced by the v2 pull check.</p>
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <BudgetField name="monthlyPullCap" draft={draft} setDraft={setDraft} errors={errors} hint={`Up to ${fmt(INSTANT_VIN_LIMITS.maxCap)}.`} />
          <BudgetField name="perTenantMonthlyCap" draft={draft} setDraft={setDraft} errors={errors} hint="No more than the monthly cap." />
          <BudgetField name="dailyPullCap" draft={draft} setDraft={setDraft} errors={errors} hint="Blank for no daily cap." />
          <BudgetField name="perTenantDailyCap" draft={draft} setDraft={setDraft} errors={errors} hint="Blank for no daily cap." />
          <BudgetField name="duplicateWindowMinutes" draft={draft} setDraft={setDraft} errors={errors} hint="A VIN decoded within this window is not pulled again. 0 to 10,080." />
          <BudgetField name="note" draft={draft} setDraft={setDraft} errors={errors} hint="Shown here only." />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <AdminButton onClick={() => setDraft(budgetDraftFrom(a))} disabled={!keys.length && !Object.keys(errors).length}>Reset</AdminButton>
          <AdminButton
            variant="primary"
            data-testid="ivadmin-save-budgets"
            disabled={!keys.length || !!Object.keys(errors).length}
            onClick={() => onAsk({
              title: "Apply budget changes",
              body: (
                <KeyValueList divided rows={keys.map((k) => ({ label: FIELD_LABEL[PATCH_LABEL[k]], value: <span className="tabular-nums">{show(k, before[k])} <span aria-hidden="true">→</span><span className="sr-only">to</span> <span className="font-semibold">{show(k, (changes as Record<string, unknown>)[k])}</span></span> }))} />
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

const HEALTH_ROWS: Array<{ key: string; label: string }> = [
  { key: "ok", label: OUTCOME_LABEL.ok },
  { key: "unsupported", label: OUTCOME_LABEL.unsupported },
  { key: "rate_limited", label: OUTCOME_LABEL.rate_limited },
  { key: "timeout", label: OUTCOME_LABEL.timeout },
  { key: "error", label: OUTCOME_LABEL.error },
  { key: "in_flight", label: OUTCOME_LABEL.in_flight },
  { key: "unrecorded", label: OUTCOME_LABEL.unrecorded },
];

const statusList = (w: HealthWindow): string => {
  const entries = Object.entries(w.byHttpStatus).sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? entries.map(([k, n]) => `${k === "none" ? "no response" : k} × ${fmt(n)}`).join(", ") : "None";
};

function ProviderHealthCard({ o }: { o: InstantVinAdminOverview }) {
  const windows = [{ label: "Last 24 h", w: o.health.day }, { label: "Last 7 days", w: o.health.week }];
  return (
    <AdminCard flush title="Provider health" description="NeoVIN pulls by recorded outcome. A pull with no outcome is never counted as healthy.">
      <AdminTable caption="NeoVIN pulls by outcome" inset minWidth={420}>
        <thead>
          <tr><Th>Outcome</Th>{windows.map((x) => <Th key={x.label} align="right">{x.label}</Th>)}</tr>
        </thead>
        <tbody>
          <tr>
            <Td className="font-semibold">Verdict</Td>
            {windows.map((x) => { const v = providerVerdict(x.w); return <Td key={x.label} align="right"><StatusChip tone={v.tone}>{v.label}</StatusChip></Td>; })}
          </tr>
          <tr><Td className="font-semibold">Pulls</Td>{windows.map((x) => <Td key={x.label} align="right" className="font-semibold">{fmt(x.w.total)}</Td>)}</tr>
          {HEALTH_ROWS.map((r) => (
            <tr key={r.key}><Td>{r.label}</Td>{windows.map((x) => <Td key={x.label} align="right">{fmt(x.w.byOutcome[r.key] ?? 0)}</Td>)}</tr>
          ))}
          <tr><Td>HTTP status</Td>{windows.map((x) => <Td key={x.label} align="right" className="text-[13px]">{statusList(x.w)}</Td>)}</tr>
          <tr><Td>Last error</Td>{windows.map((x) => <Td key={x.label} align="right" className="text-[13px]">{when(x.w.lastErrorAt)}</Td>)}</tr>
          <tr><Td className="border-b-0">Last decoded</Td>{windows.map((x) => <Td key={x.label} align="right" className="border-b-0 text-[13px]">{when(x.w.lastOkAt)}</Td>)}</tr>
        </tbody>
      </AdminTable>
    </AdminCard>
  );
}

function LatencyCard({ o, drawing }: { o: InstantVinAdminOverview; drawing: { count: number; medianMs: number | null } | null }) {
  const line = (w: HealthWindow) => w.latency.samples && w.latency.p50 !== null && w.latency.p95 !== null
    ? <span className="tabular-nums">p50 {fmt(w.latency.p50)} ms · p95 {fmt(w.latency.p95)} ms <span className="text-adm-muted">({fmt(w.latency.samples)} pulls)</span></span>
    : <span className="text-adm-muted">Not measured</span>;
  const v = latencyVerdict(o.health.day);
  return (
    <AdminCard title="Latency" description="NeoVIN decode time recorded by the v2 pull ledger." action={<StatusChip tone={v.tone}>{v.label}</StatusChip>}>
      <KeyValueList
        rows={[
          { label: "Last 24 h", value: line(o.health.day) },
          { label: "Last 7 days", value: line(o.health.week) },
          { label: "Decode timeout", value: <span className="tabular-nums">{fmt(DECODE_TIMEOUT_MS)} ms, then the lookup answers unavailable</span> },
          { label: "Target", value: "A sticker on screen within 5 seconds of a cold scan, at the median" },
          {
            label: "Sticker drawing",
            value: drawing && drawing.medianMs !== null
              ? <span className="tabular-nums">{Math.max(1, Math.round(drawing.medianMs))} ms median over {drawing.count} sample stickers, in this browser</span>
              : <span className="text-adm-muted">Not measured here</span>,
          },
        ]}
      />
      <p className="mt-3 flex items-center gap-2 text-[12px] leading-[18px] text-adm-muted"><Gauge className={cn(ICON.inline, "flex-shrink-0")} aria-hidden="true" />Scan-to-sticker time end to end is not recorded by the ledger; only the decode is.</p>
    </AdminCard>
  );
}

function DatasetsCard({ datasets }: { datasets: DatasetHealth[] }) {
  return (
    <AdminCard title="Reference datasets" description="EPA and NHTSA data bundled with this build (data/reference/manifest.json). Used when INSTANT_VIN_REFERENCE is local.">
      <ul className="divide-y divide-adm-border" data-testid="ivadmin-datasets">
        {datasets.map((d) => (
          <li key={d.key} className="space-y-2 py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold leading-[20px] text-adm-ink">{d.label}</p>
                <p className="text-[13px] leading-[18px] text-adm-muted">{d.verdict.detail}</p>
              </div>
              <StatusChip tone={d.verdict.tone}>{d.verdict.label}</StatusChip>
            </div>
            {d.active && (
              <KeyValueList
                className="text-[13px]"
                rows={[
                  { label: "Revision", value: <span className="font-mono text-[12px]">{d.active.revision}</span> },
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
              <p className="text-[12px] leading-[18px] text-adm-muted">Other revisions: {d.others.map((r) => `${r.revision} (${r.status.replace(/_/g, " ")})`).join(", ")}</p>
            )}
          </li>
        ))}
      </ul>
    </AdminCard>
  );
}

const PLAN_TONE = (s: string | null): Tone => (s === "active" ? "success" : s === "trial" ? "info" : s ? "warning" : "neutral");

function RooftopSwitch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} className="data-[state=checked]:bg-adm-primary data-[state=unchecked]:bg-adm-border" />
      <span className="text-[13px] text-adm-muted">{checked ? "On" : "Off"}</span>
    </span>
  );
}

function RooftopsCard({ o, onAsk, set }: { o: InstantVinAdminOverview; onAsk: Ask; set: (c: { tenantId: string; enabled?: boolean; automaticMiss?: boolean; autofilm?: boolean }) => Promise<string | null> }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const rows = o.rooftops.filter((r) => !query.trim() || r.name.toLowerCase().includes(query.trim().toLowerCase()));
  const ask = (r: RooftopRow, field: "enabled" | "automaticMiss" | "autofilm", next: boolean) => {
    const what = field === "enabled" ? "Instant VIN" : field === "automaticMiss" ? "automatic inventory-miss lookups" : "AutoFilm access";
    const effect = field === "enabled"
      ? (next ? "Members can request pulls once automatic miss is on too." : "No pull is requested for this rooftop, from either product.")
      : field === "automaticMiss"
        ? (next ? "A VIN confirmed absent from this rooftop's inventory is decoded automatically." : "No decode is requested on an inventory miss.")
        : (next ? "AutoFilm may request pulls for this rooftop with the lookup secret." : "AutoFilm calls naming this rooftop are refused.");
    onAsk({
      title: `${next ? "Turn on" : "Turn off"} ${what}`,
      subtitle: r.name,
      body: <p>{effect} Only this setting changes; the rooftop's other settings are kept.</p>,
      confirmLabel: next ? "Turn on" : "Turn off",
      tone: next ? "primary" : "danger",
      onConfirm: () => set(field === "enabled" ? { tenantId: r.tenantId, enabled: next }
        : field === "automaticMiss" ? { tenantId: r.tenantId, automaticMiss: next } : { tenantId: r.tenantId, autofilm: next }),
    });
  };
  return (
    <AdminCard
      flush
      title="Rooftops"
      description={`Dealerships with Instant VIN settings, an AutoLabels plan or a pull this month. ${o.rooftopsTotal > o.rooftops.length ? `Showing ${fmt(o.rooftops.length)} of ${fmt(o.rooftopsTotal)}.` : `${fmt(o.rooftopsTotal)} listed.`}`}
      action={
        <span className="max-sm:hidden">
          <label htmlFor={searchId} className="sr-only">Find a rooftop</label>
          <input id={searchId} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a rooftop" className="h-9 w-[220px] rounded-md border border-adm-border bg-adm-surface px-3 text-[14px] text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary" />
        </span>
      }
    >
      {o.rooftops.length === 0 ? (
        <EmptyState compact title="No rooftop yet" detail="No dealership has Instant VIN settings, an AutoLabels plan or a pull this month." />
      ) : (
        <AdminTable caption="Rooftop Instant VIN switches" inset minWidth={960}>
          <thead>
            <tr>
              <Th>Rooftop</Th><Th>AutoLabels plan</Th><Th>Instant VIN</Th><Th>Automatic miss</Th><Th>AutoFilm</Th>
              <Th align="right">This month</Th><Th align="right">Today</Th><Th>Last pull</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const overTenant = o.authorization ? r.monthPulls >= o.authorization.perTenantMonthlyCap : false;
              return (
                <tr key={r.tenantId} data-testid="ivadmin-rooftop">
                  <Td>
                    <span className="block font-semibold">{r.name}</span>
                    {!r.settingsValid && <span className="block text-[12px] text-adm-warning">Settings unreadable; saving rewrites them</span>}
                    {!r.isActive && <span className="block text-[12px] text-adm-muted">Inactive dealership</span>}
                  </Td>
                  <Td><StatusChip tone={PLAN_TONE(r.autolabelsStatus)}>{r.autolabelsStatus ? r.autolabelsStatus.charAt(0).toUpperCase() + r.autolabelsStatus.slice(1).replace(/_/g, " ") : "None"}</StatusChip></Td>
                  <Td><RooftopSwitch checked={r.enabled} label={`Instant VIN for ${r.name}`} onChange={(v) => ask(r, "enabled", v)} /></Td>
                  <Td><RooftopSwitch checked={r.automaticMiss} label={`Automatic miss for ${r.name}`} onChange={(v) => ask(r, "automaticMiss", v)} /></Td>
                  <Td><RooftopSwitch checked={r.autofilm} label={`AutoFilm access for ${r.name}`} onChange={(v) => ask(r, "autofilm", v)} /></Td>
                  <Td align="right"><span className={cn(overTenant && "font-semibold text-adm-danger")}>{fmt(r.monthPulls)}</span></Td>
                  <Td align="right">{fmt(r.dayPulls)}</Td>
                  <Td className="text-[13px] text-adm-muted">{ago(r.lastPullAt, o.generatedAt)}</Td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><Td colSpan={8} className="text-center text-adm-muted">No rooftop matches "{query}".</Td></tr>}
          </tbody>
        </AdminTable>
      )}
    </AdminCard>
  );
}

function RecentPullsCard({ o }: { o: InstantVinAdminOverview }) {
  return (
    <AdminCard flush title="Recent pulls" description="The 25 most recent authorized pulls. Each one counted against the budgets.">
      {o.recentPulls.length === 0 ? (
        <EmptyState compact title="No pull yet" detail="No NeoVIN pull has been authorized." />
      ) : (
        <AdminTable caption="Recent Instant VIN pulls" inset minWidth={860}>
          <thead>
            <tr><Th>When</Th><Th>Rooftop</Th><Th>VIN</Th><Th>From</Th><Th>Outcome</Th><Th align="right">HTTP</Th><Th align="right">Latency</Th></tr>
          </thead>
          <tbody>
            {o.recentPulls.map((p) => {
              const outcome = p.outcome ?? (Date.parse(o.generatedAt ?? "") - Date.parse(p.at) < 120_000 ? "in_flight" : "unrecorded");
              return (
                <tr key={p.id}>
                  <Td className="whitespace-nowrap text-[13px]">{when(p.at)}</Td>
                  <Td>{p.tenantName ?? <span className="text-adm-muted">Unknown</span>}</Td>
                  <Td className="font-mono text-[12px]">{p.vin}</Td>
                  <Td>{p.product === "autofilm" || (!p.product && p.requestedVia === "sister_app") ? "AutoFilm" : "AutoLabels"}</Td>
                  <Td><StatusChip tone={outcomeTone(p.outcome)}>{OUTCOME_LABEL[outcome] ?? outcome}</StatusChip></Td>
                  <Td align="right">{p.httpStatus ?? <span className="text-adm-muted">None</span>}</Td>
                  <Td align="right">{p.latencyMs === null ? <span className="text-adm-muted">None</span> : `${fmt(p.latencyMs)} ms`}</Td>
                </tr>
              );
            })}
          </tbody>
        </AdminTable>
      )}
    </AdminCard>
  );
}
