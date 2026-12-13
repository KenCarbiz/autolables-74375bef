import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import type { MonitoringSettings } from "@/lib/autospy/settings";
import { AUTOSPY_ROLE_SETS } from "@/lib/autospy/access";
import { RADIUS_PRESETS, isValidZip } from "@/lib/autospy/directory";
import { useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, SpyCard, SpyHeader, SpyPage, fmtDateTime, fmtDateYear } from "@/components/autospy/ui";
import { mapsConfigured } from "@/components/autospy/googleMaps";
import { MonitoringForm, defaultsFrom } from "./MonitoringForm";

// AD01-AD08: auto(SPY) administration for one rooftop. Every status word is
// read from stored rows: configuration alone is "Configured", a stored
// successful run or send is "Tested" with its time, and nothing on these pages
// claims live verification.

interface AdminSummary {
  oem: string;
  group: { tenantId: string; name: string | null };
  rooftop: { rooftopId: string; name: string | null; address: string | null; geocoded: boolean };
  rooftops: Array<{ rooftopId: string; name: string | null; entitlements: Array<{ oem: string; plan: string; status: string; paidThrough: string | null; source: string; updatedAt: string }> }>;
  crossRooftop: boolean;
  watchlist: { version: number; status: string; radiusMiles: number; origin: string; originZip: string | null; sameBrandOnly: boolean; hideOwnGroup: boolean; settings: Partial<MonitoringSettings> } | null;
  competitors: Array<{ dealerId: string; name: string | null; coverage: string; state: string; lastRunStatus: string | null; lastRunAt: string | null; latestObservationAt: string | null }>;
  latestReport: { id: string; version: number; coverage: string; generatedAt: string } | null;
  providers: { inventorySourceKey: boolean; emailSenderKey: boolean; collectionEnabled: boolean; deliveryEnabled: boolean; releaseEnabled: boolean };
  evidence: { lastSuccessfulRunAt: string | null; lastSentAt: string | null; lastReportAt: string | null };
  audit: Array<{ action: string; actorKind: string; mine: boolean; subject: string | null; at: string }>;
}

export const ADMIN_SECTIONS = [
  { key: "overview", label: "Overview", title: "auto(SPY) administration", description: "Manage rooftop access, monitoring setup and operational health from one place." },
  { key: "access", label: "Subscription access", title: "Subscriptions and rooftop access", description: "See which rooftops can use auto(SPY) and why access is enabled or denied." },
  { key: "dealership", label: "Dealership and OEM", title: "Dealership and OEM setup", description: "Verify the search origin and franchise before discovering competitors." },
  { key: "coverage", label: "Competitor coverage", title: "Competitor coverage and watchlist", description: "Manage selected locations separately from their ability to supply fresh inventory." },
  { key: "sources", label: "Monitoring sources", title: "Monitoring and data sources", description: "Inspect provider readiness, collection runs and supported comparison rules." },
  { key: "briefings", label: "Briefings", title: "Briefings and internal recipients", description: "Control who receives the report and how incomplete data is disclosed." },
  { key: "diagnostics", label: "Diagnostics", title: "Diagnostics and evidence", description: "Use timestamped evidence to distinguish configured, tested and live-verified behavior." },
  { key: "roles", label: "Roles and audit", title: "Roles and audit history", description: "Keep subscription, monitoring and report actions scoped to authorized staff." },
] as const;
type SectionKey = (typeof ADMIN_SECTIONS)[number]["key"];

