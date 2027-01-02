import { useEffect, useState } from "react";
import { AdminButton } from "@/components/admin/v2/primitives";
import { AdminIcon, EditorEmpty, LeaveGuardDialog, SectionCard, SelectField, useLeaveGuard } from "@/components/admin/v3/editor";
import { useViewFixture } from "@/lib/admin/dataSource";
import {
  CONDITIONS, CONDITION_KEYS, CONDITION_LABEL, FLAG_KEYS, LIMIT_LABEL, MODE_KEYS, MODE_OPTIONS, SETTING_LABEL, SOURCE_LABEL, parseGroupSettings, parseScope, parseStoreSettings, valueLabel, when, accountId,
  type Condition, type FlagKey, type GroupSettings, type HistoryEntry, type MediaScope, type ModeKey, type SettingsDocument, type StoreSettings,
} from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { cn } from "@/lib/utils";
import { CommandNotice, ReasonDialog, type ReasonRequest } from "../../../platformConsole/views/marketpass/controls";
import { useAdminResource, useAdminWrite, type Resource } from "../../../platformConsole/views/marketpass/admin/useAdminResource";
import { useMarketpassTransport } from "./marketpass/useMarketpassTransport";

// Documents > MarketPASS > Imagery settings. The dealer group's settings and each
// rooftop's overrides. The server decides which rooftops this account sees, what
// may be saved and what is in effect; this screen only draws those answers.

export const IMAGERY_SETTINGS_VIEW_ID = "marketpass-imagery-settings";
export interface ImagerySettingsFixture { transport: AdminTransport }

type Key = ModeKey | FlagKey;
type Level = { kind: "group" | "store"; id: string };
const KEYS: Key[] = [...MODE_KEYS, ...FLAG_KEYS];
const conditionOf = (k: Key): Condition | null => CONDITIONS.find((c) => CONDITION_KEYS[c].mode === k || CONDITION_KEYS[c].flag === k) ?? null;
const opening = (v: string | boolean | null) => v === true || v === "factory" || v === "actual-enhanced";

/** Why the server would refuse this value, or null where it would take it. */
function refusedBecause(k: Key, v: string | boolean | null, open: Record<Condition, boolean>, grants: StoreSettings["rooftopGrants"] | undefined): string | null {
  const c = conditionOf(k);
  if (c && !open[c] && opening(v)) return "Closed by the platform.";
  if (grants === undefined) return null;
  if (k === "usedMode" && v === "actual-enhanced" && !grants?.usedEnhancement) return "The Super Admin has not granted used photo enhancement to this rooftop.";
  if (k === "cpoMode" && v === "actual-enhanced" && !(grants?.usedEnhancement && grants.cpo)) return "The Super Admin has not granted certified pre-owned enhancement to this rooftop.";
  if (k === "cpoEligible" && v === true && !grants?.cpo) return "The Super Admin has not granted certified pre-owned artwork to this rooftop.";
  return null;
}

const Chip = ({ children, icon = "info" }: { children: React.ReactNode; icon?: "info" | "lock" | "check-circle" | "building" | "layers" | "globe" | "ban" }) => (
  <span className="inline-flex items-center gap-1.5 rounded-md border border-adm-divider bg-adm-workspace px-2 py-[3px] text-[13px] font-semibold leading-[18px] text-adm-ink"><AdminIcon name={icon} size="compact" />{children}</span>
);
const SOURCE_ICON = { rooftop: "building", group: "layers", platform: "globe" } as const;

function Note({ children, lock }: { children: React.ReactNode; lock?: boolean }) {
  return <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-[18px] text-adm-muted"><AdminIcon name={lock ? "lock" : "info"} size="compact" className="mt-[1px] shrink-0" /><span>{children}</span></p>;
}

