import { useEffect, useState } from "react";
import { Panel } from "@/components/platformConsole/ui";
import {
  CONDITIONS, CONDITION_KEYS, CONDITION_LABEL, MARKETPASS_LAYOUTS, MODE_OPTIONS, MODE_VALUE_LABEL, parseArtworkControls, valueLabel, when,
  type ArtworkControls, type Condition, type ModeKey,
} from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { Btn, CommandNotice, ReasonDialog, type ReasonRequest } from "../controls";
import { useAdminResource, useAdminWrite } from "./useAdminResource";
import { Closed, FIELD, LABEL, Limit, MUTED, ResourceGate, State } from "./shared";

type Draft = Pick<ArtworkControls["policy"], "conditions" | "defaults">;

function ModeSelect({ label, k, value, options, onChange }: { label: string; k: ModeKey; value: string; options: string[]; onChange: (v: string) => void }) {
  const allowed = options.length ? options.filter((o) => MODE_OPTIONS[k].includes(o)) : [...MODE_OPTIONS[k]];
  return (
    <label className={LABEL}>{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        {!allowed.includes(value) && <option value={value} disabled>{valueLabel(value)}</option>}
        {allowed.map((o) => <option key={o} value={o}>{MODE_VALUE_LABEL[o] ?? o}</option>)}
      </select>
    </label>
  );
}

function Eligibility({ data, save, pending }: { data: ArtworkControls; save: (draft: Draft) => void; pending: boolean }) {
  const y = data.policy;
  const [draft, setDraft] = useState<Draft>({ conditions: y.conditions, defaults: y.defaults });
  useEffect(() => setDraft({ conditions: y.conditions, defaults: y.defaults }), [y.revision, y.conditions, y.defaults]);
  const dirty = JSON.stringify(draft) !== JSON.stringify({ conditions: y.conditions, defaults: y.defaults });
  const set = (k: ModeKey, v: string) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, [k]: v } }));
  return (
    <Panel id="mp-artwork-controls" title="Platform defaults and restrictions" helper={`Policy revision ${y.revision}. A dealer group or rooftop can narrow these, never widen them.`}>
      {y.emergencyShutdown && <p className="mt-3"><State tone="bad">Emergency shutdown is engaged</State></p>}
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        {CONDITIONS.map((c) => (
          <fieldset key={c} className="min-w-0 rounded-[8px] border border-[#D7E1ED] p-4">
            <legend className="px-1 text-[14px] font-bold text-[#132A42]">{CONDITION_LABEL[c]}</legend>
            <label className="flex min-h-11 items-center gap-3 text-[14px] text-[#132A42]">
              <input type="checkbox" className="h-5 w-5 accent-[#075BE8]" checked={draft.conditions[c]} onChange={(e) => setDraft((d) => ({ ...d, conditions: { ...d.conditions, [c]: e.target.checked } }))} />
              Artwork allowed for {CONDITION_LABEL[c].toLowerCase()} vehicles
            </label>
            {!draft.conditions[c] && <Closed>Closed for every rooftop while unticked.</Closed>}
            <div className="mt-2"><ModeSelect label={`Default for ${CONDITION_LABEL[c].toLowerCase()} vehicles`} k={CONDITION_KEYS[c].mode} value={draft.defaults[CONDITION_KEYS[c].mode]} options={data.modes[CONDITION_KEYS[c].mode]} onChange={(v) => set(CONDITION_KEYS[c].mode, v)} /></div>
          </fieldset>
        ))}
      </div>
      <div className="mt-3 max-w-[420px]"><ModeSelect label="Default season" k="seasonMode" value={draft.defaults.seasonMode} options={data.modes.seasonMode} onChange={(v) => set("seasonMode", v)} /></div>
      <div className="mt-3"><Limit>Used and certified pre-owned vehicles are shown by their own photographs only. Representative imagery is not an option.</Limit></div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#D7E1ED] pt-4">
        <span className={`mr-auto ${MUTED}`} role="status">{pending ? "Waiting for the server…" : dirty ? "Unsaved changes" : "Matches the server"}</span>
        <Btn disabled={!dirty || pending} onClick={() => setDraft({ conditions: y.conditions, defaults: y.defaults })}>Discard</Btn>
        <Btn tone="primary" disabled={!dirty || pending} onClick={() => save(draft)}>Save defaults and restrictions</Btn>
      </div>
    </Panel>
  );
}

