import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AdminButton, AdminLinkButton } from "@/components/admin/v2/primitives";
import {
  AdminIcon, DraftActionBar, EditorEmpty, LeaveGuardDialog, ScopeLabel, SectionCard, SelectField, SwitchField, deriveDraftBarState, useLeaveGuard, type AdminIconName,
} from "@/components/admin/v3/editor";
import { adminTabHref } from "@/lib/admin/sections";
import type { SavePhase } from "@/lib/admin/useSaveFlow";
import { AdminCommandError } from "@/lib/marketpass/adminTransport";
import { cn } from "@/lib/utils";
import {
  DELIVERY_NOTE, MONTHS, PROFILE_LABEL, STUDIO_CHANNELS, geographicStatus, newVehicleStatus, restrictions, usedStatus, vinStatus,
  type SectionStatus, type StudioProjection, type Tri,
} from "@/lib/marketpass/imageStudio";
import {
  CHANNEL_LABEL, CINEMATIC_CHANNELS, DEFAULT_DOCUMENT, RETAIL_CHANNELS, SEASON_LABEL, changedSections, firstDraftError, cleanStartPreferenceIssue, CUSTOMER_ROOM_HOLD, USED_SOURCE_HOLD, lockReason, restoredOriginal, sameDocument,
  DEFAULT_COMPOSITIONS, DEFAULT_FACADES, type CompositionCatalogEntry, type CompositionPreferences, type FacadeStyle, type FacadePreferences, type NewMode, type Season, type SeasonSelection, type Signage, type StudioDocument, type StudioRead, type UsedMode, type VinOverride,
} from "@/lib/marketpass/studioDocument";
import { NATIVE_SCREEN_PROFILES } from "@/lib/marketpass/nativeScreenProfiles";
import { CLEAN_START_PREVIEW } from "@/lib/marketpass/cleanStartPreview";
import { PrivateVinArtworkPreview } from "../customer/PrivateVinArtworkPreview";
import { useImageStudio, useStudioDocument, type DocumentLoad } from "./marketpass/useImageStudio";

// Documents > MarketPASS > Image Studio. Two server reads: the status
// projection (what is configured, authorized, approved, delivering) and the
// persisted preference document with the Super Admin limits it is validated
// against. Dealer choices sit UNDER the Super Admin's platform and rooftop
// controls and can never widen them; every control is read-only until the
// document route answers, and Save resolves only on a server-confirmed revision.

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

const LockNote = ({ text }: { text: string }) => (
  <span className="mt-1 flex items-start gap-1.5 text-[13px] leading-[18px] text-adm-muted"><AdminIcon name="lock" size="compact" className="mt-[1px] shrink-0" />{text}</span>
);