function Row({ k, open, current, draft, stored, grants, editable, onChange }: {
  k: Key; open: Record<Condition, boolean>; current: React.ReactNode; draft: string | boolean | null; stored: string | boolean | null;
  grants: StoreSettings["rooftopGrants"] | undefined; editable: boolean; onChange: (v: string | boolean | null) => void;
}) {
  const c = conditionOf(k);
  const closed = c !== null && !open[c];
  const isFlag = (FLAG_KEYS as readonly string[]).includes(k);
  const options: Array<string | boolean> = isFlag ? [true, false] : [...MODE_OPTIONS[k as ModeKey]];
  const stale = editable ? refusedBecause(k, stored, open, grants) : null;
  const blocked = options.map((o) => refusedBecause(k, o, open, grants)).find(Boolean);
  const name = SETTING_LABEL[k];
  return (
    <div role="group" aria-label={name} data-setting={k} className="grid gap-3 border-b border-adm-divider pb-4 last:border-b-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)] md:items-start">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold text-adm-ink">{name}</p>
        {current}
      </div>
      <div className="min-w-0">
        {closed ? (
          <div data-closed className="rounded-md border border-dashed border-adm-border bg-adm-workspace px-3 py-2">
            <p className="flex items-start gap-1.5 text-[14px] font-semibold text-adm-ink"><AdminIcon name="lock" size="inline" className="mt-[1px] shrink-0" />Closed by the platform</p>
            <p className="text-[13px] leading-[18px] text-adm-muted">The Super Admin has closed {CONDITION_LABEL[c].toLowerCase()} vehicle artwork, so this cannot be changed here.</p>
          </div>
        ) : !editable ? <p className="text-[14px] text-adm-muted">Read only. Own value: {stored === null ? "not set" : valueLabel(stored)}.</p> : (
          <>
            <SelectField className="min-h-[44px]" aria-label={`Set ${name.toLowerCase()}`} value={draft === null ? "" : String(draft)} onChange={(e) => { const v = e.target.value; onChange(v === "" ? null : isFlag ? v === "true" : v); }}>
              <option value="">Inherit (no value of its own)</option>
              {options.map((o) => <option key={String(o)} value={String(o)} disabled={!!refusedBecause(k, o, open, grants)}>{valueLabel(o)}</option>)}
            </SelectField>
            {blocked && <Note lock>{blocked}</Note>}
          </>
        )}
        {stale && <Note>The saved value "{valueLabel(stored)}" is no longer permitted. Saving stores Inherit for it.</Note>}
      </div>
    </div>
  );
}