function LayoutCard({ condition, data, save, pending }: { condition: Condition; data: ArtworkControls; save: (layouts: string[]) => void; pending: boolean }) {
  const record = data.layouts[condition];
  const saved = record.layouts ?? [];
  const [draft, setDraft] = useState<string[]>(saved);
  useEffect(() => setDraft(data.layouts[condition].layouts ?? []), [data, condition]);
  const ordered = MARKETPASS_LAYOUTS.map((l) => l.id).filter((id) => draft.includes(id));
  const dirty = JSON.stringify(ordered) !== JSON.stringify(MARKETPASS_LAYOUTS.map((l) => l.id).filter((id) => saved.includes(id))) || !record.recorded;
  const name = CONDITION_LABEL[condition];
  return (
    <fieldset className="min-w-0 rounded-[8px] border border-[#D7E1ED] p-4">
      <legend className="px-1 text-[14px] font-bold text-[#132A42]">{name} layouts</legend>
      {!record.recorded ? <State tone="neutral">Not recorded: nothing deliverable</State>
        : saved.length === 0 ? <State tone="warn">Recorded as empty: nothing deliverable</State>
        : <State tone="info">{saved.length} of {MARKETPASS_LAYOUTS.length} allowed</State>}
      {record.recorded && <p className={`mt-1 ${MUTED}`}>Revision {record.revision}{record.updatedAt ? `, updated ${when(record.updatedAt)}` : ""}</p>}
      <div className="mt-2">
        {MARKETPASS_LAYOUTS.map((l) => (
          <label key={l.id} className="flex min-h-11 items-center gap-3 text-[14px] text-[#132A42]">
            <input type="checkbox" className="h-5 w-5 accent-[#075BE8]" checked={draft.includes(l.id)} onChange={(e) => setDraft((d) => (e.target.checked ? [...d, l.id] : d.filter((x) => x !== l.id)))} />
            {l.label}
          </label>
        ))}
      </div>
      <div className="mt-2 flex justify-end"><Btn tone="primary" disabled={!dirty || pending} onClick={() => save(ordered)}>Save {name.toLowerCase()} layouts</Btn></div>
    </fieldset>
  );
}

export function ArtworkControlsSection({ transport, onSaved }: { transport: AdminTransport; onSaved: () => Promise<void> }) {
  const resource = useAdminResource(transport, "command-center/artwork-controls", parseArtworkControls);
  const { notice, setNotice, pending, write } = useAdminWrite(transport, async () => { await resource.reload(); await onSaved(); });
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  return (
    <>
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); }} onDismiss={() => setNotice(null)} />
      <ResourceGate resource={resource} what="Artwork controls">
        {(data) => (
          <>
            <Eligibility data={data} pending={pending === "command-center/platform-policy"} save={(draft) => setRequest({
              title: "Save platform defaults and restrictions", confirmLabel: "Save policy",
              body: <>Applies to every dealer group and rooftop. Expected policy revision {data.policy.revision}.</>,
              run: async (reason) => { await write("Platform policy", "command-center/platform-policy", { expectedRevision: data.policy.revision, policy: { channels: data.policy.channels, ...draft }, reason }); },
            })} />
            <Panel id="mp-artwork-layouts" title="Allowed MarketPASS layouts" helper="Which registered layouts approved artwork may be delivered into, by vehicle condition.">
              <div className="mt-4 grid gap-3 lg:grid-cols-3">
                {CONDITIONS.map((c) => <LayoutCard key={c} condition={c} data={data} pending={pending === "command-center/layouts"} save={(layouts) => setRequest({
                  title: `Save ${CONDITION_LABEL[c].toLowerCase()} layouts`, confirmLabel: "Save layouts", danger: layouts.length === 0,
                  body: layouts.length === 0 ? <>An empty list means nothing is deliverable for {CONDITION_LABEL[c].toLowerCase()} vehicles.</> : <>{layouts.length} layouts allowed. Expected revision {data.layouts[c].revision}.</>,
                  run: async (reason) => { await write(`${CONDITION_LABEL[c]} layouts`, "command-center/layouts", { condition: c, expectedRevision: data.layouts[c].revision, layouts, reason }, (r) => ({ tone: "done", text: `${CONDITION_LABEL[c]} layouts confirmed by the server${typeof r === "number" ? ` · revision ${r}` : ""}.` })); },
                })} />)}
              </div>
            </Panel>
          </>
        )}
      </ResourceGate>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </>
  );
}
