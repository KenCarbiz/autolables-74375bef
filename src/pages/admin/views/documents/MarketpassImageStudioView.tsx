import { useMemo, useState, type ReactNode } from "react";
import { AdminButton, AdminLinkButton } from "@/components/admin/v2/primitives";
import { AdminIcon, EditorEmpty, ScopeLabel, SectionCard, SwitchField, type AdminIconName } from "@/components/admin/v3/editor";
import { adminTabHref } from "@/lib/admin/sections";
import { cn } from "@/lib/utils";
import {
  MONTHS, PROFILE_LABEL, STUDIO_CHANNELS, channelAuthorized, channelsStatus, geographicStatus, newVehicleStatus, restrictions,
  seasonalAuthorized, seasonalStatus, usedModeAllowed, usedStatus, vinStatus,
  type NewMode, type SectionStatus, type StudioChannel, type StudioProjection, type Tri, type UsedMode,
} from "@/lib/marketpass/imageStudio";
import { PrivateVinArtworkPreview } from "../customer/PrivateVinArtworkPreview";
import { useImageStudio } from "./marketpass/useImageStudio";

// Documents > MarketPASS > Image Studio. Reads the server projection only.
// Dealer choices sit UNDER the Super Admin's platform and rooftop controls and
// can never widen them. Saving is not connected in this build: edits are a
// local draft and nothing reaches customers.

const STATE_LABEL: Record<keyof Omit<SectionStatus, "notes">, [string, string, string]> = {
  configured: ["Configured", "Not configured", "Configuration unknown"],
  authorized: ["Authorized", "Not authorized", "Authorization unknown"],
  approved: ["Approved artwork", "No approved artwork", "Approval not reported"],
  delivering: ["Delivering", "Not delivering", "Delivery unknown"],
};
const TRI_STYLE: Record<Tri, { cls: string; icon: AdminIconName }> = {
  yes: { cls: "bg-adm-success-bg text-adm-success", icon: "check-circle" },
  no: { cls: "bg-adm-workspace text-adm-muted border border-adm-divider", icon: "ban" },
  unknown: { cls: "bg-adm-workspace text-adm-muted border border-dashed border-adm-border", icon: "help" },
};

function StateChips({ status }: { status: SectionStatus }) {
  return (
    <ul aria-label="Status" className="flex flex-wrap gap-1.5">
      {(Object.keys(STATE_LABEL) as Array<keyof typeof STATE_LABEL>).map((k) => {
        const v = status[k];
        const label = STATE_LABEL[k][v === "yes" ? 0 : v === "no" ? 1 : 2];
        return (
          <li key={k} data-state={k} data-value={v} className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-[3px] text-[13px] leading-[18px] font-semibold whitespace-nowrap", TRI_STYLE[v].cls)}>
            <AdminIcon name={TRI_STYLE[v].icon} size="inline" />{label}
          </li>
        );
      })}
    </ul>
  );
}

function Notes({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1">
      {items.map((n) => (
        <li key={n} className="flex items-start gap-2 text-[13px] leading-[18px] text-adm-muted">
          <AdminIcon name="info" size="compact" className="mt-[1px] shrink-0" /><span>{n}</span>
        </li>
      ))}
    </ul>
  );
}

function Section({ icon, title, description, status, children }: { icon: AdminIconName; title: string; description: string; status: SectionStatus; children?: ReactNode }) {
  return (
    <SectionCard icon={icon} title={title} description={description}>
      <StateChips status={status} />
      {children}
      <Notes items={status.notes} />
    </SectionCard>
  );
}