function History({ entries }: { entries: HistoryEntry[] }) {
  const changes = (h: HistoryEntry) => KEYS.filter((k) => (h.before?.[k] ?? null) !== h.after[k]).map((k) => `${SETTING_LABEL[k]}: ${valueLabel(h.before?.[k] ?? null)} to ${valueLabel(h.after[k])}`);
  return (
    <SectionCard icon="history" title="Change history" description="The last 50 saved changes at this level.">
      {entries.length === 0 ? <p className="text-[14px] text-adm-muted">No change is recorded.</p> : (
        <ol className="divide-y divide-adm-divider">
          {entries.map((h) => (
            <li key={`${h.level}-${h.revision}-${h.at}`} className="py-2">
              <p className="text-[14px] font-semibold text-adm-ink">Revision {h.revision} · {when(h.at)}{h.level === "rooftop-studio" ? " · saved in Image Studio" : ""}</p>
              <p className="break-words text-[13px] text-adm-muted">{h.actorId ? `Account ${accountId(h.actorId)}` : "No signed-in account recorded"}. {h.reason}</p>
              <ul className="mt-1 list-disc pl-5 text-[13px] text-adm-ink">{changes(h).map((c) => <li key={c}>{c}</li>)}</ul>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}

interface EditorProps {
  title: string; description: string; path: string; expected: string; saved: SettingsDocument; editable: boolean; open: Record<Condition, boolean>;
  grants?: StoreSettings["rooftopGrants"]; current: (k: Key) => React.ReactNode; history: HistoryEntry[];
  write: ReturnType<typeof useAdminWrite>["write"]; pending: boolean; onDirty: (dirty: boolean) => void;
}

function Editor({ title, description, path, expected, saved, editable, open, grants, current, history, write, pending, onDirty }: EditorProps) {
  const savedKey = JSON.stringify(saved);
  const [draft, setDraft] = useState<SettingsDocument>(saved);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  // A refused save keeps the draft; a re-read of a newer revision replaces it.
  useEffect(() => { setDraft(JSON.parse(savedKey) as SettingsDocument); }, [savedKey, expected]);
  const dirty = KEYS.some((k) => draft[k] !== saved[k]);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  const document = Object.fromEntries(KEYS.map((k) => [k, refusedBecause(k, draft[k], open, grants) ? null : draft[k]])) as SettingsDocument;
  const row = (k: Key) => (
    <Row key={k} k={k} open={open} grants={grants} editable={editable} draft={refusedBecause(k, draft[k], open, grants) ? null : draft[k]} stored={saved[k]} current={current(k)}
      onChange={(v) => setDraft((d) => ({ ...d, [k]: v }))} />
  );
  return (
    <>
      <SectionCard icon="image" title={title} description={description}>{MODE_KEYS.map(row)}</SectionCard>
      <SectionCard icon="car" title="Vehicle artwork eligibility" description="Which vehicle conditions may use artwork. Used and certified pre-owned vehicles only ever show their own photographs.">
        {FLAG_KEYS.map(row)}
      </SectionCard>
      {editable ? (
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl border border-adm-divider bg-adm-surface px-4 py-3">
          <span role="status" className="mr-auto text-[14px] text-adm-muted">{pending ? "Waiting for the server…" : dirty ? "Unsaved changes" : "Matches the server"}</span>
          <AdminButton className="min-h-[44px]" disabled={!dirty || pending} onClick={() => setDraft(saved)}>Discard</AdminButton>
          <AdminButton variant="primary" className="min-h-[44px]" disabled={!dirty || pending} onClick={() => setRequest({
            title: "Save these settings", confirmLabel: "Save settings", body: <>Expected revision {expected}. The server refuses the save if someone changed it first.</>,
            run: async (reason) => { await write("Settings", path, { expectedRevision: expected, document, reason }); },
          })}>Save changes</AdminButton>
        </div>
      ) : <div className="rounded-xl border border-adm-divider bg-adm-surface px-4 py-3"><Note lock>Read only: your role does not let you save these settings.</Note></div>}
      <History entries={history} />
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </>
  );
}

const GATE = {
  loading: ["Reading the settings", "Nothing is shown until the server answers."],
  denied: ["Access refused", "The server checked this account and refused it."],
  unavailable: ["Settings unavailable", "The server did not answer, so no settings are shown."],
  invalid: ["Settings could not be read", "The server answer did not pass validation, so nothing is shown."],
} as const;

function Gate<T>({ resource, children }: { resource: Resource<T>; children: (data: T) => React.ReactNode }) {
  if (resource.status === "ready" && resource.data !== null) return <>{children(resource.data)}</>;
  const [title, detail] = GATE[resource.status === "ready" ? "invalid" : resource.status];
  return (
    <div role="status" className="rounded-xl border border-adm-divider bg-adm-surface px-4 py-4">
      <p className="text-[15px] font-semibold text-adm-ink">{title}</p>
      <p className="text-[14px] text-adm-muted">{detail} {resource.message}</p>
      {resource.status !== "loading" && <AdminButton className="mt-2 min-h-[44px]" onClick={() => void resource.reload()}>Try again</AdminButton>}
    </div>
  );
}

function StoreEditor({ transport, storeId, reloadScope, onDirty }: { transport: AdminTransport; storeId: string; reloadScope: () => Promise<void>; onDirty: (d: boolean) => void }) {
  const resource = useAdminResource<StoreSettings>(transport, `settings/stores/${storeId}`, parseStoreSettings);
  const { notice, setNotice, write, pending } = useAdminWrite(transport, resource.reload);
  return (
    <div className="space-y-4">
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); void reloadScope(); }} onDismiss={() => setNotice(null)} />
      <Gate resource={resource}>
        {(s) => (
          <Editor title={`${s.storeName}: rooftop overrides`} description="A value set here wins over the dealer group and the platform default, within what the platform and Super Admin allow."
            path={`settings/stores/${storeId}`} expected={s.revision} saved={s.override} editable={s.canEdit} open={s.platform.conditions} grants={s.rooftopGrants} history={s.history}
            write={write} pending={pending !== null} onDirty={onDirty}
            current={(k) => {
              const c = conditionOf(k);
              if ((FLAG_KEYS as readonly string[]).includes(k) && c) {
                const e = s.eligibility[c];
                return (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Chip icon={e.eligible ? "check-circle" : "ban"}>In effect: {e.eligible ? "Eligible" : "Not eligible"}</Chip>
                    <Chip icon={SOURCE_ICON[e.source]}>From: {!s.platform.conditions[c] ? "Platform restriction" : SOURCE_LABEL[e.source]}</Chip>
                  </div>
                );
              }
              const v = s.settings[k as ModeKey];
              return (
                <>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Chip icon="check-circle">In effect: {valueLabel(v.effective)}</Chip>
                    <Chip icon={SOURCE_ICON[v.source]}>Chosen by: {SOURCE_LABEL[v.source]}</Chip>
                  </div>
                  {v.effective !== v.value && (
                    <>
                      <p className="mt-1 text-[13px] text-adm-ink">Chosen: {valueLabel(v.value)}. Not in effect because:</p>
                      {v.limitedBy.map((r) => <Note key={r} lock>{LIMIT_LABEL[r] ?? r}</Note>)}
                    </>
                  )}
                </>
              );
            }} />
        )}
      </Gate>
    </div>
  );
}

function GroupEditor({ transport, tenantId, name, reloadScope, onDirty }: { transport: AdminTransport; tenantId: string; name: string; reloadScope: () => Promise<void>; onDirty: (d: boolean) => void }) {
  const resource = useAdminResource<GroupSettings>(transport, `settings/groups/${tenantId}`, parseGroupSettings);
  const { notice, setNotice, write, pending } = useAdminWrite(transport, resource.reload);
  return (
    <div className="space-y-4">
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); void reloadScope(); }} onDismiss={() => setNotice(null)} />
      <Gate resource={resource}>
        {(g) => (
          <Editor title={`${name}: group settings`} description="Every rooftop of the group inherits these unless it sets its own value."
            path={`settings/groups/${tenantId}`} expected={g.revision} saved={g.document} editable={g.canEdit} open={g.platform.conditions} history={g.history}
            write={write} pending={pending !== null} onDirty={onDirty}
            current={(k) => {
              const own = g.document[k];
              const c = conditionOf(k);
              const isFlag = (FLAG_KEYS as readonly string[]).includes(k);
              const closed = c !== null && !g.platform.conditions[c];
              return (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {isFlag
                    ? <Chip icon={closed || own === false ? "ban" : "check-circle"}>Rooftops inherit: {closed || own === false ? "Not eligible" : "Eligible"}</Chip>
                    : <Chip icon="check-circle">Rooftops inherit: {valueLabel(own ?? g.platform.defaults[k as ModeKey])}</Chip>}
                  <Chip icon={closed || own === null ? "globe" : "layers"}>From: {closed ? "Platform restriction" : own === null ? "Platform default" : "Dealer group"}</Chip>
                </div>
              );
            }} />
        )}
      </Gate>
    </div>
  );
}

