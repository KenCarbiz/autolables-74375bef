import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Building2, FileWarning, Images, Layers, Power, Search, ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import { Card, Chip, DataTable, Panel, type Column } from "@/components/platformConsole/ui";
import type { Tone } from "@/lib/platformConsole/types";
import {
  CONFLICT_LABEL, DIAGNOSTIC_STATUSES, FAMILY_LABEL, LIBRARY_KINDS, REGION_LABEL, ROOFTOP_FLAG_KEYS, ROOFTOP_FLAG_LABEL, formatCents, rooftopFlagLock,
  type ApprovalState, type ArtworkDetail, type ArtworkItem, type CommandCenterData, type DiagnosticStatus, type RooftopFlagKey, type RooftopRow,
} from "@/lib/marketpass/commandCenter";
import { Btn, Drawer, Toggle, confirmed, known, noticeFromError, type Notice, type ReasonRequest } from "./controls";
import type { CommandCenter } from "./useCommandCenter";
import { ManualArtworkIntake } from "./ManualArtworkIntake";

export interface SectionProps { cc: CommandCenter; data: CommandCenterData; ask: (r: ReasonRequest) => void; setNotice: (n: Notice) => void }

export const useExec = ({ cc, setNotice }: SectionProps) => async (what: string, command: string, payload: Record<string, unknown>) => {
  try { const r = await cc.run(command, payload); setNotice(confirmed(what, r.revision)); return true; } catch (e) { setNotice(noticeFromError(e)); return false; }
};

export const ILLUSTRATION_LABEL = "Vehicle illustration — not actual VIN photography.";

// ---------------------------------------------------------------- Platform controls
const PLATFORM_SWITCHES = [
  ["enabled", "MarketPASS imagery", "Master switch for the image pipeline on every rooftop."],
  ["preparation", "Preparation", "Inventory-triggered artwork reuse and preparation jobs."],
  ["paid_generation", "Paid generation", "Spending on generated artwork."],
  ["delivery", "Customer delivery", "Serving prepared imagery to customer channels."],
] as const;
type PlatformKey = (typeof PLATFORM_SWITCHES)[number][0];
const NEW_MODES = [["original", "Original photography"], ["factory", "Factory imagery"]] as const;
const USED_MODES = [["original", "Original photography"], ["actual-enhanced", "Enhanced actual photo"], ["representative", "Representative imagery"], ["intelligent", "Intelligent selection"]] as const;
const SEASON_MODES = [["year-round", "Year-round scenery"], ["automatic", "Season follows the verified rooftop climate"]] as const;