type Option<T extends string> = { id: T; label: string; detail: string };
function ChoiceCards<T extends string>({ name, legend, options, value, allowed, onChange }: {
  name: string; legend: string; options: Option<T>[]; value: T; allowed: (id: T) => boolean; onChange: (id: T) => void;
}) {
  return (
    <fieldset>
      <legend className="sr-only">{legend}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {options.map((o) => {
          const ok = allowed(o.id);
          const id = `${name}-${o.id}`;
          return (
            <label key={o.id} htmlFor={id} className={cn(
              "flex items-start gap-3 rounded-xl border p-4 min-h-[44px]",
              value === o.id ? "border-adm-primary ring-1 ring-adm-primary bg-adm-primary/5" : "border-adm-divider bg-adm-surface",
              ok ? "cursor-pointer" : "cursor-not-allowed opacity-70",
            )}>
              <input id={id} type="radio" name={name} className="mt-1 h-4 w-4 accent-[var(--adm-primary,#1d5fd1)]" checked={value === o.id} disabled={!ok} onChange={() => onChange(o.id)} />
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-adm-ink">{o.label}</span>
                <span className="block text-[13px] leading-[18px] text-adm-muted">{o.detail}</span>
                {!ok && <span className="mt-1 inline-flex items-center gap-1 text-[13px] text-adm-muted"><AdminIcon name="lock" size="compact" />Not granted by the Super Admin for this rooftop</span>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const USED_OPTIONS: Option<UsedMode>[] = [
  { id: "original", label: "Original photography", detail: "Show the dealership's own photos of this exact vehicle." },
  { id: "actual-enhanced", label: "Enhanced actual photo", detail: "Approved enhancement of this VIN's own photo. Condition is never changed." },
  { id: "representative", label: "Representative imagery", detail: "Verified matching configuration with a visible illustration disclosure." },
  { id: "intelligent", label: "Intelligent selection", detail: "Chooses only between the sources granted above, per vehicle." },
];
const NEW_OPTIONS: Option<NewMode>[] = [
  { id: "original", label: "Original photography", detail: "Show the dealership's own photos." },
  { id: "factory", label: "Approved factory imagery", detail: "Exact verified configuration only. Otherwise the original photo stays." },
];

interface Draft { newMode: NewMode; usedMode: UsedMode; cpoMode: UsedMode; seasonal: boolean; channels: StudioChannel[] }
const fromProjection = (p: StudioProjection): Draft => ({
  newMode: p.preferences?.newMode ?? "original",
  usedMode: p.preferences?.usedMode ?? "original",
  cpoMode: p.preferences?.cpoMode ?? "original",
  seasonal: p.preferences?.seasonMode === "automatic",
  channels: p.preferences ? [...p.preferences.channels] : [],
});

export default function MarketpassImageStudioView() {
  const load = useImageStudio();
  if (load.status === "loading") return <div role="status" aria-busy="true" aria-label="Loading Image Studio" className="h-48 rounded-xl border border-adm-divider bg-adm-surface animate-pulse" />;
  if (load.status !== "ready") {
    const copy = {
      "not-connected": ["Image Studio is not connected", "The secure server route for this screen is not enabled in this build. Nothing is shown rather than a guess, and no imagery is delivered."],
      "no-store": ["Choose a rooftop", "Image Studio settings are kept per rooftop."],
      denied: ["You can't manage imagery for this rooftop", "Only owners, general managers, GSMs, managers and administrators of this dealership can open Image Studio. Access is checked on the server."],
      invalid: ["Image Studio could not be read", "The server answer did not pass validation, so nothing is shown. Nothing was changed."],
    }[load.status];
    return <div className="rounded-xl bg-adm-surface border border-adm-divider"><EditorEmpty title={copy[0]} description={copy[1]} /></div>;
  }
  const p = load.projection;
  const key = JSON.stringify([p.store.id, p.platform.revision, p.rooftop?.revision ?? null, p.preferences?.revision ?? null]);
  return <StudioBody key={key} p={p} storeName={load.storeName} transport={load.transport} fixture={load.fixture} />;
}

function StudioBody({ p, storeName, transport, fixture }: { p: StudioProjection; storeName: string | null; transport: ReturnType<typeof useImageStudio>["transport"]; fixture: boolean }) {
  const saved = useMemo(() => fromProjection(p), [p]);
  const [draft, setDraft] = useState<Draft>(saved);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const blocked = restrictions(p);
  const seasonOk = seasonalAuthorized(p) && !!p.climate;

  return (
    <div className="space-y-4 pb-24">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <ScopeLabel scope="rooftop" rooftopName={storeName ?? "This rooftop"} source={p.preferences ? "custom" : "inherited"} />
        <span className="inline-flex items-center gap-1.5 text-[13px] text-adm-muted"><AdminIcon name="shield-check" size="inline" />Your role: <span className="font-semibold text-adm-ink">{p.role.replace(/_/g, " ")}</span>{fixture && <span className="ml-2 rounded bg-adm-workspace px-1.5 py-0.5 border border-adm-divider">Design fixture</span>}</span>
      </div>

      {blocked.length > 0 && (
        <div role="alert" className="rounded-xl border border-adm-warning/40 bg-adm-warning-bg px-4 py-3 sm:px-5">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-adm-warning"><AdminIcon name="lock" size="card" />Restricted above your settings</p>
          <ul className="mt-2 space-y-1 text-[14px] leading-[20px] text-adm-ink list-disc pl-6">{blocked.map((b) => <li key={b}>{b}</li>)}</ul>
          <p className="mt-2 text-[13px] text-adm-muted">Super Admin and subscription controls always win. Your choices are kept but cannot turn anything on while these apply.</p>
        </div>
      )}

      <div role="note" className="rounded-xl border border-adm-divider bg-adm-selected px-4 py-3 sm:px-5 flex items-start gap-3">
        <AdminIcon name="eye" size="card" className="mt-0.5 text-adm-primary shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] leading-[20px] text-adm-ink"><span className="font-semibold">{dirty ? "Unsaved draft." : "Showing your saved choices."}</span> Saving from this screen is not connected yet, so edits stay on this page and nothing changes for customers.</p>
          <p className="mt-1 text-[13px] text-adm-muted">Each card shows four separate facts: whether you configured it, whether it is authorized, whether reviewed artwork exists, and whether customers see it.</p>
        </div>
        {dirty && <AdminButton variant="secondary" onClick={() => setDraft(saved)}>Discard draft</AdminButton>}
      </div>

      <Section icon="car" title="New vehicle factory imagery" description="Use approved factory artwork for new vehicles instead of lot photos." status={newVehicleStatus(p)}>
        <ChoiceCards name="studio-new" legend="New vehicles" options={NEW_OPTIONS} value={draft.newMode}
          allowed={(m) => m === "original" || (newVehicleStatus(p).authorized === "yes")} onChange={(m) => setDraft((d) => ({ ...d, newMode: m }))} />
      </Section>

      <Section icon="image" title="Pre-owned actual vehicle photography" description="How used vehicles are pictured. The dealership's original photos are always kept." status={usedStatus(p, false)}>
        <ChoiceCards name="studio-used" legend="Used vehicles" options={USED_OPTIONS} value={draft.usedMode}
          allowed={(m) => usedModeAllowed(p, m, false)} onChange={(m) => setDraft((d) => ({ ...d, usedMode: m }))} />
      </Section>

      <Section icon="award" title="Certified pre-owned vehicles" description="Set separately from used vehicles. Off until you opt in." status={usedStatus(p, true)}>
        <ChoiceCards name="studio-cpo" legend="Certified pre-owned" options={USED_OPTIONS} value={draft.cpoMode}
          allowed={(m) => usedModeAllowed(p, m, true)} onChange={(m) => setDraft((d) => ({ ...d, cpoMode: m }))} />
      </Section>

      <Section icon="pin" title="Geographic intelligence" description="Scenery matches where this rooftop actually is, never the shopper's location." status={geographicStatus(p)}>
        {p.climate ? (
          <div className="rounded-lg border border-adm-divider p-4">
            <p className="text-[15px] font-semibold text-adm-ink">{p.climate.label}</p>
            <p className="text-[13px] text-adm-muted">Verified climate revision {p.climate.revision}. Local calendar {p.climate.timeZone}.</p>
            <ol aria-label="Snow allowed by month" className="mt-3 grid grid-cols-6 sm:grid-cols-12 gap-1.5">
              {MONTHS.map((m, i) => {
                const snow = p.climate?.snowMonths.includes(i + 1) ?? false;
                return <li key={m} className={cn("rounded-md border px-1 py-1.5 text-center text-[12px] font-semibold", snow ? "border-adm-primary/40 bg-adm-selected text-adm-primary" : "border-adm-divider text-adm-muted")}>{m}<span className="block text-[11px] font-normal">{snow ? "Snow ok" : "No snow"}</span></li>;
              })}
            </ol>
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-lg border border-dashed border-adm-border px-4 py-3 text-[14px] text-adm-ink"><AdminIcon name="help" size="inline" className="mt-[1px] text-adm-muted" />No verified climate for this rooftop yet. A Florida or Arizona store never receives a snow scene, and an unverified store gets neutral scenery only.</p>
        )}
      </Section>

      <Section icon="sun" title="Automatic seasonal backgrounds" description="Change scenery with this rooftop's real seasons." status={seasonalStatus(p)}>
        <SwitchField label="Automatic seasonal backgrounds" checked={draft.seasonal && seasonOk} disabled={!seasonOk} onChange={(on) => setDraft((d) => ({ ...d, seasonal: on }))} />
        {!seasonOk && <p className="text-[13px] text-adm-muted">{seasonalAuthorized(p) ? "Waiting for a verified rooftop climate." : "Not granted by the Super Admin for this rooftop."}</p>}
      </Section>

      <Section icon="paintbrush" title="Dealership branding and showroom signage" description="Artwork uses your existing identity and MarketPASS Branding choices." status={{
        configured: "unknown", authorized: restrictions(p).length === 0 ? "yes" : "no",
        approved: p.vinOverrides.some((o) => o.heads.some((h) => h.profile === "ultrawide-3440x1440" && (h.action === "assign" || h.action === "rollback"))) ? "yes" : "unknown",
        delivering: "no",
        notes: ["Showroom screens use native ultrawide artwork. A 16:9 image is never stretched or cropped to fit.", "Not delivered: customer publication of generated imagery is closed in this build."],
      }}>
        <div className="grid gap-2 sm:grid-cols-2">
          <AdminLinkButton to={adminTabHref("identity")} className="justify-start"><AdminIcon name="building" size="inline" />Dealership identity</AdminLinkButton>
          <AdminLinkButton to={adminTabHref("marketpass-branding")} className="justify-start"><AdminIcon name="qr" size="inline" />MarketPASS Branding</AdminLinkButton>
        </div>
      </Section>

      <Section icon="globe" title="Distribution channels" description="Where approved imagery may appear. A channel the Super Admin has not granted stays off." status={channelsStatus(p)}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {STUDIO_CHANNELS.map(([id, label]) => {
            const ok = channelAuthorized(p, id);
            return (
              <li key={id} className="flex items-center justify-between gap-3 rounded-lg border border-adm-divider px-3 py-1">
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold text-adm-ink">{label}</span>
                  {!ok && <span className="text-[12px] text-adm-muted">Not granted</span>}
                </span>
                <SwitchField label="" ariaLabel={label} checked={ok && draft.channels.includes(id)} disabled={!ok}
                  onChange={(on) => setDraft((d) => ({ ...d, channels: on ? [...d.channels.filter((c) => c !== id), id] : d.channels.filter((c) => c !== id) }))} />
              </li>
            );
          })}
        </ul>
      </Section>

      <VinOverrides p={p} transport={transport} />
    </div>
  );
}

function VinOverrides({ p, transport }: { p: StudioProjection; transport: ReturnType<typeof useImageStudio>["transport"] }) {
  const [open, setOpen] = useState<string | null>(null);
  const selected = p.vinOverrides.find((o) => o.stay === open) ?? null;
  return (
    <Section icon="list" title="Individual VIN overrides" description="Per-vehicle artwork choices for cars in stock now." status={vinStatus(p)}>
      {p.vinOverrides.length === 0 ? (
        <p className="text-[14px] text-adm-muted">No vehicles in stock at this rooftop.</p>
      ) : (
        <ul className="divide-y divide-adm-divider rounded-lg border border-adm-divider">
          {p.vinOverrides.map((o) => {
            const art = o.heads.filter((h) => h.action === "assign" || h.action === "rollback").length;
            return (
              <li key={o.stay}>
                <button type="button" aria-expanded={open === o.stay} onClick={() => setOpen(open === o.stay ? null : o.stay)}
                  className="w-full min-h-[48px] flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-adm-workspace">
                  <span className="min-w-0">
                    <span className="block font-mono text-[14px] text-adm-ink break-all">{o.vin}</span>
                    <span className="text-[13px] text-adm-muted">{o.condition === "cpo" ? "Certified pre-owned" : o.condition === "new" ? "New" : "Used"}</span>
                  </span>
                  <span className="inline-flex items-center gap-2 text-[13px] text-adm-muted">
                    {o.heads.length === 0 ? "No override" : `${o.heads.length} override${o.heads.length === 1 ? "" : "s"}${art ? `, ${art} with artwork` : ""}`}
                    <AdminIcon name={open === o.stay ? "chevron-down" : "chevron-right"} size="inline" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {selected && (
        <div className="rounded-lg border border-adm-divider p-4 space-y-4" aria-label={`Overrides for ${selected.vin}`}>
          {selected.heads.length === 0 && <p className="text-[14px] text-adm-muted">This vehicle has no override. It follows the rooftop settings above.</p>}
          {selected.heads.map((h) => (
            <div key={`${h.channel}-${h.profile}`} className="space-y-2">
              <p className="text-[14px] text-adm-ink"><span className="font-semibold">{STUDIO_CHANNELS.find(([c]) => c === h.channel)?.[1]}</span> · {PROFILE_LABEL[h.profile]} · {h.action === "suppress" ? "Generated artwork suppressed" : h.action === "original" ? "Original photography restored" : h.action === "rollback" ? "Previous reviewed version" : "Reviewed artwork assigned"} · revision {h.revision}</p>
              {(h.action === "assign" || h.action === "rollback") && (transport
                ? <PrivateVinArtworkPreview versionId={h.versionId} profile={h.profile} transport={transport} binding={JSON.stringify([selected.stay, h.versionId, h.revision])} />
                : <p className="text-[13px] text-adm-muted">Private preview is not connected in this build.</p>)}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}