function ScopeAndSettings({ transport, data, reload }: { transport: AdminTransport; data: MediaScope; reload: () => Promise<void> }) {
  const levels: Level[] = data.groups.flatMap((g) => [...g.stores.map((s) => ({ kind: "store" as const, id: s.storeId })), ...(g.canRead ? [{ kind: "group" as const, id: g.tenantId }] : [])]);
  const [level, setLevel] = useState<Level | null>(null);
  const [dirty, setDirty] = useState(false);
  const [leave, setLeave] = useState<Level | null>(null);
  const guard = useLeaveGuard(dirty);
  // A level the server no longer lists is dropped rather than kept on screen.
  const chosen = levels.find((l) => l.kind === level?.kind && l.id === level.id) ?? levels[0] ?? null;
  const pick = (l: Level) => { if (l.kind === chosen?.kind && l.id === chosen.id) return; if (dirty) setLeave(l); else setLevel(l); };
  const button = (l: Level, label: string, detail: string) => {
    const on = chosen?.kind === l.kind && chosen.id === l.id;
    return (
      <button key={`${l.kind}-${l.id}`} type="button" aria-pressed={on} onClick={() => pick(l)}
        className={cn("flex min-h-[52px] w-full flex-col items-start justify-center rounded-lg border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary",
          on ? "border-adm-primary bg-adm-selected ring-1 ring-adm-primary" : "border-adm-divider bg-adm-surface")}>
        <span className="text-[14px] font-semibold text-adm-ink">{label}</span>
        <span className="text-[13px] text-adm-muted">{detail}</span>
      </button>
    );
  };
  if (!levels.length) return <div className="rounded-xl border border-adm-divider bg-adm-surface"><EditorEmpty title="No rooftop is assigned to you" description="A Super Admin assigns a dealer group or a rooftop to your account. Until then only a dealership owner has access." /></div>;
  const group = data.groups.find((g) => (chosen?.kind === "group" ? g.tenantId === chosen.id : g.stores.some((s) => s.storeId === chosen?.id)));
  return (
    <>
      <SectionCard icon="shield-check" title="What you can manage" description={data.superAdmin ? "Super Admin: every group and rooftop." : "The dealer group and rooftops assigned to your account, as the server lists them."}>
        {data.groups.map((g) => (
          <div key={g.tenantId} className="space-y-2">
            <p className="text-[14px] font-semibold text-adm-ink">{g.name}</p>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {g.canRead ? button({ kind: "group", id: g.tenantId }, "Dealer group settings", g.canEdit ? "All rooftops. You can save." : "All rooftops. Read only.")
                : <div className="flex min-h-[52px] items-start gap-2 rounded-lg border border-dashed border-adm-border px-3 py-2"><AdminIcon name="lock" size="inline" className="mt-[2px] text-adm-muted" /><span className="text-[13px] text-adm-muted">Group settings are not assigned to you.</span></div>}
              {g.stores.map((s) => button({ kind: "store", id: s.storeId }, s.name, `${s.canEdit ? "You can save." : "Read only."}${s.status === "active" && s.subscriptionStatus === "subscribed" ? "" : ` Store ${s.status}, ${s.subscriptionStatus}.`}`))}
            </div>
          </div>
        ))}
      </SectionCard>
      {chosen?.kind === "store" && <StoreEditor key={chosen.id} transport={transport} storeId={chosen.id} reloadScope={reload} onDirty={setDirty} />}
      {chosen?.kind === "group" && group && <GroupEditor key={chosen.id} transport={transport} tenantId={chosen.id} name={group.name} reloadScope={reload} onDirty={setDirty} />}
      <LeaveGuardDialog open={!!leave || guard.pending} onStay={() => { setLeave(null); guard.stay(); }} onLeave={() => { if (leave) { setLevel(leave); setLeave(null); setDirty(false); } else guard.leave(); }} />
    </>
  );
}

function Loaded({ transport }: { transport: AdminTransport }) {
  const resource = useAdminResource<MediaScope>(transport, "settings/scope", parseScope);
  return <Gate resource={resource}>{(data) => <ScopeAndSettings transport={transport} data={data} reload={resource.reload} />}</Gate>;
}

export default function MarketpassImagerySettingsView() {
  const fixture = useViewFixture<ImagerySettingsFixture>(IMAGERY_SETTINGS_VIEW_ID);
  const transport = useMarketpassTransport(fixture?.transport);
  if (!transport) {
    return <div className="rounded-xl border border-adm-divider bg-adm-surface"><EditorEmpty title="Imagery settings are not connected" description="The secure server route for this screen is not enabled in this build. Nothing is shown rather than a guess." /></div>;
  }
  return (
    <div className="space-y-4 pb-24 dark:rounded-2xl dark:bg-adm-workspace dark:p-4 dark:text-adm-ink" data-mp-admin>
      <p className="text-[14px] text-adm-muted">A save in Image Studio also sets all four imagery modes as that rooftop's own values. Channels are chosen there, not here.</p>
      <Loaded transport={transport} />
    </div>
  );
}