export function PlatformSection(props: SectionProps) {
  const { data, ask } = props;
  const exec = useExec(props);
  const { platform: g, policy: y } = data.state;
  const [pending, setPending] = useState<{ key: PlatformKey; value: boolean } | null>(null);
  const server: Record<PlatformKey, boolean> = { enabled: g.enabled, preparation: g.preparation, paid_generation: g.paidGeneration, delivery: g.delivery };
  const [draft, setDraft] = useState(() => ({ channels: y.channels, conditions: y.conditions, defaults: y.defaults }));
  useEffect(() => setDraft({ channels: y.channels, conditions: y.conditions, defaults: y.defaults }), [y.revision, y.channels, y.conditions, y.defaults]);
  const dirty = JSON.stringify({ c: [...draft.channels].sort(), k: draft.conditions, d: draft.defaults }) !== JSON.stringify({ c: [...y.channels].sort(), k: y.conditions, d: y.defaults });

  const lockFor = (key: PlatformKey): string | null => {
    if (server[key]) return null;
    if (key === "paid_generation" && g.locks.paidGeneration) return "Locked in this build: paid generation cannot be turned on.";
    if (key === "delivery" && g.locks.delivery) return "Locked in this build: customer delivery stays closed behind the publication gate.";
    if (y.emergencyShutdown) return "Emergency shutdown is engaged.";
    return null;
  };
  const toggle = (key: PlatformKey, label: string, value: boolean) => {
    setPending({ key, value });
    ask({
      title: `Turn ${label.toLowerCase()} ${value ? "on" : "off"}`, confirmLabel: value ? "Turn on" : "Turn off", danger: !value,
      body: <>The switch changes only when the server confirms it (expected platform revision {g.revision}).</>,
      onClosed: () => setPending(null),
      run: async (reason) => { await exec(`${label} ${value ? "on" : "off"}`, "platform-controls", { expectedRevision: g.revision, flags: { ...server, [key]: value }, reason }); },
    });
  };
  const setChannel = (c: string, on: boolean) => setDraft((d) => ({ ...d, channels: on ? [...d.channels, c] : d.channels.filter((x) => x !== c) }));
  const select = (label: string, value: string, options: readonly (readonly [string, string])[], onChange: (v: string) => void) => (
    <label className="block text-[13px] font-bold text-[#132A42]">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );

  return (
    <div className="grid gap-[22px] xl:grid-cols-2">
      <Panel id="mp-platform-switches" title="Platform switches" helper={`Server revision ${g.revision}. Paid generation and customer delivery are locked off in this build.`}>
        <div className="mt-3">
          {PLATFORM_SWITCHES.map(([key, label, helper]) => (
            <Toggle key={key} label={label} helper={helper} checked={pending?.key === key ? pending.value : server[key]} pending={pending?.key === key}
              lock={lockFor(key)} onChange={(v) => toggle(key, label, v)} />
          ))}
        </div>
      </Panel>
      <EmergencyPanel {...props} />
      <Panel id="mp-platform-policy" className="xl:col-span-2" title="Global channel and condition policy" helper={`Server revision ${y.revision}. A rooftop can never be granted a channel or condition the platform policy does not authorize.`}>
        <div className="mt-4 grid gap-6 lg:grid-cols-3">
          {(["cinematic", "retail-inventory"] as const).map((fam) => (
            <fieldset key={fam} className="min-w-0">
              <legend className="text-[13px] font-bold text-[#132A42]">{FAMILY_LABEL[fam]} family channels</legend>
              <div className="mt-2 flex flex-col gap-1">
                {data.state.channels.filter((c) => c.family === fam).map((c) => (
                  <label key={c.channel} className="flex min-h-11 items-center gap-3 text-[14px] text-[#132A42]">
                    <input type="checkbox" className="h-5 w-5 accent-[#075BE8]" checked={draft.channels.includes(c.channel)} onChange={(e) => setChannel(c.channel, e.target.checked)} />{c.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="flex min-w-0 flex-col gap-3">
            <fieldset>
              <legend className="text-[13px] font-bold text-[#132A42]">Vehicle conditions</legend>
              <div className="mt-2 flex flex-wrap gap-x-5">
                {(["new", "used", "cpo"] as const).map((k) => (
                  <label key={k} className="flex min-h-11 items-center gap-3 text-[14px] text-[#132A42]">
                    <input type="checkbox" className="h-5 w-5 accent-[#075BE8]" checked={draft.conditions[k]} onChange={(e) => setDraft((d) => ({ ...d, conditions: { ...d.conditions, [k]: e.target.checked } }))} />{k === "cpo" ? "CPO" : k === "new" ? "New" : "Used"}
                  </label>
                ))}
              </div>
            </fieldset>
            {select("Default for new vehicles", draft.defaults.newMode, NEW_MODES, (v) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, newMode: v } })))}
            {select("Default for used vehicles", draft.defaults.usedMode, USED_MODES, (v) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, usedMode: v } })))}
            {select("Default for CPO vehicles", draft.defaults.cpoMode, USED_MODES, (v) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, cpoMode: v } })))}
            {select("Default season", draft.defaults.seasonMode, SEASON_MODES, (v) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, seasonMode: v } })))}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[#D7E1ED] pt-4">
          <span className="mr-auto text-[12px] text-[#52677C]" role="status">{dirty ? "Unsaved policy changes" : "Matches the server"}</span>
          <Btn disabled={!dirty} onClick={() => setDraft({ channels: y.channels, conditions: y.conditions, defaults: y.defaults })}>Discard</Btn>
          <Btn tone="primary" disabled={!dirty} onClick={() => ask({
            title: "Save platform policy", confirmLabel: "Save policy",
            body: <>Narrowing the policy does not switch off rooftops already on; they surface as conflicts. Expected policy revision {y.revision}.</>,
            run: async (reason) => { await exec("Platform policy", "platform-policy", { expectedRevision: y.revision, policy: draft, reason }); },
          })}>Save policy</Btn>
        </div>
      </Panel>
      <Panel id="mp-platform-audit" className="xl:col-span-2" title="Recent administration audit" helper="Append-only. The newest 20 command-center and control entries.">
        {data.state.recentAudit.length === 0 ? <p className="mt-3 text-[13px] text-[#52677C]">No audited changes yet.</p> : (
          <ol className="mt-3 divide-y divide-[#D7E1ED]">
            {data.state.recentAudit.map((a, i) => (
              <li key={`${a.at}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-[13px]">
                <span className="font-bold text-[#132A42]">{a.scope}{a.revision ? ` · revision ${a.revision}` : ""}</span>
                <span className="min-w-0 flex-1 break-words text-[#52677C]">{a.reason}</span>
                <time className="text-[12px] text-[#52677C]">{new Date(a.at).toLocaleString()}</time>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function EmergencyPanel(props: SectionProps) {
  const { data, ask } = props;
  const exec = useExec(props);
  const y = data.state.policy;
  return (
    <Panel id="mp-emergency" title="Emergency shutdown" helper="Engaging turns imagery and preparation off on the platform and every rooftop. Disengaging re-enables nothing.">
      <div className={`mt-4 flex items-start gap-3 rounded-[8px] p-4 ${y.emergencyShutdown ? "bg-[#FFF0F1] text-[#B42332]" : "bg-[#F4F6F9] text-[#132A42]"}`}>
        {y.emergencyShutdown ? <ShieldAlert size={24} aria-hidden className="shrink-0" /> : <Power size={24} aria-hidden className="shrink-0" />}
        <div className="min-w-0">
          <p className="text-[15px] font-bold">{y.emergencyShutdown ? "Engaged" : "Not engaged"}</p>
          <p className="mt-1 text-[12px] text-[#52677C]">Publication gate: {data.state.publicationGate === "closed" ? "closed (no customer delivery)" : data.state.publicationGate}. Policy revision {y.revision}.</p>
        </div>
      </div>
      <div className="mt-4 flex justify-end">
        {y.emergencyShutdown
          ? <Btn onClick={() => ask({ title: "Disengage emergency shutdown", confirmLabel: "Disengage", body: <>This clears the shutdown flag only. Every switch stays off until an administrator turns it on again.</>,
              run: async (reason) => { await exec("Emergency shutdown disengaged", "emergency-shutdown", { expectedRevision: y.revision, engage: false, confirm: "", reason }); } })}>Disengage</Btn>
          : <Btn tone="danger" onClick={() => ask({ title: "Engage emergency shutdown", confirmLabel: "Engage shutdown", danger: true, typeToConfirm: "SHUTDOWN",
              body: <>Imagery and preparation turn off on the platform and on every rooftop, and nothing can be turned on until it is disengaged.</>,
              run: async (reason) => { await exec("Emergency shutdown engaged", "emergency-shutdown", { expectedRevision: y.revision, engage: true, confirm: "SHUTDOWN", reason }); } })}>
              <AlertTriangle size={20} aria-hidden />Engage emergency shutdown</Btn>}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- Rooftops
const PRIVILEGE_TONE: Record<RooftopRow["privilege"]["status"], Tone> = { none: "neutral", granted: "info", suspended: "warn", revoked: "bad" };
const PRIVILEGE_LABEL: Record<RooftopRow["privilege"]["status"], string> = { none: "Not granted", granted: "Granted", suspended: "Suspended", revoked: "Revoked" };
const climateText = (r: RooftopRow) => r.climate.status === "verified" ? `${REGION_LABEL[r.climate.region ?? "unknown"] ?? r.climate.region}${r.climate.stateCode ? ` · ${r.climate.stateCode}` : ""}` : "Unverified";

export function RooftopsSection(props: SectionProps) {
  const { data } = props;
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = data.rooftops.filter((r) => r.name.toLowerCase().includes(query.trim().toLowerCase()));
  const open = data.rooftops.find((r) => r.storeId === openId) ?? null;
  const columns: Column<RooftopRow>[] = [
    { key: "name", header: "Rooftop", width: "minmax(180px,2fr)", render: (r) => <span><span className="block font-bold">{r.name}</span><span className="text-[12px] text-[#52677C]">OEM {known(r.oem)}</span></span> },
    { key: "sub", header: "Subscription", width: "minmax(100px,1fr)", render: (r) => r.subscriptionStatus },
    { key: "priv", header: "Privilege", width: "minmax(110px,1fr)", render: (r) => <Chip tone={PRIVILEGE_TONE[r.privilege.status]}>{PRIVILEGE_LABEL[r.privilege.status]}</Chip> },
    { key: "fam", header: "Families", width: "minmax(130px,1.3fr)", render: (r) => [r.privilege.cinematic && "Cinematic", r.privilege.retailInventory && "Retail inventory"].filter(Boolean).join(", ") || "None" },
    { key: "climate", header: "Verified climate", width: "minmax(140px,1.4fr)", render: (r) => climateText(r) },
    { key: "inv", header: "Inventory", width: "minmax(70px,.7fr)", render: (r) => known(r.activeInventory) },
    { key: "cov", header: "Verified coverage", width: "minmax(80px,.8fr)", render: (r) => known(r.verifiedCoverage) },
    { key: "miss", header: "Missing artwork", width: "minmax(80px,.8fr)", render: (r) => known(r.missingArtwork) },
    { key: "pend", header: "Pending approvals", width: "minmax(80px,.8fr)", render: (r) => known(r.pendingApprovals) },
    { key: "del", header: "Active delivery", width: "minmax(70px,.7fr)", render: (r) => known(r.activeDelivery) },
    { key: "conf", header: "Conflicts", width: "minmax(70px,.7fr)", render: (r) => r.conflicts.length ? <Chip tone="warn">{r.conflicts.length}</Chip> : "None" },
    { key: "act", header: "", cardLabel: "Actions", width: "minmax(96px,.9fr)", render: (r) => <Btn onClick={() => setOpenId(r.storeId)}>Manage</Btn> },
  ];
  return (
    <Panel id="mp-rooftops" title="Rooftops" helper="Every figure comes from a server projection; Unknown means no source exists yet, not zero.">
      <label className="mt-4 block max-w-[420px] text-[13px] font-bold text-[#132A42]">Search rooftops
        <span className="mt-1 flex h-11 items-center gap-2 rounded-[6px] border border-[#D7E1ED] bg-white px-3"><Search size={20} aria-hidden className="text-[#52677C]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} className="w-full bg-transparent text-[14px] font-normal outline-none" /></span>
      </label>
      <p className="mt-3 text-[12px] text-[#52677C]" role="status">{rows.length} of {data.rooftops.length} rooftops</p>
      <div className="mt-2 overflow-x-auto"><DataTable rows={rows} columns={columns} rowKey={(r) => r.storeId} caption="Rooftops" className="min-w-0 md:min-w-[1060px]" /></div>
      {open && <RooftopDrawer {...props} row={open} onClose={() => setOpenId(null)} />}
    </Panel>
  );
}

function RooftopDrawer(props: SectionProps & { row: RooftopRow; onClose: () => void }) {
  const { data, ask, row } = props;
  const exec = useExec(props);
  const [pending, setPending] = useState<{ key: string; value: boolean } | null>(null);
  const pv = row.privilege;
  const ids = { tenantId: row.tenantId, storeId: row.storeId };
  const privilege = (action: "grant" | "suspend" | "revoke") => ask({
    title: `${action[0].toUpperCase()}${action.slice(1)} ${row.name}`, confirmLabel: action[0].toUpperCase() + action.slice(1), danger: action !== "grant",
    body: action === "grant" ? <>Granting turns nothing on: families and channels are enabled separately.</> : action === "suspend"
      ? <>Every rooftop switch turns off; the current settings are held for review.</> : <>Every rooftop switch turns off and the families are removed.</>,
    run: async (reason) => { await exec(`Rooftop ${action}`, "rooftop-privilege", { ...ids, expectedRevision: pv.revision, action, reason }); },
  });
  const family = (key: "cinematic" | "retailInventory", value: boolean) => {
    setPending({ key, value });
    ask({ title: `${value ? "Enable" : "Disable"} the ${key === "cinematic" ? "cinematic" : "retail inventory"} family`, confirmLabel: value ? "Enable" : "Disable",
      body: <>Cinematic and retail inventory artwork never substitute for each other.</>, onClosed: () => setPending(null),
      run: async (reason) => { await exec("Image family", "rooftop-families", { ...ids, expectedRevision: pv.revision, cinematic: pv.cinematic, retailInventory: pv.retailInventory, [key]: value, reason }); } });
  };
  const current = Object.fromEntries(ROOFTOP_FLAG_KEYS.map((k) => [k, row.controls?.[k] ?? false])) as Record<RooftopFlagKey, boolean>;
  const flag = (key: RooftopFlagKey, value: boolean) => {
    setPending({ key, value });
    ask({ title: `${ROOFTOP_FLAG_LABEL[key]} ${value ? "on" : "off"}`, confirmLabel: value ? "Turn on" : "Turn off", onClosed: () => setPending(null),
      body: <>Platform revision {data.state.platform.revision}, rooftop revision {row.controls?.revision ?? "none yet"}.</>,
      run: async (reason) => { await exec(ROOFTOP_FLAG_LABEL[key], "rooftop-controls", { ...ids, platformRevision: data.state.platform.revision, expectedRevision: row.controls?.revision ?? "0", flags: { ...current, [key]: value }, reason }); } });
  };
  const famLock = pv.status === "granted" ? (data.state.policy.emergencyShutdown ? "Emergency shutdown is engaged." : null) : "Grant the rooftop first.";
  return (
    <Drawer title={row.name} subtitle={<>Privilege {PRIVILEGE_LABEL[pv.status]} · revision {pv.revision}</>} onClose={props.onClose}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
        {([["OEM", known(row.oem)], ["Subscription", row.subscriptionStatus], ["Entitlement", known(row.entitlementStatus)], ["Verified climate", climateText(row)],
          ["Timezone", known(row.climate.timezone)], ["Current season", known(row.climate.season)], ["Last verified", row.lastVerifiedAt ? new Date(row.lastVerifiedAt).toLocaleString() : "Unknown"],
          ["Allowed channels", row.allowedChannels.length ? row.allowedChannels.join(", ") : "None"]] as const).map(([k, v]) => (
          <div key={k} className="min-w-0"><dt className="text-[12px] font-bold text-[#52677C]">{k}</dt><dd className="break-words text-[#132A42]">{v}</dd></div>
        ))}
      </dl>
      {row.conflicts.length > 0 && (
        <div className="mt-4 rounded-[8px] bg-[#FFF5DE] p-3 text-[13px] text-[#885608]"><p className="font-bold">Conflicts</p>
          <ul className="mt-1 list-disc pl-5">{row.conflicts.map((c) => <li key={c}>{CONFLICT_LABEL[c] ?? c}</li>)}</ul></div>
      )}
      <h3 className="mt-6 text-[15px] font-bold text-[#132A42]">Privilege</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <Btn tone="primary" disabled={pv.status === "granted" || data.state.policy.emergencyShutdown} onClick={() => privilege("grant")}>Grant</Btn>
        <Btn disabled={pv.status !== "granted"} onClick={() => privilege("suspend")}>Suspend</Btn>
        <Btn tone="danger" disabled={pv.status === "none" || pv.status === "revoked"} onClick={() => privilege("revoke")}>Revoke</Btn>
      </div>
      <h3 className="mt-6 text-[15px] font-bold text-[#132A42]">Image families</h3>
      <Toggle label="Cinematic (MarketPASS, Customer Room)" checked={pending?.key === "cinematic" ? pending.value : pv.cinematic} pending={pending?.key === "cinematic"} lock={pv.cinematic ? null : famLock} onChange={(v) => family("cinematic", v)} />
      <Toggle label="Retail inventory (inventory pages, website VDP/SRP, feeds)" checked={pending?.key === "retailInventory" ? pending.value : pv.retailInventory} pending={pending?.key === "retailInventory"} lock={pv.retailInventory ? null : famLock} onChange={(v) => family("retailInventory", v)} />
      <h3 className="mt-6 text-[15px] font-bold text-[#132A42]">Rooftop controls</h3>
      {ROOFTOP_FLAG_KEYS.map((k) => (
        <Toggle key={k} label={ROOFTOP_FLAG_LABEL[k]} checked={pending?.key === k ? pending.value : current[k]} pending={pending?.key === k}
          lock={current[k] ? null : rooftopFlagLock(data.state, row, k)} onChange={(v) => flag(k, v)} />
      ))}
    </Drawer>
  );
}

// ---------------------------------------------------------------- Artwork governance
const STATE_TONE: Record<ApprovalState, Tone> = { approved: "good", expired: "warn", rejected: "neutral", revoked: "bad", conflict: "bad", unreviewed: "neutral" };
const STATE_LABEL: Record<ApprovalState, string> = { approved: "Approved", expired: "Approval expired", rejected: "Rejected", revoked: "Revoked", conflict: "Conflict", unreviewed: "Not reviewed" };
const KIND_LABEL = Object.fromEntries(LIBRARY_KINDS) as Record<string, string>;
const isIllustration = (a: ArtworkItem) => a.detail.sourceKind === "factory" || a.detail.sourceKind === "representative";
// Only display explicitly supplied, allowlisted metadata; never infer storage verification from approval.
const assetText = (a: ArtworkItem, key: string) => typeof a.detail[key] === "string" && (a.detail[key] as string).trim() ? a.detail[key] as string : null;
const assetDimensions = (a: ArtworkItem) => {
  const {width,height} = a.detail;
  return typeof width === "number" && typeof height === "number" && Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 ? width + " × " + height : "Unknown";
};
const assetSearch = (a: ArtworkItem) => [a.assetId,a.tenantId,a.sha256,KIND_LABEL[a.libraryKind],a.family ?? "",...["oem","make","model","trim","paintCode","profile","season","origin","sourceKind"].map(k=>assetText(a,k) ?? "")].join(" ").toLowerCase();
const sameReplacementScope = (a: ArtworkItem, b: ArtworkItem) => a.tenantId === b.tenantId && a.assetKind === b.assetKind && a.libraryKind === b.libraryKind && a.family === b.family && a.assetId !== b.assetId;

export function ArtworkSection(props: SectionProps) {
  const { data } = props;
  const [kind, setKind] = useState("all");
  const [state, setState] = useState("all");
  const [family, setFamily] = useState("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ArtworkItem | null>(null);
  const items = data.artwork.filter((a) => (kind === "all" || a.libraryKind === kind) && (state === "all" || a.approval.state === state) && (family === "all" || (a.family ?? "none") === family) && assetSearch(a).includes(query.trim().toLowerCase()));
  const active = open ? data.artwork.find(x => x.assetId === open.assetId && x.assetKind === open.assetKind && x.tenantId === open.tenantId) : undefined;
  const sel = (label: string, value: string, set: (v: string) => void, opts: Array<[string, string]>) => (
    <label className="block min-w-0 text-[13px] font-bold text-[#132A42]">{label}
      <select value={value} onChange={(e) => set(e.target.value)} className="mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal">
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  );
  return (
    <Panel id="mp-artwork" title="Artwork governance" helper="Approval binds the exact digest, the review policy revision, the reviewer and the time. Revoked artwork stays revoked.">
      <ManualArtworkIntake fixture={props.cc.fixture} />
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {sel("Library", kind, setKind, [["all", "All artwork"], ...LIBRARY_KINDS.map(([k, l]) => [k, l] as [string, string])])}
        {sel("Approval", state, setState, [["all", "Any state"], ...(Object.keys(STATE_LABEL) as ApprovalState[]).map((k) => [k, STATE_LABEL[k]] as [string, string])])}
        {sel("Family", family, setFamily, [["all", "Any family"], ["cinematic", "Cinematic"], ["retail-inventory", "Retail inventory"], ["none", "Not bound yet"]])}
      </div>
      <label className="mt-3 block text-[13px] font-bold text-[#132A42]">Search artwork library
        <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Asset ID, digest, OEM, vehicle, profile or source" className="mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal" />
      </label>
      <p className="mt-2 text-[12px] text-[#52677C]">Records returned by the server, not a verified storage inventory. Missing metadata is unknown; approval alone does not establish that bytes are present or deliverable.</p>
      <p className="mt-3 text-[12px] text-[#52677C]" role="status">{items.length} of {data.artwork.length} artwork records</p>
      <ul className="mt-2 grid gap-3 md:grid-cols-2 2xl:grid-cols-3 min-[2400px]:grid-cols-4">
        {items.map((a) => (
          <li key={`${a.assetKind}-${a.assetId}`}>
            <Card as="article" className="flex h-full flex-col p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-bold text-[#132A42]">{KIND_LABEL[a.libraryKind]}</h3>
                <Chip tone={STATE_TONE[a.approval.state]}>{STATE_LABEL[a.approval.state]}</Chip>
              </div>
              <p className="mt-1 text-[12px] text-[#52677C]">{a.family ? FAMILY_LABEL[a.family] : "Family not bound yet"} · decision revision {a.approval.decisionRevision}</p>
              {isIllustration(a) && <p className="mt-2 text-[12px] font-semibold text-[#885608]">{ILLUSTRATION_LABEL}</p>}
              <dl className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
                <div><dt className="font-bold text-[#52677C]">OEM</dt><dd>{assetText(a,"oem") ?? assetText(a,"make") ?? "Unknown"}</dd></div>
                <div><dt className="font-bold text-[#52677C]">Dimensions</dt><dd>{assetDimensions(a)}</dd></div>
                <div><dt className="font-bold text-[#52677C]">Profile</dt><dd className="break-words">{assetText(a,"profile") ?? "Unknown"}</dd></div>
                <div><dt className="font-bold text-[#52677C]">Origin</dt><dd>{assetText(a,"origin") ?? "Unknown"}</dd></div>
              </dl>
              <p className="mt-2 break-all font-mono text-[12px] text-[#52677C]">sha256 {a.sha256.slice(0, 16)}…</p>
              <p className="mt-1 text-[12px] text-[#52677C]">Valid until {a.approval.validUntil ? new Date(a.approval.validUntil).toLocaleDateString() : "Unknown"}</p>
              <div className="mt-auto pt-3"><Btn onClick={() => setOpen(a)}>Lineage and approval</Btn></div>
            </Card>
          </li>
        ))}
      </ul>
      {items.length === 0 && <p className="mt-3 text-[13px] text-[#52677C]">No artwork matches these filters.</p>}
      {active && <ArtworkDrawer key={active.tenantId + "/" + active.assetKind + "/" + active.assetId} {...props} item={active} onClose={() => setOpen(null)} />}
    </Panel>
  );
}

const inYear = () => new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);

function ArtworkDrawer(props: SectionProps & { item: ArtworkItem; onClose: () => void }) {
  const { cc, data, ask, item } = props;
  const exec = useExec(props);
  const [detail, setDetail] = useState<ArtworkDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [until, setUntil] = useState(inYear);
  const [policy, setPolicy] = useState(item.approval.policyRevision ?? "");
  const [evidence, setEvidence] = useState("");
  const [replacement, setReplacement] = useState("");
  const key = `${item.assetKind}/${item.assetId}/${item.approval.decisionRevision}`;
  useEffect(() => { let live = true; setDetail(null); cc.readArtwork(item.assetKind, item.assetId).then((d) => live && setDetail(d), (e: unknown) => live && setLoadError(e instanceof Error ? e.message : "Unavailable")); return () => { live = false; }; }, [cc, key, item.assetKind, item.assetId]);
  const revoked = item.approval.state === "revoked";
  const base = { tenantId: item.tenantId, assetKind: item.assetKind };
  const validUntil = `${until}T23:59:59Z`;
  const candidates = data.artwork.filter((x) => sameReplacementScope(item,x) && x.approval.state !== "revoked");
  const replacedFrom = item.approval.state === "approved" ? detail?.events.find((e) => e.action === "replace" && e.relatedAssetId)?.relatedAssetId ?? null : null;
  const previous = replacedFrom ? data.artwork.find((x) => x.assetId === replacedFrom && sameReplacementScope(item,x)) : undefined;
  const policyOk = policy.trim().length > 0;
  const field = (label: string, input: ReactNode) => <label className="block text-[13px] font-bold text-[#132A42]">{label}{input}</label>;
  const cls = "mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal";
  return (
    <Drawer title={KIND_LABEL[item.libraryKind]} subtitle={<span className="break-all font-mono">{item.assetId}</span>} onClose={props.onClose}>
      <div className="flex flex-wrap items-center gap-2"><Chip tone={STATE_TONE[item.approval.state]}>{STATE_LABEL[item.approval.state]}</Chip>
        <span className="text-[12px] text-[#52677C]">{item.family ? FAMILY_LABEL[item.family] : "Family not bound yet"}</span></div>
      {isIllustration(item) && <p className="mt-3 text-[13px] font-semibold text-[#885608]">{ILLUSTRATION_LABEL}</p>}
      <dl className="mt-4 grid gap-3 text-[13px]">
        <div><dt className="text-[12px] font-bold text-[#52677C]">Bound digest (sha256)</dt><dd className="break-all font-mono text-[12px]">{item.sha256}</dd></div>
        <div className="grid grid-cols-2 gap-3">
          <div><dt className="text-[12px] font-bold text-[#52677C]">Decision revision</dt><dd>{item.approval.decisionRevision}</dd></div>
          <div><dt className="text-[12px] font-bold text-[#52677C]">Review policy</dt><dd>{known(item.approval.policyRevision)}</dd></div>
          <div><dt className="text-[12px] font-bold text-[#52677C]">Reviewed</dt><dd>{item.approval.reviewedAt ? new Date(item.approval.reviewedAt).toLocaleString() : "Unknown"}</dd></div>
          <div><dt className="text-[12px] font-bold text-[#52677C]">Valid until</dt><dd>{item.approval.validUntil ? new Date(item.approval.validUntil).toLocaleDateString() : "Unknown"}</dd></div>
        </div>
      </dl>
      <h3 className="mt-6 text-[15px] font-bold text-[#132A42]">Lineage</h3>
      {loadError && <p role="alert" className="mt-2 text-[13px] text-[#B42332]">{loadError}</p>}
      {!detail && !loadError && <p role="status" className="mt-2 text-[13px] text-[#52677C]">Reading the server record…</p>}
      {detail && (
        <div className="mt-2 text-[13px]">
          <p>Origin: {String(item.detail.origin ?? "Unknown")}{item.detail.masterId ? ` · master ${String(item.detail.masterId).slice(0, 8)}` : ""}{item.detail.backgroundId ? ` · background ${String(item.detail.backgroundId).slice(0, 8)}` : ""}</p>
          <p className="mt-1 text-[#52677C]">{detail.derived.length} derived composition{detail.derived.length === 1 ? "" : "s"}</p>
          <ul className="mt-1 list-disc pl-5">{detail.derived.map((d) => <li key={d.assetId} className="break-all">{d.channel || "channel unknown"} · {d.profile} · {d.sha256.slice(0, 12)}…</li>)}</ul>
          <h3 className="mt-5 text-[15px] font-bold text-[#132A42]">Approval history</h3>
          {detail.decisions.length === 0 ? <p className="mt-1 text-[#52677C]">No decisions recorded.</p> : (
            <ol className="mt-1 divide-y divide-[#D7E1ED]">{detail.decisions.map((d) => (
              <li key={d.revision} className="py-2"><span className="font-bold">{d.decision}</span> · revision {d.revision} · policy {d.policyRevision}<br />
                <span className="text-[12px] text-[#52677C]">Reviewer {d.reviewerId.slice(0, 8)} · {new Date(d.reviewedAt).toLocaleString()} · digest {d.sha256.slice(0, 12)}…</span></li>))}</ol>
          )}
          {detail.events.length > 0 && <ol className="mt-2 divide-y divide-[#D7E1ED]">{detail.events.map((e, i) => <li key={i} className="py-2 text-[12px] text-[#52677C]"><span className="font-bold text-[#132A42]">{e.action}</span> · {e.reason}{e.relatedAssetId ? ` · related ${e.relatedAssetId.slice(0, 8)}` : ""}</li>)}</ol>}
        </div>
      )}
      <h3 className="mt-6 text-[15px] font-bold text-[#132A42]">Decision</h3>
      {revoked ? <p className="mt-2 flex items-center gap-2 rounded-[8px] bg-[#FFF0F1] p-3 text-[13px] font-semibold text-[#B42332]"><ShieldAlert size={20} aria-hidden />Revoked artwork stays revoked. It cannot be reapproved or restored.</p> : (
        <div className="mt-2 grid gap-3">
          {field("Review policy revision", <input value={policy} onChange={(e) => setPolicy(e.target.value)} className={cls} />)}
          <div className="grid gap-3 sm:grid-cols-2">
            {field("Approval valid until", <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={cls} />)}
            {field("Rights evidence", <input value={evidence} onChange={(e) => setEvidence(e.target.value)} className={cls} />)}
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn tone="primary" disabled={!policyOk} onClick={() => ask({ title: "Approve this exact artwork", confirmLabel: "Approve",
              body: <>Binds digest {item.sha256.slice(0, 12)}…, policy {policy.trim()} and you as reviewer until {until}.</>,
              run: async (reason) => { await exec("Approval", "artwork-approve", { ...base, assetId: item.assetId, expectedRevision: item.approval.decisionRevision, sha256: item.sha256, policyRevision: policy.trim(), validUntil, evidence, reason }); } })}>
              <ShieldCheck size={20} aria-hidden />Approve</Btn>
            <Btn tone="danger" disabled={!policyOk} onClick={() => ask({ title: "Revoke this artwork", confirmLabel: "Revoke", danger: true, body: <>Revocation is permanent for this digest. Derived compositions lose their approval.</>,
              run: async (reason) => { await exec("Revocation", "artwork-revoke", { ...base, assetId: item.assetId, expectedRevision: item.approval.decisionRevision, sha256: item.sha256, policyRevision: policy.trim(), reason }); } })}>Revoke</Btn>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            {field("Replace with (same library and family)", <select value={replacement} onChange={(e) => setReplacement(e.target.value)} className={cls}>
              <option value="">Choose artwork</option>{candidates.map((c) => <option key={c.assetId} value={c.assetId}>{c.assetId.slice(0, 8)} · {STATE_LABEL[c.approval.state]}</option>)}</select>)}
            <Btn disabled={!candidates.some(c => c.assetId === replacement) || !policyOk} onClick={() => { const n = candidates.find((c) => c.assetId === replacement); if (!n) return; ask({ title: "Replace artwork", confirmLabel: "Replace",
              body: <>This rejects the current approval and approves the replacement’s exact digest. It does not transfer a composition binding or switch the artwork customers see.</>,
              run: async (reason) => { await exec("Approval replacement", "artwork-replace", { ...base, oldId: item.assetId, oldExpectedRevision: item.approval.decisionRevision, oldSha256: item.sha256, newId: n.assetId, newExpectedRevision: n.approval.decisionRevision, newSha256: n.sha256, policyRevision: policy.trim(), validUntil, reason }); } }); }}>Replace</Btn>
          </div>
          {previous && (
            <Btn disabled={!policyOk || previous.approval.state === "revoked"} title={previous.approval.state === "revoked" ? "Revoked artwork cannot be restored." : undefined} onClick={() => ask({ title: "Roll back artwork approvals", confirmLabel: "Roll back approvals",
              body: <>Rejects this replacement and records a new approval for {previous.assetId.slice(0, 8)}. It does not restore a previous composition binding. If no single eligible master remains, delivery falls back to original photography or approved neutral scenery.</>,
              run: async (reason) => { await exec("Approval rollback", "artwork-rollback", { ...base, replacementId: item.assetId, replacementExpectedRevision: item.approval.decisionRevision, previousId: previous.assetId, previousExpectedRevision: previous.approval.decisionRevision, previousSha256: previous.sha256, policyRevision: policy.trim(), validUntil, reason }); } })}>Roll back approvals to {previous.assetId.slice(0, 8)}</Btn>
          )}
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- Diagnostics
const DIAG_TONE: Record<DiagnosticStatus, Tone> = { Configured: "neutral", Authorized: "info", "Artwork approved": "info", Ready: "good", Delivering: "good", Restricted: "warn", Failed: "bad", Unknown: "neutral" };

export function DiagnosticsSection({ data }: SectionProps) {
  const d = data.diagnostics;
  const counts = useMemo(() => Object.fromEntries(DIAGNOSTIC_STATUSES.map((s) => [s, d.rooftops.filter((r) => r.status === s).length])) as Record<DiagnosticStatus, number>, [d]);
  const t = d.totals;
  const metrics: Array<[string, string, typeof Images]> = [
    ["Missing images", known(t.missingImages), Images], ["Failed assignments", known(t.failedAssignments), FileWarning], ["Rejected assets", known(t.rejectedAssets), ShieldAlert],
    ["Storage integrity problems", known(t.storageIntegrityProblems), Layers], ["Generation cost", formatCents(t.generationCostCents) ?? "Unknown", Wallet],
    ["Quarantined results", known(t.quarantinedResults), AlertTriangle], ["Subscription restrictions", known(t.subscriptionRestrictions), Building2],
  ];
  const columns: Column<CommandCenterData["diagnostics"]["rooftops"][number]>[] = [
    { key: "n", header: "Rooftop", width: "minmax(180px,2fr)", render: (r) => <span className="font-bold">{r.name}</span> },
    { key: "s", header: "Status", width: "minmax(130px,1.2fr)", render: (r) => <Chip tone={DIAG_TONE[r.status]}>{r.status}</Chip> },
    { key: "m", header: "Missing images", width: "minmax(80px,1fr)", render: (r) => known(r.missingImages) },
    { key: "f", header: "Failed assignments", width: "minmax(80px,1fr)", render: (r) => known(r.failedAssignments) },
    { key: "x", header: "Rejected assets", width: "minmax(80px,1fr)", render: (r) => known(r.rejectedAssets) },
    { key: "i", header: "Storage integrity", width: "minmax(80px,1fr)", render: (r) => known(r.storageIntegrityProblems) },
    { key: "c", header: "Generation cost", width: "minmax(80px,1fr)", render: (r) => formatCents(r.generationCostCents) ?? "Unknown" },
    { key: "q", header: "Quarantined", width: "minmax(80px,1fr)", render: (r) => known(r.quarantinedResults) },
  ];
  return (
    <div className="flex flex-col gap-[22px]">
      {d.emergencyShutdown && <p role="alert" className="flex items-center gap-2 rounded-[8px] bg-[#FFF0F1] p-3 text-[13px] font-bold text-[#B42332]"><ShieldAlert size={20} aria-hidden />Emergency shutdown is engaged.</p>}
      <section aria-label="Rooftops by status" className="grid grid-cols-2 gap-3 sm:grid-cols-4 2xl:grid-cols-8">
        {DIAGNOSTIC_STATUSES.map((s) => (
          <Card as="div" key={s} className="p-4"><Chip tone={DIAG_TONE[s]}>{s}</Chip><p className="mt-2 text-[28px] font-bold tabular-nums text-[#132A42]">{counts[s]}</p><p className="text-[12px] text-[#52677C]">rooftops</p></Card>
        ))}
      </section>
      <section aria-label="Platform totals" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 min-[2400px]:grid-cols-7">
        {metrics.map(([label, value, Icon]) => (
          <Card as="div" key={label} className="p-4"><p className="flex items-center gap-2 text-[13px] text-[#52677C]"><Icon size={20} aria-hidden className="text-[#075BE8]" />{label}</p>
            <p className={`mt-2 text-[28px] font-bold tabular-nums ${value === "Unknown" ? "text-[#52677C]" : "text-[#132A42]"}`}>{value}</p></Card>
        ))}
      </section>
      <Panel id="mp-diagnostics" title="Rooftop diagnostics" helper={`As of ${new Date(d.asOf).toLocaleString()}. Publication gate ${d.publicationGate}. Unknown means no measured source, not zero.`}>
        <div className="mt-3 overflow-x-auto"><DataTable rows={d.rooftops} columns={columns} rowKey={(r) => r.storeId} caption="Rooftop diagnostics" className="min-w-0 md:min-w-[900px]" /></div>
      </Panel>
    </div>
  );
}