type Option<T extends string> = { id: T; label: string; detail: ReactNode };
function ChoiceCards<T extends string>({ name, legend, options, value, lock, onChange }: {
  name: string; legend: string; options: Option<T>[]; value: T; lock: (id: T) => string | null; onChange: (id: T) => void;
}) {
  return (
    <fieldset>
      <legend className="sr-only">{legend}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {options.map((o) => {
          const why = lock(o.id);
          const id = `${name}-${o.id}`;
          return (
            <label key={o.id} htmlFor={id} className={cn(
              "flex items-start gap-3 rounded-xl border p-4 min-h-[44px]",
              value === o.id ? "border-adm-primary ring-1 ring-adm-primary bg-adm-primary/5" : "border-adm-divider bg-adm-surface",
              why ? "cursor-not-allowed opacity-80" : "cursor-pointer",
            )}>
              <input id={id} type="radio" name={name} className="mt-1 h-5 w-5 accent-[var(--adm-primary,#1d5fd1)]" checked={value === o.id} disabled={!!why} onChange={() => onChange(o.id)} />
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-adm-ink">{o.label}</span>
                <span className="block text-[13px] leading-[18px] text-adm-muted">{o.detail}</span>
                {why && value !== o.id && <LockNote text={why} />}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function LockedSwitch({ label, checked, lock, onChange, ariaLabel }: { label: string; checked: boolean; lock: string | null; onChange: (v: boolean) => void; ariaLabel?: string }) {
  return (
    <div className="min-w-0">
      <SwitchField label={label} ariaLabel={ariaLabel} checked={checked} disabled={!!lock} onChange={onChange} />
      {lock && <LockNote text={lock} />}
    </div>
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
const SEASON_OPTIONS: Option<SeasonSelection>[] = [
  { id: "year-round", label: "Year-round scenery", detail: "One neutral, season-free background all year." },
  { id: "default", label: "Follow the rooftop's season (default)", detail: "Scenery changes with this rooftop's verified local season." },
  { id: "manual", label: "Choose a season", detail: "Hold one approved seasonal variant for this rooftop's verified region." },
];
const SIGNAGE_OPTIONS: Option<Signage>[] = [
  { id: "none", label: "No signage", detail: "Scenery without dealership signage." },
  { id: "dealer-name", label: "Dealership name", detail: "Your name from Dealership identity on the showroom sign." },
  { id: "dealer-logo", label: "Dealership logo", detail: "Your logo from MarketPASS Branding on the showroom sign." },
];

const FACADE_OPTIONS: Record<keyof FacadePreferences, Option<FacadeStyle>[]> = {
  marketpass: [
    { id: "default", label: "Existing default", detail: "Keep the existing selection and original-photo fallback." },
    { id: "straight-on", label: "MarketPASS Classic", detail: "Straight-on dealership, data-safe hero area, locked vehicle camera." },
    { id: "angled", label: "MarketPASS Signature", detail: "Angled dealership, the same locked vehicle camera and data-safe hero area." },
  ],
  retailInventory: [
    { id: "default", label: "Existing default", detail: "Keep the existing selection and original-photo fallback." },
    { id: "straight-on", label: "Inventory OEM Classic", detail: "Frontal dealership and centered retail vehicle." },
    { id: "angled", label: "Inventory OEM Signature", detail: "Angled dealership with the same calibrated retail vehicle camera." },
  ],
};
const FAMILY_KEY = { marketpass: "cinematic", retailInventory: "retail-inventory" } as const;
const WHEELS_LABEL = { straight: "Straight wheels", turned: "Turned front wheels" } as const;
const ANGLE_LABEL = { "straight-on": "Straight-on building", angled: "Angled building" } as const;
const titleCase = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

function compositionOption(c: CompositionCatalogEntry): Option<string> {
  const facts = [ANGLE_LABEL[c.buildingAngle], WHEELS_LABEL[c.wheels], ...(c.scene ? [`${titleCase(c.scene)} scene`] : []), ...(c.anchor ? [`${titleCase(c.anchor)} anchor`] : [])];
  return {
    id: c.code, label: `${c.code} ${c.label}`,
    detail: (
      <>
        <span className="block" data-composition-facts>{facts.join(" · ")}</span>
        {c.calibration === "pending-spec" && (
          <span className="mt-1 block" data-composition-pending>Camera geometry is pending the master-artwork specification, so vehicles keep original photography until masters exist.</span>
        )}
      </>
    ),
  };
}

function ScreenRequirements({ catalog, selected }: { catalog: CompositionCatalogEntry[]; selected: CompositionPreferences }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(["marketpass", "retailInventory"] as const).map((surface) => {
        const entry = catalog.find((c) => c.code === selected[surface]);
        return (
          <div key={surface} className="rounded-lg border border-adm-divider p-3">
            <p className="text-[14px] font-semibold text-adm-ink">{surface === "marketpass" ? "MarketPASS" : "Retail inventory"}{entry ? ` · ${entry.code}` : ""}</p>
            {entry ? (
              <dl className="mt-2 space-y-2 text-[13px]">
                {entry.deviceProfiles.map((id) => {
                  const profile = NATIVE_SCREEN_PROFILES.find((x) => x.id === id);
                  return (
                    <div key={id} className="flex flex-wrap justify-between gap-x-3">
                      <dt className="text-adm-muted">{profile?.device ?? id}</dt>
                      <dd className="font-medium tabular-nums text-adm-ink">{profile ? `${profile.width} × ${profile.height}` : "Size not listed"}</dd>
                    </div>
                  );
                })}
              </dl>
            ) : (
              <p className="mt-2 text-[13px] text-adm-muted">Original photography. No composition is chosen, so no native master is required.</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

const PROFILE_GROUPS = [
  ["marketpass-signature", "MarketPASS"],
  ["inventory-oem-classic", "Retail OEM Classic"],
  ["inventory-oem-signature", "Retail OEM Signature"],
  ["customer-room-signature", "Customer Room"],
] as const;

const NOT_CONNECTED: Record<Exclude<DocumentLoad["status"], "ready">, string> = {
  off: "Saving is not connected in this build.",
  loading: "Reading your saved settings…",
  denied: "Access to your saved settings was refused by the server.",
  unavailable: "Your saved settings could not be read from the server.",
  invalid: "The saved settings answer did not pass validation.",
};

const fromProjection = (p: StudioProjection): StudioDocument => ({
  ...DEFAULT_DOCUMENT,
  newMode: p.preferences?.newMode ?? "original", usedMode: p.preferences?.usedMode ?? "original", cpoMode: p.preferences?.cpoMode ?? "original",
  channels: p.preferences ? p.preferences.channels.filter((c) => c in CHANNEL_LABEL) : [],
  season: { selection: p.preferences?.seasonMode === "automatic" ? "default" : "year-round", manualSeason: null },
});

export default function MarketpassImageStudioView() {
  const load = useImageStudio();
  const doc = useStudioDocument(load.status === "ready" ? load.transport : null, load.status === "ready" ? load.projection.store.id : null);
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
  const read = doc.load.status === "ready" ? doc.load.read : null;
  const key = JSON.stringify([load.projection.store.id, read ? "ready" : doc.load.status]);
  return <StudioBody key={key} p={load.projection} storeName={load.storeName} transport={load.transport} fixture={load.fixture} read={read}
    docStatus={doc.load.status} reload={doc.reload} save={doc.save} />;
}

function StudioBody({ p, storeName, transport, fixture, read, docStatus, reload, save }: {
  p: StudioProjection; storeName: string | null; transport: ReturnType<typeof useImageStudio>["transport"]; fixture: boolean;
  read: StudioRead | null; docStatus: DocumentLoad["status"]; reload: () => Promise<void>; save: (rev: string, d: StudioDocument) => Promise<string>;
}) {
  const savedKey = JSON.stringify(read?.document ?? fromProjection(p));
  const saved = useMemo(() => JSON.parse(savedKey) as StudioDocument, [savedKey]);
  const [draft, setDraft] = useState<StudioDocument>(saved);
  const [phase, setPhase] = useState<SavePhase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [confirmedRevision, setConfirmedRevision] = useState<string | null>(null);
  const editable = !!read?.canEdit;
  const dirty = editable && !sameDocument(draft, saved);
  const guard = useLeaveGuard(dirty);
  const blocked = read ? read.limits.restrictions.map((r) => r.message) : restrictions(p);
  const l = read?.limits;
  const lock = (allowed: boolean) => (read ? lockReason(read, allowed) : NOT_CONNECTED[docStatus === "ready" ? "off" : docStatus]);
  const edit = (f: (d: StudioDocument) => StudioDocument) => { setDraft(f); if (phase === "saved" || phase === "failed") setPhase("idle"); };
  const firstError = cleanStartPreferenceIssue(draft, saved) ?? firstDraftError(draft);

  useEffect(() => { setDraft(saved); }, [saved, read?.revision]);
  useEffect(() => { if (confirmedRevision && read?.revision === confirmedRevision) setPhase("saved"); }, [confirmedRevision, read?.revision]);

  const doSave = async () => {
    if (!read || firstError) return;
    setPhase("saving"); setMessage(null);
    try {
      // Older servers do not yet accept the facade extension.
      const payload = { ...draft };
      if (!read.limits.facades) delete payload.facades;
      if (!read.limits.compositions) delete payload.compositions;
      const rev = await save(read.revision, payload);
      setConfirmedRevision(rev);
      await reload();
    } catch (e) {
      const err = e instanceof AdminCommandError ? e : new AdminCommandError("unavailable", "The server did not answer.");
      setPhase(err.kind === "stale" ? "conflict" : "failed");
      setMessage(err.kind === "stale" ? "Image Studio was changed by someone else since you opened it. Reload to see the saved settings, then make your change again" : err.message);
    }
  };
  const bar = deriveDraftBarState({ phase, dirty, changeCount: changedSections(draft, saved).length, firstError, message });

  const famStatus = (on: boolean, allowed: boolean | undefined, approved: Tri): SectionStatus => ({
    configured: read ? (on ? "yes" : "no") : "unknown", authorized: allowed === undefined ? "unknown" : allowed ? "yes" : "no", approved, delivering: "no", notes: [DELIVERY_NOTE],
  });
  const artworkFor = (family: string): Tri => (read ? (read.inventory.some((i) => i.artwork.some((a) => a.family === family)) ? "yes" : "no") : "unknown");
  const channelSwitch = (id: string, label: string, familyOn: boolean, familyName: string) => {
    const why = lock(!!l?.channels.includes(id)) ?? (id === "customer-room" ? CUSTOMER_ROOM_HOLD : familyOn ? null : `Turn on ${familyName} first.`);
    return (
      <li key={id} className="rounded-lg border border-adm-divider px-3 py-1">
        <LockedSwitch label={label} ariaLabel={label} checked={draft.channels.includes(id)} lock={draft.channels.includes(id) && editable ? null : why}
          onChange={(on) => edit((d) => ({ ...d, channels: on ? [...d.channels.filter((c) => c !== id), id] : d.channels.filter((c) => c !== id) }))} />
      </li>
    );
  };
  const climate = l?.climate;
  const noSnow = climate?.verified && l && !l.manualSeasons.includes("winter");

  return (
    <div className="space-y-4 pb-24 dark:rounded-2xl dark:bg-adm-workspace dark:p-4 dark:text-adm-ink" data-mp-admin>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <ScopeLabel scope="rooftop" rooftopName={storeName ?? "This rooftop"} source={(read?.saved ?? !!p.preferences) ? "custom" : "inherited"} />
        <span className="inline-flex items-center gap-1.5 text-[13px] text-adm-muted"><AdminIcon name="shield-check" size="inline" />Your role: <span className="font-semibold text-adm-ink">{(read?.role ?? p.role).replace(/_/g, " ")}</span>{fixture && <span className="ml-2 rounded bg-adm-workspace px-1.5 py-0.5 border border-adm-divider">Design fixture</span>}</span>
      </div>

      {blocked.length > 0 && (
        <div role="alert" className="rounded-xl border border-adm-warning/40 bg-adm-warning-bg px-4 py-3 sm:px-5">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-adm-warning"><AdminIcon name="lock" size="card" />Restricted above your settings</p>
          <ul className="mt-2 space-y-1 text-[14px] leading-[20px] text-adm-ink list-disc pl-6">{blocked.map((b) => <li key={b}>{b}</li>)}</ul>
          <p className="mt-2 text-[13px] text-adm-muted">Super Admin and subscription controls always win. Your choices are kept but cannot turn anything on while these apply.</p>
        </div>
      )}

      <div role="note" className="rounded-xl border border-adm-divider bg-adm-selected px-4 py-3 sm:px-5 flex items-start gap-3">
        <AdminIcon name={read ? "save" : "eye"} size="card" className="mt-0.5 text-adm-primary shrink-0" />
        <div className="min-w-0 flex-1 text-[14px] leading-[20px] text-adm-ink">
          {read ? (
            <>
              <p><span className="font-semibold">{read.saved ? `Saved settings, revision ${read.revision}.` : "Not saved yet: these are the platform defaults."}</span>{" "}
                {editable ? "Changes take effect only after the server confirms the save." : "Read only: only dealer administrators can change Image Studio."}</p>
              <p className="mt-1 text-[13px] text-adm-muted">Current against the Super Admin controls: {read.current === null ? "Unknown (never saved)" : read.current ? "yes" : "no, save again to re-apply"}.{confirmedRevision && phase === "saved" ? ` Server confirmed revision ${confirmedRevision}.` : ""}</p>
            </>
          ) : (
            <p><span className="font-semibold">Showing your saved choices.</span> {NOT_CONNECTED[docStatus === "ready" ? "off" : docStatus]} Controls stay read-only and nothing changes for customers.</p>
          )}
          <p className="mt-1 text-[13px] text-adm-muted">Each card shows four separate facts: whether you configured it, whether it is authorized, whether reviewed artwork exists, and whether customers see it.</p>
        </div>
      </div>

      <SectionCard icon="globe" title="New artwork program" description="Planning only. These are the six target background versions, not saved rooftop selections.">
        <p role="status" className="rounded-lg border border-adm-divider p-3 text-[14px] text-adm-ink">New artwork generation and customer delivery remain locked until system certification and owner authorization. Previously generated artwork is excluded from the new program.</p>
        <div className="grid gap-3 sm:grid-cols-3" aria-label="Planned background versions">
          {CLEAN_START_PREVIEW.groups.map(({ name, versions, status }) => (
            <div key={name} className="rounded-lg border border-adm-divider p-3">
              <h4 className="text-[14px] font-semibold text-adm-ink">{name}</h4>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-adm-ink">{versions.map((version) => <li key={version}>{version}</li>)}</ol>
              <p className="mt-2 text-[13px] text-adm-muted">{status}</p>
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-adm-divider p-3">
          <h4 className="text-[14px] font-semibold text-adm-ink">Separate Customer Room native canvases</h4>
          <dl className="mt-2 space-y-1 text-[13px]">{CLEAN_START_PREVIEW.roomProfiles.map((profile) => (
            <div key={profile.id} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-adm-muted">{profile.device}{profile.id === "cr-showroom" ? " (optional; renderer review required)" : ""}</dt>
              <dd className="tabular-nums text-adm-ink">{profile.width} × {profile.height}</dd>
            </div>
          ))}</dl>
        </div>
        <p className="text-[13px] text-adm-muted">No settings are changed by this preview. Existing original photography stays available; the initial new program excludes representative used/CPO imagery. Customer Room cannot borrow MarketPASS profiles.</p>
      </SectionCard>

      <Section icon="car" title="New vehicle factory imagery" description="Use approved factory artwork for new vehicles instead of lot photos." status={newVehicleStatus(p)}>
        <ChoiceCards name="studio-new" legend="New vehicles" options={NEW_OPTIONS} value={draft.newMode}
          lock={(m) => lock(!!l?.newModes.includes(m))} onChange={(m) => edit((d) => ({ ...d, newMode: m }))} />
      </Section>

      <Section icon="image" title="Pre-owned actual vehicle photography" description="How used vehicles are pictured. The dealership's original photos are always kept." status={usedStatus(p, false)}>
        <ChoiceCards name="studio-used" legend="Used vehicles" options={USED_OPTIONS} value={draft.usedMode}
          lock={(m) => lock(!!l?.usedModes.includes(m)) ?? ((m === "representative" || m === "intelligent") ? USED_SOURCE_HOLD : null)} onChange={(m) => edit((d) => ({ ...d, usedMode: m }))} />
      </Section>

      <Section icon="award" title="Certified pre-owned vehicles" description="Set separately from used vehicles. Off until you opt in." status={usedStatus(p, true)}>
        <ChoiceCards name="studio-cpo" legend="Certified pre-owned" options={USED_OPTIONS} value={draft.cpoMode}
          lock={(m) => lock(!!l?.cpoModes.includes(m)) ?? ((m === "representative" || m === "intelligent") ? USED_SOURCE_HOLD : null)} onChange={(m) => edit((d) => ({ ...d, cpoMode: m }))} />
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
          <p className="flex items-start gap-2 rounded-lg border border-dashed border-adm-border px-4 py-3 text-[14px] text-adm-ink"><AdminIcon name="help" size="inline" className="mt-[1px] text-adm-muted" />Climate: Unknown. No verified climate for this rooftop yet. A Florida or Arizona store never receives a snow scene, and an unverified store gets neutral scenery only.</p>
        )}
      </Section>

      <Section icon="sun" title="Seasonal backgrounds" description="Year-round, the rooftop's own season, or one season you choose." status={{
        configured: read ? (saved.season.selection === "year-round" ? "no" : "yes") : "unknown",
        authorized: l ? (l.seasonSelections.length > 1 ? "yes" : "no") : "unknown", approved: l ? (l.manualSeasons.length > 0 ? "yes" : "no") : "unknown", delivering: "no",
        notes: [climate?.verified ? `Current season at this rooftop: ${climate.season}.` : "Current season: Unknown until the rooftop climate is verified.", DELIVERY_NOTE],
      }}>
        <ChoiceCards name="studio-season" legend="Seasonal backgrounds" options={SEASON_OPTIONS} value={draft.season.selection}
          lock={(s) => lock(!!l?.seasonSelections.includes(s))} onChange={(s) => edit((d) => ({ ...d, season: { selection: s, manualSeason: s === "manual" ? d.season.manualSeason ?? l?.manualSeasons[0] ?? null : null } }))} />
        {draft.season.selection === "manual" && (
          <label className="block max-w-[360px] text-[14px] font-semibold text-adm-ink">Season to show
            <SelectField className="mt-1" value={draft.season.manualSeason ?? ""} disabled={!editable} onChange={(e) => edit((d) => ({ ...d, season: { selection: "manual", manualSeason: (e.target.value || null) as Season | null } }))}>
              <option value="">Choose a season</option>
              {(l?.manualSeasons ?? []).map((s) => <option key={s} value={s}>{SEASON_LABEL[s]}</option>)}
            </SelectField>
          </label>
        )}
        {noSnow && <p className="text-[13px] text-adm-muted">Snow scenes are not offered here: the verified climate for this rooftop has no approved winter artwork.</p>}
      </Section>

      <Section icon="paintbrush" title="Dealership branding and showroom signage" description="Artwork uses your existing identity and MarketPASS Branding choices." status={{
        configured: read ? (saved.branding.signage !== "none" || saved.branding.showroomUltrawide ? "yes" : "no") : "unknown",
        authorized: l ? (l.signage.length > 1 ? "yes" : "no") : "unknown",
        approved: p.vinOverrides.some((o) => o.heads.some((h) => h.profile === "ultrawide-3440x1440" && (h.action === "assign" || h.action === "rollback"))) ? "yes" : "unknown",
        delivering: "no",
        notes: ["Showroom screens use native ultrawide artwork. A 16:9 image is never stretched or cropped to fit.", DELIVERY_NOTE],
      }}>
        <ChoiceCards name="studio-signage" legend="Showroom signage" options={SIGNAGE_OPTIONS} value={draft.branding.signage}
          lock={(s) => lock(!!l?.signage.includes(s))} onChange={(s) => edit((d) => ({ ...d, branding: { ...d.branding, signage: s } }))} />
        <LockedSwitch label="Native ultrawide artwork for showroom screens" checked={draft.branding.showroomUltrawide}
          lock={draft.branding.showroomUltrawide && editable ? null : lock(!!l?.showroomUltrawide)} onChange={(on) => edit((d) => ({ ...d, branding: { ...d.branding, showroomUltrawide: on } }))} />
        <div className="grid gap-2 sm:grid-cols-2">
          <AdminLinkButton to={adminTabHref("identity")} className="justify-start"><AdminIcon name="building" size="inline" />Dealership identity</AdminLinkButton>
          <AdminLinkButton to={adminTabHref("marketpass-branding")} className="justify-start"><AdminIcon name="qr" size="inline" />MarketPASS Branding</AdminLinkButton>
        </div>
      </Section>

      <Section icon="globe" title="Distribution channels" description="MarketPASS cinematic imagery. Existing Customer Room preferences may be turned off; new Customer Room artwork settings stay held until its separate native compositions are approved." status={famStatus(saved.families.cinematic, l?.families.cinematic, artworkFor("cinematic"))}>
        <LockedSwitch label="Use cinematic imagery" checked={draft.families.cinematic} lock={draft.families.cinematic && editable ? null : lock(!!l?.families.cinematic)}
          onChange={(on) => edit((d) => ({ ...d, families: { ...d.families, cinematic: on }, channels: on ? d.channels : d.channels.filter((c) => !CINEMATIC_CHANNELS.some(([x]) => x === c)) }))} />
        <ul className="grid gap-2 sm:grid-cols-2">{CINEMATIC_CHANNELS.map(([id, label]) => channelSwitch(id, label, draft.families.cinematic, "cinematic imagery"))}</ul>
      </Section>

      <Section icon="package" title="Retail Inventory Photography" description="Clean, consistent inventory photography for AutoLabels, AutoFilm and My Domain inventory, website detail and search pages, and authorized feeds. Never substituted with cinematic artwork." status={famStatus(saved.families.retailInventory, l?.families.retailInventory, artworkFor("retail-inventory"))}>
        <LockedSwitch label="Use retail inventory photography" checked={draft.families.retailInventory} lock={draft.families.retailInventory && editable ? null : lock(!!l?.families.retailInventory)}
          onChange={(on) => edit((d) => ({ ...d, families: { ...d.families, retailInventory: on }, channels: on ? d.channels : d.channels.filter((c) => !RETAIL_CHANNELS.some(([x]) => x === c)) }))} />
        <ul className="grid gap-2 sm:grid-cols-2">{RETAIL_CHANNELS.map(([id, label]) => channelSwitch(id, label, draft.families.retailInventory, "retail inventory photography"))}</ul>
      </Section>

      <SectionCard icon="globe" title="Dealership background composition" description="Independent rooftop preferences. Changing the building never changes the locked vehicle camera.">
        <div className="space-y-4">
          {(["marketpass", "retailInventory"] as const).map((surface) => {
            const family = FAMILY_KEY[surface];
            const entries = (l?.compositionCatalog ?? []).filter((c) => c.family === family);
            const code = draft.compositions?.[surface] ?? "default";
            const chosen = entries.find((c) => c.code === code);
            const surfaceName = surface === "marketpass" ? "MarketPASS" : "Retail inventory";
            const compositionLock = (c: CompositionCatalogEntry) => {
              const allowed = !!l?.compositions?.[surface].includes(c.code);
              const why = l?.compositions ? lock(allowed) : "Approved compositions are not connected on this server.";
              if (why && !allowed && !c.enabled && read?.canEdit) return "Turned off by the Super Admin.";
              if (!why && !(surface === "marketpass" ? draft.families.cinematic : draft.families.retailInventory)) return surface === "marketpass" ? "Turn on cinematic imagery first." : "Turn on retail inventory photography first.";
              if (!why && surface === "marketpass" && !draft.channels.includes("marketpass")) return "Choose the MarketPASS channel first. Customer Room is not a substitute.";
              return why;
            };
            return (
              <div key={surface} className="space-y-3">
                <p className="text-[15px] font-semibold text-adm-ink">{surfaceName}</p>
                {entries.length > 0 && (
                  <ChoiceCards name={`studio-composition-${surface}`} legend={`${surfaceName} approved composition`}
                    options={[{ id: "default", label: "Default", detail: "Original photography. No approved composition is applied." }, ...entries.map(compositionOption)]}
                    value={code}
                    lock={(id) => id === "default" ? lock(true) : compositionLock(entries.find((c) => c.code === id) as CompositionCatalogEntry)}
                    onChange={(id) => edit((d) => ({
                      ...d,
                      compositions: { ...DEFAULT_COMPOSITIONS, ...d.compositions, [surface]: id },
                      facades: { ...DEFAULT_FACADES, ...d.facades, [surface]: entries.find((c) => c.code === id)?.buildingAngle ?? "default" },
                    }))} />
                )}
                <ChoiceCards name={`studio-facade-${surface}`} legend={surface === "marketpass" ? "MarketPASS building style" : "Retail inventory building style"}
                  options={FACADE_OPTIONS[surface].filter((o) => surface !== "marketpass" || o.id !== "straight-on" || !l?.compositions || l.facades?.marketpass.includes("straight-on") || draft.facades?.marketpass === "straight-on")} value={chosen ? chosen.buildingAngle : draft.facades?.[surface] ?? "default"}
                  lock={(style) => chosen ? `Set by ${chosen.code}: the building angle follows the chosen composition.` : l?.facades ? lock(l.facades[surface].includes(style)) : "Background composition settings are not connected on this server."}
                  onChange={(style) => edit((d) => ({ ...d, facades: { ...DEFAULT_FACADES, ...d.facades, [surface]: style } }))} />
              </div>
            );
          })}
          <p className="text-[13px] text-adm-muted">Saving a style does not authorize artwork, change a renderer or enable customer delivery. A matching native master, current approvals and a reviewed screen mapping are still required.</p>
        </div>
      </SectionCard>
      <SectionCard icon="package" title="Native screen artwork profiles" description="Candidate master requirements, not uploaded artwork or production certification. No cropping, stretching or upscaling to another profile.">
        {l?.compositionCatalog ? (
          <>
            <ScreenRequirements catalog={l.compositionCatalog} selected={{ ...DEFAULT_COMPOSITIONS, ...draft.compositions }} />
            <p className="mt-3 text-[13px] text-adm-muted">A screen without its own approved master falls back to the original dealer photo. No other size is substituted, cropped, stretched or upscaled to stand in for it.</p>
          </>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {PROFILE_GROUPS.map(([family, label]) => (
                <div key={family} className="rounded-lg border border-adm-divider p-3">
                  <p className="text-[14px] font-semibold text-adm-ink">{label}</p>
                  <dl className="mt-2 space-y-2 text-[13px]">
                    {NATIVE_SCREEN_PROFILES.filter((profile) => profile.family === family).map((profile) => (
                      <div key={profile.id} className="flex flex-wrap justify-between gap-x-3">
                        <dt className="text-adm-muted">{profile.device}</dt>
                        <dd className="font-medium tabular-nums text-adm-ink">{profile.width} × {profile.height}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[13px] text-adm-muted">The existing 3:2 MarketPASS scene and Customer Room banner formats are separate from the new REF-02 layouts. Mobile REF-02, desktop wide and showroom variants require renderer review before use. Dealership signage is measured independently for each final composition.</p>
          </>
        )}
      </SectionCard>

      <VinOverrides p={p} transport={transport} read={read} draft={draft} editable={editable} lock={lock(!!l?.vinOverrides)}
        onChange={(v) => edit((d) => ({ ...d, vinOverrides: v }))} />

      <SectionCard icon="history" title="Restore original photography" description="Return every choice on this page to the dealership's own photographs, with no seasonal scenery, signage or overrides.">
        <div className="flex flex-wrap items-center gap-3">
          <AdminButton variant="secondary" disabled={!editable || sameDocument(draft, restoredOriginal())} onClick={() => edit(() => restoredOriginal())}>
            <AdminIcon name="refresh" size="inline" />Restore original photography</AdminButton>
          <span className="text-[13px] text-adm-muted">{editable ? "Takes effect when you save." : lock(true) ?? ""}</span>
        </div>
      </SectionCard>

      {editable && (
        <DraftActionBar state={bar} reviewLabel="Save changes" onReview={() => void doSave()} onRetry={() => void doSave()} retryDisabled={!!firstError}
          onDiscard={() => { setDraft(saved); setPhase("idle"); setMessage(null); }}
          onRefresh={() => { setPhase("idle"); setMessage(null); void reload(); }} />
      )}
      <LeaveGuardDialog open={guard.pending} onStay={guard.stay} onLeave={guard.leave} />
    </div>
  );
}

const choiceText = (o: VinOverride) => (o.choice === "original" ? "Original photography" : "Approved artwork");

function VinOverrides({ p, transport, read, draft, editable, lock, onChange }: {
  p: StudioProjection; transport: ReturnType<typeof useImageStudio>["transport"]; read: StudioRead | null; draft: StudioDocument; editable: boolean; lock: string | null; onChange: (v: VinOverride[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [channel, setChannel] = useState("");
  const [choice, setChoice] = useState<"original" | "artwork">("original");
  const [art, setArt] = useState("");
  const rows = read ? read.inventory.map((i) => ({ stay: i.stayId, vin: i.vin, condition: i.condition })) : p.vinOverrides.map((o) => ({ stay: o.stay, vin: o.vin, condition: o.condition }));
  const selected = rows.find((o) => o.stay === open) ?? null;
  const heads = p.vinOverrides.find((o) => o.stay === open)?.heads ?? [];
  const stock = read?.inventory.find((i) => i.stayId === open) ?? null;
  const mine = draft.vinOverrides.filter((o) => o.stayId === open);
  const artChoices = channel === "customer-room" ? [] : stock?.artwork.filter((a) => a.channel === channel) ?? [];
  const channels = (read?.limits.channels ?? []).filter((c) => !mine.some((o) => o.channel === c));
  const canAdd = editable && !lock && !!stock && !!channel && (choice === "original" || (channel !== "customer-room" && artChoices.some(a => a.renditionId === art)));
  return (
    <Section icon="list" title="Individual VIN overrides" description="Per-vehicle choices for cars in stock now: keep the original photos, or pick approved artwork made for this exact VIN." status={vinStatus(p)}>
      {rows.length === 0 ? (
        <p className="text-[14px] text-adm-muted">No vehicles in stock at this rooftop.</p>
      ) : (
        <ul className="divide-y divide-adm-divider rounded-lg border border-adm-divider">
          {rows.map((o) => {
            const n = draft.vinOverrides.filter((x) => x.stayId === o.stay).length;
            const h = p.vinOverrides.find((x) => x.stay === o.stay)?.heads.length ?? 0;
            return (
              <li key={o.stay}>
                <button type="button" aria-expanded={open === o.stay} onClick={() => { setOpen(open === o.stay ? null : o.stay); setChannel(""); setChoice("original"); setArt(""); }}
                  className="w-full min-h-[48px] flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-adm-workspace">
                  <span className="min-w-0">
                    <span className="block font-mono text-[14px] text-adm-ink break-all">{o.vin}</span>
                    <span className="text-[13px] text-adm-muted">{o.condition === "cpo" ? "Certified pre-owned" : o.condition === "new" ? "New" : "Used"}</span>
                  </span>
                  <span className="inline-flex items-center gap-2 text-[13px] text-adm-muted">
                    {read ? (n === 0 ? "No override" : `${n} override${n === 1 ? "" : "s"}`) : (h === 0 ? "No override" : `${h} override${h === 1 ? "" : "s"}`)}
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
          {read && (
            <div className="space-y-3">
              {mine.length === 0 && <p className="text-[14px] text-adm-muted">This vehicle has no override. It follows the rooftop settings above.</p>}
              {mine.length > 0 && (
                <ul className="space-y-2">
                  {mine.map((o) => (
                    <li key={o.channel} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-adm-divider px-3 py-2">
                      <span className="text-[14px] text-adm-ink"><span className="font-semibold">{CHANNEL_LABEL[o.channel] ?? o.channel}</span> · {choiceText(o)}</span>
                      {editable && <AdminButton variant="secondary" onClick={() => onChange(draft.vinOverrides.filter((x) => !(x.stayId === o.stayId && x.channel === o.channel)))}>Remove</AdminButton>}
                    </li>
                  ))}
                </ul>
              )}
              {editable && !lock ? (
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
                  <label className="block text-[14px] font-semibold text-adm-ink">Channel
                    <SelectField className="mt-1" value={channel} onChange={(e) => { setChannel(e.target.value); setChoice("original"); setArt(""); }}>
                      <option value="">Choose a channel</option>{channels.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c] ?? c}</option>)}
                    </SelectField>
                  </label>
                  <label className="block text-[14px] font-semibold text-adm-ink">Show
                    <SelectField className="mt-1" value={choice} onChange={(e) => setChoice(e.target.value as "original" | "artwork")}>
                      <option value="original">Original photography</option>
                      <option value="artwork" disabled={artChoices.length === 0}>Approved artwork for this VIN</option>
                    </SelectField>
                  </label>
                  <label className="block text-[14px] font-semibold text-adm-ink">Artwork
                    <SelectField className="mt-1" value={art} disabled={choice !== "artwork"} onChange={(e) => setArt(e.target.value)}>
                      <option value="">{artChoices.length ? "Choose approved artwork" : "None approved for this VIN and channel"}</option>
                      {artChoices.map((a) => <option key={a.renditionId} value={a.renditionId}>{PROFILE_LABEL[a.profile as keyof typeof PROFILE_LABEL] ?? a.profile}</option>)}
                    </SelectField>
                  </label>
                  {channel === "customer-room" && <p className="text-[13px] text-adm-muted sm:col-span-4">{CUSTOMER_ROOM_HOLD}</p>}
                  <AdminButton variant="primary" disabled={!canAdd} onClick={() => { if (!stock) return; onChange([...draft.vinOverrides, { stayId: stock.stayId, vin: stock.vin, channel, choice, renditionId: choice === "artwork" ? art : null }]); setChannel(""); setArt(""); setChoice("original"); }}>Add override</AdminButton>
                </div>
              ) : (lock && <LockNote text={lock} />)}
            </div>
          )}
          {heads.length > 0 && <p className="text-[13px] font-semibold text-adm-ink">Currently assigned by the server</p>}
          {!read && heads.length === 0 && <p className="text-[14px] text-adm-muted">This vehicle has no override. It follows the rooftop settings above.</p>}
          {heads.map((h) => (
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