type Tone = "ok" | "warn" | "muted" | "info" | "bad";
const TONE: Record<Tone, string> = {
  ok: "bg-[#DCF5E3] text-[#15803D]",
  warn: "bg-[#FEF3C7] text-[#92400E]",
  muted: "bg-[#EEF1F5] text-adm-muted",
  info: "bg-[#DCE7FC] text-adm-primary",
  bad: "bg-[#FDE2E2] text-[#B91C1C]",
};
export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-medium ${TONE[tone]}`}>{children}</span>;
}

const OUTLINE = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-adm-primary bg-adm-surface px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected";
const PRIMARY = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-adm-primary px-5 text-[15px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-60";

const ENT_LABEL: Record<string, [string, Tone]> = {
  active: ["Active", "ok"], pending_payment: ["Payment pending", "warn"], past_due: ["Past due", "warn"],
  canceled: ["Canceled", "muted"], expired: ["Expired", "muted"], revoked: ["Revoked", "bad"],
};
const RUN_LABEL: Record<string, [string, Tone]> = {
  fresh: ["Fresh", "ok"], baseline_pending: ["Baseline pending", "muted"], no_new_observation: ["No new observation", "warn"],
  stale: ["Older data", "warn"], failed: ["Collection failed", "bad"], paused: ["Paused", "muted"],
};

function Row({ title, detail, status, action }: { title: ReactNode; detail?: ReactNode; status?: ReactNode; action?: ReactNode }) {
  return (
    <li className="grid gap-3 border-t border-adm-border py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
      <div className="min-w-0">
        <p className="text-[17px] font-bold">{title}</p>
        {detail && <p className="mt-0.5 text-[14px] text-adm-muted">{detail}</p>}
      </div>
      <div className="sm:min-w-[160px]">{status}</div>
      <div className="sm:min-w-[180px] sm:text-right">{action}</div>
    </li>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone: "primary" | "warn" | "ok" | "ink" }) {
  const cls = { primary: "text-adm-primary", warn: "text-[#B45309]", ok: "text-[#15803D]", ink: "text-adm-ink" }[tone];
  return (
    <div className="rounded-xl border border-adm-border bg-adm-surface p-5">
      <p className="text-[16px]">{label}</p>
      <p className={`mt-1 text-[32px] font-bold leading-[40px] tabular-nums ${cls}`}>{value}</p>
      {hint && <p className="mt-1 text-[14px] text-adm-muted">{hint}</p>}
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1.5">
    <span className="text-[15px] font-bold">{label}</span>
    {children}
  </label>
);
const ReadValue = ({ children }: { children: ReactNode }) => (
  <span className="flex min-h-[44px] items-center rounded-lg border border-adm-border bg-[#F8FAFC] px-3 text-[15px]">{children}</span>
);

const sectionHref = (k: SectionKey) => (k === "overview" ? "/autospy/settings/admin" : `/autospy/settings/admin/${k}`);

export default function AutospyAdmin({ caps }: { caps: StaffCapabilities }) {
  const { section = "overview" } = useParams<{ section?: string }>();
  const meta = ADMIN_SECTIONS.find((s) => s.key === section);
  const q = useAutospyQuery<AdminSummary>("admin_summary");
  if (!meta) return <SpyPage><Banner tone="warning">This administration page does not exist.</Banner></SpyPage>;
  const d = q.data;
  const roleChip = caps.canManageSubscription ? "Rooftop administrator" : "Manager";

  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Administration" title={meta.title} description={meta.description} />
      <nav aria-label="Administration breadcrumb" className="rounded-xl border border-[#D6E2FB] bg-[#EEF3FE] px-5 py-3 text-[15px] font-semibold text-adm-primary">
        <ol className="flex flex-wrap items-center gap-2">
          <li><Link to="/autospy/settings/admin" className="hover:underline">Administration</Link></li>
          <li aria-hidden="true">/</li>
          <li>auto(SPY)</li>
          {d && <><li aria-hidden="true" className="px-1">·</li><li>{d.group.name ?? "Dealer group"}</li><li aria-hidden="true">/</li><li>{d.rooftop.name ?? "This rooftop"}</li></>}
        </ol>
      </nav>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Chip tone="info">{roleChip}</Chip>
        <span className="text-[14px] text-adm-muted">{d?.crossRooftop ? "Rooftops in your dealer group" : "This rooftop only"}</span>
      </div>
      <nav aria-label="Administration sections" className="overflow-x-auto">
        <ul className="flex min-w-max gap-2">
          {ADMIN_SECTIONS.map((s) => (
            <li key={s.key}>
              <NavLink end to={sectionHref(s.key)} className={({ isActive }) => `inline-flex min-h-[40px] items-center rounded-full border px-4 text-[14px] font-medium ${isActive ? "border-adm-primary bg-adm-primary text-white" : "border-adm-border bg-adm-surface text-adm-ink hover:bg-adm-selected"}`}>
                {s.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {q.isPending ? <p className="text-[15px] text-adm-muted">Loading administration...</p>
        : q.isError || !d ? <Banner tone="warning">Administration data could not be loaded. Nothing was changed.</Banner>
        : <Section k={meta.key} d={d} caps={caps} />}
    </SpyPage>
  );
}

function Section({ k, d, caps }: { k: SectionKey; d: AdminSummary; caps: StaffCapabilities }) {
  switch (k) {
    case "overview": return <Overview d={d} />;
    case "access": return <Access d={d} caps={caps} />;
    case "dealership": return <Dealership d={d} caps={caps} />;
    case "coverage": return <Coverage d={d} caps={caps} />;
    case "sources": return <Sources d={d} />;
    case "briefings": return <Briefings d={d} caps={caps} />;
    case "diagnostics": return <Diagnostics d={d} />;
    case "roles": return <Roles d={d} />;
  }
}

const isActiveEnt = (s: string) => s === "active";
const behind = (d: AdminSummary) => d.competitors.filter((c) => c.state !== "paused" && c.lastRunStatus !== "fresh");

function Overview({ d }: { d: AdminSummary }) {
  const entitled = d.rooftops.filter((r) => r.entitlements.some((e) => isActiveEnt(e.status))).length;
  const active = d.competitors.filter((c) => c.state !== "paused");
  const fresh = active.filter((c) => c.lastRunStatus === "fresh").length;
  const late = behind(d);
  const rep = d.latestReport;
  const recipients = d.watchlist?.settings.recipientUserIds?.length ?? 0;
  return (
    <>
      <div className="grid gap-4 md:grid-cols-3">
        <Stat label="Entitled rooftops" value={`${entitled} of ${d.rooftops.length}`} hint="From stored billing entitlements" tone="primary" />
        <Stat label="Monitoring coverage" value={active.length ? `${fresh} of ${active.length}` : "None selected"} hint={late.length ? `${late.length} competitor${late.length === 1 ? " needs" : "s need"} attention` : active.length ? "Every selected competitor is fresh" : "Choose competitors to start"} tone={late.length ? "warn" : "ok"} />
        <Stat label="Latest briefing" value={!rep ? "None yet" : rep.coverage === "complete" ? "Complete" : "Incomplete"} hint={!rep ? "The first report follows the first fresh observation" : rep.coverage === "complete" ? `Generated ${fmtDateTime(rep.generatedAt)}` : "Older data disclosed"} tone={!rep ? "ink" : rep.coverage === "complete" ? "ok" : "warn"} />
      </div>
      <SpyCard title="Setup and health checks">
        <ul>
          <Row title="Subscription access" detail="Rooftop entitlement resolved by the billing service" status={entitled ? <Chip tone="ok">Configured</Chip> : <Chip tone="warn">Not subscribed</Chip>} action={<Link to={sectionHref("access")} className={OUTLINE}>Open section</Link>} />
          <Row title="Competitor coverage" detail={late.length ? `${late.length} selected location${late.length === 1 ? " has" : "s have"} older or missing inventory observations` : active.length ? "Every selected location returned fresh data" : "No competitors selected yet"} status={late.length || !active.length ? <Chip tone="warn">Attention</Chip> : <Chip tone="ok">Fresh</Chip>} action={<Link to={sectionHref("coverage")} className={OUTLINE}>Open section</Link>} />
          <Row title="Delivery configuration" detail={`${recipients ? "Internal recipients configured" : "No internal recipients yet"}; SMS unavailable`} status={recipients ? <Chip tone="ok">Configured</Chip> : <Chip tone="warn">Attention</Chip>} action={<Link to={sectionHref("briefings")} className={OUTLINE}>Open section</Link>} />
        </ul>
      </SpyCard>
      <p className="text-[14px] text-adm-muted">Configured means a setting is saved. Live verification requires timestamped evidence; see Diagnostics.</p>
    </>
  );
}

function Access({ d, caps }: { d: AdminSummary; caps: StaffCapabilities }) {
  return (
    <>
      <SpyCard title="Rooftop entitlements">
        <ul>
          {d.rooftops.map((r) => {
            const e = r.entitlements[0];
            const [label, tone] = e ? ENT_LABEL[e.status] ?? [e.status, "muted"] : ["Not subscribed", "warn"] as [string, Tone];
            return (
              <Row key={r.rooftopId} title={r.name ?? "Rooftop"}
                detail={e ? `${r.entitlements.map((x) => `${x.oem} · ${x.plan === "autospy_premium" ? "Premium" : "Standard"}`).join(", ")}${e.paidThrough ? ` · paid through ${fmtDateYear(e.paidThrough)}` : ""}` : "No paid auto(SPY) subscription"}
                status={<Chip tone={tone}>{label}</Chip>}
                action={r.rooftopId === d.rooftop.rooftopId && caps.canManageSubscription ? <Link to="/autospy/subscription" className={OUTLINE}>View account</Link> : null} />
            );
          })}
        </ul>
        {!d.crossRooftop && <p className="mt-2 text-[14px] text-adm-muted">Only this rooftop is shown for your role.</p>}
      </SpyCard>
      <div className="grid gap-4 md:grid-cols-2">
        <SpyCard title="Entitlement source">
          <p className="text-[15px] text-adm-muted">Billing service, then rooftop entitlement, then every route, data request and job checks it.</p>
          {d.rooftops.flatMap((r) => r.entitlements).length > 0 && <div className="mt-3"><Chip tone="info">Last billing update {fmtDateTime(d.rooftops.flatMap((r) => r.entitlements).map((e) => e.updatedAt).sort().pop())}</Chip></div>}
        </SpyCard>
        <SpyCard title="When access ends">
          <ul className="flex flex-col gap-2 text-[15px] text-adm-muted">
            <li>Entry points are hidden, paid data is denied, and monitoring and delivery stop.</li>
            <li>Saved configuration is kept under the existing retention policy.</li>
            <li>Billing actions require the existing billing-admin role.</li>
          </ul>
        </SpyCard>
      </div>
    </>
  );
}

function Dealership({ d, caps }: { d: AdminSummary; caps: StaffCapabilities }) {
  const wl = d.watchlist;
  const [radius, setRadius] = useState(wl?.radiusMiles ?? 50);
  const [origin, setOrigin] = useState(wl?.origin === "zip" ? "zip" : "dealership");
  const [zip, setZip] = useState(wl?.originZip ?? "");
  const [msg, setMsg] = useState<{ tone: "info" | "warning"; text: string } | null>(null);
  const save = useAutospyMutation<{ version: number }>("admin_search_defaults_save", ["admin_summary", "watchlist_get", "overview"]);
  const reset = () => { setRadius(wl?.radiusMiles ?? 50); setOrigin(wl?.origin === "zip" ? "zip" : "dealership"); setZip(wl?.originZip ?? ""); setMsg(null); };
  useEffect(reset, [wl?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !!wl && (radius !== wl.radiusMiles || origin !== (wl.origin === "zip" ? "zip" : "dealership") || (origin === "zip" && zip !== (wl.originZip ?? "")));
  const zipBad = origin === "zip" && !isValidZip(zip);
  const presets: number[] = [...RADIUS_PRESETS];
  const doSave = () => {
    if (!wl || zipBad) return;
    setMsg(null);
    save.mutate({ radiusMiles: radius, origin, zip: origin === "zip" ? zip : undefined, expectedVersion: wl.version }, {
      onSuccess: () => setMsg({ tone: "info", text: "Search defaults saved." }),
      onError: (e) => setMsg({ tone: "warning", text: (e as { code?: string }).code === "version_conflict" ? "Someone else changed this setup. Reload to see the latest before saving." : "The setup could not be saved. Nothing was changed; try again." }),
    });
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <SpyCard title="Rooftop identity">
        <div className="flex flex-col gap-4">
          <Field label="Dealer group"><ReadValue>{d.group.name ?? "Not recorded"}</ReadValue></Field>
          <Field label="Rooftop"><ReadValue>{d.rooftop.name ?? "Not recorded"}</ReadValue></Field>
          <Field label="Authorized OEM franchise"><ReadValue>{d.oem}</ReadValue></Field>
          <Field label="Street address"><ReadValue>{d.rooftop.address ?? "No address on file"}</ReadValue></Field>
          <p className="text-[13px] text-adm-muted">Identity and address come from the dealership profile and are edited there.</p>
        </div>
      </SpyCard>
      <SpyCard title="Search and eligibility">
        {!wl ? (
          <Banner action={<Link to="/autospy/setup" className={PRIMARY}>Start setup</Link>}>Choose competitors first. Search defaults belong to a watchlist.</Banner>
        ) : (
          <div className="flex flex-col gap-4">
            <Field label="Default search radius">
              <select value={radius} disabled={!caps.canManageCompetitors} onChange={(e) => setRadius(Number(e.target.value))} className="min-h-[44px] rounded-lg border border-adm-border bg-adm-surface px-3 text-[15px]">
                {Array.from(new Set([...presets, wl.radiusMiles])).sort((a, b) => a - b).map((r) => <option key={r} value={r}>{r} miles</option>)}
              </select>
            </Field>
            <Field label="Search origin">
              <select value={origin} disabled={!caps.canManageCompetitors} onChange={(e) => setOrigin(e.target.value)} className="min-h-[44px] rounded-lg border border-adm-border bg-adm-surface px-3 text-[15px]">
                <option value="dealership">Rooftop street address</option>
                <option value="zip">ZIP code</option>
              </select>
            </Field>
            {origin === "zip" && (
              <Field label="Origin ZIP code">
                <input value={zip} inputMode="numeric" maxLength={5} onChange={(e) => setZip(e.target.value.replace(/\D/g, ""))} aria-invalid={zipBad} className="min-h-[44px] rounded-lg border border-adm-border px-3 text-[15px]" />
                {zipBad && <span className="text-[13px] text-[#B91C1C]">Enter a 5-digit ZIP code.</span>}
              </Field>
            )}
            <div>{d.rooftop.geocoded ? <Chip tone="info">Geocode on file</Chip> : <Chip tone="warn">No geocode on file</Chip>}</div>
            <p className="-mt-2 text-[13px] text-adm-muted">Coordinates and their source are stored server-side.</p>
            <div><p className="text-[16px] font-bold">Same OEM only</p><p className="text-[14px] text-adm-muted">Matches verified franchise IDs, not dealer-name text.</p></div>
            <div><p className="text-[16px] font-bold">Own group excluded</p><p className="text-[14px] text-adm-muted">Group membership is resolved from canonical rooftop records.</p></div>
            {msg && <Banner tone={msg.tone}>{msg.text}</Banner>}
            {caps.canManageCompetitors && (
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={!dirty || zipBad || save.isPending} onClick={doSave} className={PRIMARY}>{save.isPending ? "Saving..." : "Save setup"}</button>
                <button type="button" disabled={!dirty || save.isPending} onClick={reset} className={`${OUTLINE} disabled:opacity-60`}>Cancel</button>
              </div>
            )}
          </div>
        )}
      </SpyCard>
    </div>
  );
}

function Coverage({ d, caps }: { d: AdminSummary; caps: StaffCapabilities }) {
  return (
    <>
      {caps.canManageCompetitors && <div className="flex justify-end"><Link to="/autospy/competitors/manage" className={OUTLINE}><SpyIcon name="map" size={20} /> Find on map</Link></div>}
      <SpyCard title={`Selected competitors · ${d.competitors.length} location${d.competitors.length === 1 ? "" : "s"}`}>
        {d.competitors.length === 0 ? <p className="text-[15px] text-adm-muted">No competitors selected yet.</p> : (
          <ul>
            {d.competitors.map((c) => {
              const [label, tone] = c.state === "paused" ? RUN_LABEL.paused : c.lastRunStatus ? RUN_LABEL[c.lastRunStatus] ?? [c.lastRunStatus, "muted" as Tone] : c.coverage === "available" ? ["Monitoring pending", "muted" as Tone] : ["Coverage pending", "warn" as Tone];
              return (
                <Row key={c.dealerId} title={c.name ?? "Selected dealer"}
                  detail={`Same OEM · ${c.latestObservationAt ? `observed ${fmtDateTime(c.latestObservationAt)}` : "no observation yet"}${c.lastRunAt ? ` · last run ${fmtDateTime(c.lastRunAt)}` : ""}`}
                  status={<Chip tone={tone}>{label}</Chip>}
                  action={<Link to={`/autospy/competitors/${encodeURIComponent(c.dealerId)}`} className={OUTLINE}>View evidence</Link>} />
              );
            })}
          </ul>
        )}
      </SpyCard>
      <div className="rounded-xl border border-[#F5D28A] bg-[#FFF7E6] p-5">
        <p className="text-[17px] font-bold text-[#7A3E00]">Selected does not mean successfully monitored.</p>
        <p className="mt-1 text-[15px] text-[#7A3E00]">Discovery, supported inventory, collection success and freshness are separate states.</p>
        <p className="mt-1 text-[14px] text-[#7A3E00]">Pending or unsupported locations do not count as verified monitoring coverage.</p>
      </div>
    </>
  );
}

function Sources({ d }: { d: AdminSummary }) {
  const p = d.providers;
  const mapKey = mapsConfigured();
  return (
    <>
      <SpyCard title="Provider connections">
        <ul>
          <Row title="Map and geocoding provider" detail="Google Maps Platform browser key, restricted by referrer. The key itself is never shown." status={mapKey ? <Chip tone="info">Configured · verification pending</Chip> : <Chip tone="warn">Not configured</Chip>} />
          <Row title="Inventory monitoring source" detail="Provider credential present on the server; collection stays off until released." status={p.inventorySourceKey ? <Chip tone="info">Configured · verification pending</Chip> : <Chip tone="warn">Not configured</Chip>} />
          <Row title="Email sender" detail="Report email delivery credential and sender address." status={p.emailSenderKey ? <Chip tone="info">Configured · verification pending</Chip> : <Chip tone="warn">Not configured</Chip>} />
        </ul>
      </SpyCard>
      <div className="grid gap-4 md:grid-cols-2">
        <SpyCard title="Collection controls">
          <ul className="flex flex-col gap-2 text-[15px]">
            <li>Schedule: daily, before the morning briefing</li>
            <li>Freshness: a competitor counts only when its run returned new observations</li>
            <li className="text-adm-muted">Retries are bounded and idempotent; every job re-checks entitlement.</li>
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Chip tone={p.collectionEnabled && p.releaseEnabled ? "info" : "warn"}>Live collection: {p.collectionEnabled && p.releaseEnabled ? "switched on, not verified" : "off"}</Chip>
            <Chip tone={p.deliveryEnabled && p.releaseEnabled ? "info" : "warn"}>Delivery: {p.deliveryEnabled && p.releaseEnabled ? "switched on, not verified" : "off"}</Chip>
          </div>
        </SpyCard>
        <SpyCard title="Exact comparison rules">
          <ul className="flex flex-col gap-2 text-[15px]">
            {["Same model year and model", "Same trim and drivetrain", "Equipment and eligible offer basis", "Fresh, supported source observations"].map((t) => (
              <li key={t} className="flex items-center gap-2"><SpyIcon name="check" size={20} /> {t}</li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-adm-muted">Broader matches appear in a separate labeled section and are never ranked.</p>
        </SpyCard>
      </div>
    </>
  );
}

function Briefings({ d, caps }: { d: AdminSummary; caps: StaffCapabilities }) {
  if (!d.watchlist) return <Banner action={<Link to="/autospy/setup" className={PRIMARY}>Start setup</Link>}>Choose competitors first. Briefing settings belong to a watchlist.</Banner>;
  if (!caps.canManageRecipients) return <Banner>Your role can view coverage but not change briefing recipients.</Banner>;
  return (
    <MonitoringForm key={d.watchlist.version} caps={caps} initial={defaultsFrom(d.watchlist.settings)} version={d.watchlist.version} footer={(save, dirty, saving) => (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-adm-border pt-4">
        <p className="flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} /> Changing settings does not send a report immediately.</p>
        <button type="button" disabled={!dirty || saving} onClick={() => void save()} className={PRIMARY}>{saving ? "Saving..." : dirty ? "Save briefing settings" : "Saved"}</button>
      </div>
    )} />
  );
}

function Diagnostics({ d }: { d: AdminSummary }) {
  const mapKey = mapsConfigured();
  const cards: Array<{ title: string; label: string; tone: Tone; when: string | null }> = [
    { title: "Map provider", label: mapKey ? "Configured" : "Not configured", tone: mapKey ? "info" : "warn", when: null },
    { title: "Live ingestion", label: d.evidence.lastSuccessfulRunAt ? "Tested" : "Unverified", tone: d.evidence.lastSuccessfulRunAt ? "info" : "warn", when: d.evidence.lastSuccessfulRunAt },
    { title: "Report delivery", label: d.evidence.lastSentAt ? "Tested" : "Unverified", tone: d.evidence.lastSentAt ? "info" : "warn", when: d.evidence.lastSentAt },
  ];
  return (
    <>
      <div className="grid gap-4 md:grid-cols-3">
        {cards.map((c) => (
          <div key={c.title} className="rounded-xl border border-adm-border bg-adm-surface p-5">
            <p className="text-[17px] font-bold">{c.title}</p>
            <div className="mt-2"><Chip tone={c.tone}>{c.label}</Chip></div>
            <p className="mt-2 text-[13px] text-adm-muted">{c.when ? `Stored evidence ${fmtDateTime(c.when)}` : "No stored evidence"}</p>
          </div>
        ))}
      </div>
      <SpyCard title="Verification ledger">
        <ul>
          <Row title="Saved configuration" detail={d.watchlist ? `Watchlist version ${d.watchlist.version}; no live provider check recorded` : "No watchlist saved"} status={<Chip tone={d.watchlist ? "info" : "muted"}>{d.watchlist ? "Configured" : "Not configured"}</Chip>} />
          <Row title="Collection run" detail={d.evidence.lastSuccessfulRunAt ? `Last successful stored run ${fmtDateTime(d.evidence.lastSuccessfulRunAt)}` : "No successful collection run stored"} status={<Chip tone={d.evidence.lastSuccessfulRunAt ? "info" : "warn"}>{d.evidence.lastSuccessfulRunAt ? "Tested" : "Not verified"}</Chip>} />
          <Row title="Report rendering" detail={d.evidence.lastReportAt ? `Latest report generated ${fmtDateTime(d.evidence.lastReportAt)}` : "No report generated yet"} status={<Chip tone={d.evidence.lastReportAt ? "info" : "warn"}>{d.evidence.lastReportAt ? "Tested" : "Not verified"}</Chip>} action={d.latestReport ? <Link to={`/autospy/reports/${encodeURIComponent(d.latestReport.id)}`} className={OUTLINE}>View record</Link> : null} />
          <Row title="Production acceptance" detail="End-to-end acceptance in an authorized environment has not been recorded." status={<Chip tone="warn">Not verified</Chip>} />
        </ul>
      </SpyCard>
      <div className="rounded-xl border border-[#D6E2FB] bg-[#EEF3FE] p-5">
        <p className="text-[17px] font-bold">Evidence record</p>
        <p className="mt-1 text-[14px] text-adm-muted">Each entry comes from a stored run, report or send with its timestamp.</p>
        <p className="text-[14px] text-adm-muted">A status is never upgraded to verified because a switch is on or a mocked test passed.</p>
      </div>
    </>
  );
}

const ROLE_NAME: Record<string, string> = {
  owner: "Owner", general_manager: "General manager", gsm: "GSM", admin: "Admin", manager: "Manager", sales_manager: "Sales manager",
  salesperson: "Salesperson", inventory_manager: "Inventory manager", biller: "Billing",
};
const ACTION_LABEL: Record<string, string> = {
  watchlist_saved: "Changed the competitor watchlist", watchlist_selection_saved: "Changed the competitor watchlist", settings_saved: "Saved briefing settings", search_defaults_saved: "Saved search defaults",
  billing_event_applied: "Synced rooftop subscription status", activation_requested: "Requested activation", review_requested: "Requested a pricing review",
};

function Roles({ d }: { d: AdminSummary }) {
  const rows: Array<[string, readonly string[]]> = [
    ["View price comparisons", AUTOSPY_ROLE_SETS.view],
    ["View reports and price changes", AUTOSPY_ROLE_SETS.reports],
    ["Manage competitors and briefing", AUTOSPY_ROLE_SETS.manage],
    ["Subscription and billing", AUTOSPY_ROLE_SETS.subscription],
    ["Premium territory", AUTOSPY_ROLE_SETS.territory],
  ];
  return (
    <>
      <SpyCard title="Permissions by existing role">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
            <thead><tr className="border-b border-adm-border"><th scope="col" className="py-2 pr-4 font-bold">Capability</th><th scope="col" className="py-2 font-bold">Dealer roles that have it</th></tr></thead>
            <tbody>
              {rows.map(([cap, roles]) => (
                <tr key={cap} className="border-b border-adm-border last:border-b-0">
                  <td className="py-3 pr-4 font-medium">{cap}</td>
                  <td className="py-3 text-adm-muted">{roles.map((r) => ROLE_NAME[r] ?? r).join(", ")}</td>
                </tr>
              ))}
              <tr><td className="py-3 pr-4 font-medium">Provider credentials and global appearance</td><td className="py-3 text-adm-muted">Platform operators only; no dealer role</td></tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[13px] text-adm-muted">These map onto existing dealer roles; no new cross-tenant access is implied.</p>
      </SpyCard>
      <SpyCard title="Audit history">
        {d.audit.length === 0 ? <p className="text-[15px] text-adm-muted">No audited changes yet.</p> : (
          <ul>
            {d.audit.map((a, i) => (
              <li key={i} className="grid gap-1 border-t border-adm-border py-3 text-[14px] sm:grid-cols-[200px_200px_minmax(0,1fr)]">
                <span className="text-adm-muted">{fmtDateTime(a.at)}</span>
                <span>{a.mine ? "You" : a.actorKind === "billing" ? "Billing service" : a.actorKind === "operator" ? "Platform operator" : a.actorKind === "system" ? "System" : "Staff member"}</span>
                <span>{ACTION_LABEL[a.action] ?? a.action.replace(/_/g, " ")}</span>
              </li>
            ))}
          </ul>
        )}
      </SpyCard>
    </>
  );
}
