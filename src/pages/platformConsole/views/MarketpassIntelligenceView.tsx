import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Globe2, Images, Layers, ShieldCheck, Workflow, Wallet, Monitor, Building2, Search, CloudSun } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { ConsoleFrame } from "@/components/platformConsole/ConsoleFrame";
import { Card, Chip, Panel } from "@/components/platformConsole/ui";
import { MEDIA_PLAN } from "@/lib/platformConsole/mediaPlan";
import { CLEAN_START_PREVIEW } from "@/lib/marketpass/cleanStartPreview";
import { NativeCoverageMatrix } from "./marketpass/NativeCoverageMatrix";
import type { ReactNode } from "react";
import { useConsoleFixture } from "@/lib/platformConsole/dataSource";
import { useCommandCenter, type CommandCenterStatus, type CommandSection } from "./marketpass/useCommandCenter";
import { CommandNotice, ReasonDialog, type Notice, type ReasonRequest } from "./marketpass/controls";
import { CompositionsSection } from "./marketpass/CompositionsSection";
import { GenerationOperations } from "./marketpass/GenerationOperations";
import { ArtworkReadiness } from "./marketpass/ArtworkReadiness";
import { GenerationEvidencePanel } from "./marketpass/GenerationEvidencePanel";
import { ArtworkSection, DiagnosticsSection, PlatformSection, RooftopsSection } from "./marketpass/CommandCenterSections";
import { ArtworkControlsSection } from "./marketpass/admin/ArtworkControlsSection";
import { AccessSection } from "./marketpass/admin/AccessSection";
import { DeliveryApprovalsSection } from "./marketpass/admin/DeliveryApprovalsSection";
import { CalibrationSection } from "./marketpass/admin/CalibrationSection";
import { PhotographsSection } from "./marketpass/admin/PhotographsSection";
import { HistorySection } from "./marketpass/admin/HistorySection";

const modules = [
  { title: "OEM and vehicle masters", detail: "Exterior appearance evidence, source rights, VIN-specific interior imagery.", icon: Images },
  { title: "National geographic library", detail: "Reviewed rooftop climate, monthly rules, native regional backgrounds and safe fallback.", icon: Globe2 },
  { title: "Artwork review", detail: "Independent geometry, paint, licensing, derivative and revocation checks.", icon: ShieldCheck },
  { title: "Preparation queue", detail: "Inventory-triggered reuse, artwork gaps, retries and controlled backfill.", icon: Workflow },
  { title: "Storage and expense", detail: "Verified bytes, measured transfer, settled costs, reservations and reconciliation.", icon: Wallet },
  { title: "Distribution and display", detail: "Channel permissions, current delivery head, widescreen and ultrawide variants.", icon: Monitor },
  { title: "Rooftop controls", detail: "Subscription, location, enabled modes, overrides and per-store policy.", icon: Building2 },
  { title: "Diagnostics and history", detail: "Source revisions, audit evidence, approval history and independent certification.", icon: Layers },
];

function Stat({label,value,note,icon:Icon}:{label:string;value:string|number;note:string;icon:typeof Globe2}) {
  return <Card as="div" className="min-w-0 p-4"><div className="flex items-center gap-2 text-sm text-[#52677C]"><Icon size={20} aria-hidden />{label}</div><p className="mt-2 text-3xl font-bold tabular-nums">{value}</p><p className="mt-1 text-xs text-[#52677C]">{note}</p></Card>;
}
function Unknown({children}:{children:ReactNode}) {return <div className="rounded-md border border-[#D7E1ED] bg-[#F4F6F9] p-3 text-sm"><span className="font-semibold">Not connected</span><p className="mt-1 text-[#52677C]">{children}</p></div>}

export function MediaPlanningBody() {
 const [query,setQuery]=useState("");
 const [region,setRegion]=useState("all");
 const filtered=useMemo(()=>MEDIA_PLAN.regions.filter(r=>(region==="all"||region===r.id)&&[r.label,r.example,r.artDirection].join(" ").toLowerCase().includes(query.trim().toLowerCase())),[region,query]);
 return <>
  <div role="status" className="rounded-md border border-[#D7E1ED] bg-white px-4 py-3 text-sm"><strong>Planning preview only.</strong> No live media telemetry, publication, paid generation or configuration actions are connected. Unknown is not zero.</div>
  <section aria-label="Artwork planning summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <Stat label="Planned regions" value={MEDIA_PLAN.regions.length} note="National artwork taxonomy" icon={Globe2}/>
    <Stat label="Planned treatments" value={MEDIA_PLAN.treatmentCount} note="Before OEM, lighting and display variants" icon={CloudSun}/>
    <Stat label="Catalog records audited" value={MEDIA_PLAN.catalog.total} note="Historical metadata audit, not verified stored files" icon={Images}/>
    <Stat label="Live approved coverage" value="Unknown" note="Authorization and inventory data not connected" icon={ShieldCheck}/>
  </section>
  <Panel id="mp-clean-start-readiness" title="New artwork program readiness" helper="Read-only planning requirements; not live generation, artwork approval, or spending authority.">
    <section aria-label="New artwork planning coverage" className="mt-3 grid gap-3 sm:grid-cols-2">
      <Stat label="Master background slots" value={CLEAN_START_PREVIEW.backgroundSlots} note="Initial four OEMs and six target background versions" icon={Images}/>
      <Stat label="Native profile requirements" value={CLEAN_START_PREVIEW.profileRows} note="Coverage entries, not actual generated files" icon={Monitor}/>
      {CLEAN_START_PREVIEW.groups.map(group => <Card key={group.name} as="div" className="p-3"><h3 className="font-bold">{group.name}</h3><p>{group.rows} planned native coverage entries</p><ul className="mt-1 list-disc pl-5 text-sm">{group.versions.map(v => <li key={v}>{v}</li>)}</ul><p className="mt-2 text-xs text-[#52677C]">{group.status}</p></Card>)}
    </section>
    <p className="mt-3 text-sm">Generation, paid dispatch and customer publication remain locked. Live approved assets, actual queue state and actual spend are not connected. Historical generated artwork is excluded.</p>
    <p className="mt-1 text-xs text-[#52677C]">Native manifest revision: {CLEAN_START_PREVIEW.sourceRevision}</p>
  </Panel>
  <NativeCoverageMatrix />
  <Panel id="mp-regional-library" title="National geographic artwork library" helper="Planning taxonomy only. A reviewed physical rooftop location determines its actual climate profile; example cities are not assignment rules.">
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-semibold">Search geography <div className="mt-1 flex min-h-11 items-center gap-2 rounded-md border border-[#D7E1ED] px-3"><Search size={18} aria-hidden/><input value={query} onChange={e=>setQuery(e.target.value)} className="w-full bg-transparent py-2 outline-none focus-visible:ring-2 focus-visible:ring-[#075BE8]" placeholder="Region, city or environment"/></div></label>
      <label className="text-sm font-semibold">Region <select value={region} onChange={e=>setRegion(e.target.value)} className="mt-1 block min-h-11 w-full rounded-md border border-[#D7E1ED] bg-white px-3">{[{id:"all",label:"All regions"},...MEDIA_PLAN.regions].map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
    </div>
    <p className="mt-3 text-sm text-[#52677C]" role="status">{filtered.length} regions displayed</p>
    <div className="mt-3 grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
      {filtered.map(r=><article key={r.id} className="rounded-lg border border-[#D7E1ED] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">{r.label}</h3><Chip tone="neutral">Planned</Chip></div><p className="mt-1 text-xs text-[#52677C]">Example: {r.example}</p><p className="mt-3 text-sm">{r.artDirection}</p><div className="mt-3 flex flex-wrap gap-2">{r.seasons.map(s=><span key={s} className="rounded border border-[#D7E1ED] px-2 py-1 text-xs capitalize">{s}</span>)}</div><p className="mt-3 text-xs text-[#52677C]">Verified artwork coverage: unknown</p></article>)}
    </div>
    {!filtered.length&&<p className="mt-3 text-sm">No regions match this filter.</p>}
    <p className="mt-4 text-sm text-[#52677C]">Initial OEM scope: {MEDIA_PLAN.brands.join(", ")}. Snow is a supplemental approved treatment, not a nationwide default.</p>
  </Panel>
  <div className="grid gap-4 xl:grid-cols-2">
    <Panel id="mp-artwork-audit" title="Historical artwork audit" helper="Pinned metadata audit; no current storage or approval counts are inferred.">
      <dl className="mt-3 divide-y divide-[#D7E1ED]">{Object.entries(MEDIA_PLAN.catalog.counts).map(([k,v])=><div key={k} className="flex justify-between gap-3 py-2 text-sm"><dt className="capitalize">{k.replace(/-/g," ")}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}</dl><p className="mt-3 break-all text-xs text-[#52677C]">AutoFilm source commit: {MEDIA_PLAN.catalog.sourceCommit}</p>
    </Panel>
    <Panel id="mp-cost-health" title="Live operations and expense" helper="These figures require a verified server projection."><div className="mt-3 grid gap-2 sm:grid-cols-2"><Unknown>Approved and revoked assets</Unknown><Unknown>Preparation jobs and artwork gaps</Unknown><Unknown>Storage and bandwidth</Unknown><Unknown>Settled expenses and reservations</Unknown></div></Panel>
  </div>
  <Panel id="mp-control-domains" title="Intelligence center modules" helper="Planned control boundaries; no mutations are exposed in this preview."><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{modules.map(m=><article key={m.title} className="rounded-md border border-[#D7E1ED] p-3"><m.icon aria-hidden size={22} className="text-[#075BE8]"/><h3 className="mt-2 text-sm font-bold">{m.title}</h3><p className="mt-1 text-xs text-[#52677C]">{m.detail}</p></article>)}</div></Panel>
 </>;
}

const SECTIONS: Array<{ id: CommandSection; label: string }> = [
 { id: "platform", label: "Platform controls" }, { id: "controls", label: "Artwork controls" }, { id: "access", label: "Dealership access" },
 { id: "approvals", label: "Delivery approvals" }, { id: "calibration", label: "Calibration" }, { id: "photographs", label: "VIN photographs" }, { id: "history", label: "History and costs" },
 { id: "rooftops", label: "Rooftops" }, { id: "artwork", label: "Artwork governance" },
 { id: "compositions", label: "Approved compositions" },
 { id: "readiness", label: "Artwork readiness" }, { id: "operations", label: "Generation operations" }, { id: "diagnostics", label: "Diagnostics" }, { id: "planning", label: "Planning library" },
];

function CommandCenterBody() {
 const cc = useCommandCenter();
 const [section, setSection] = useState<CommandSection>(cc.initialSection);
 const [notice, setNotice] = useState<Notice>(null);
 const [request, setRequest] = useState<ReasonRequest | null>(null);
 const close = () => { request?.onClosed?.(); setRequest(null); };
 const tabs = cc.status === "ready" ? SECTIONS : SECTIONS.filter((s) => s.id === "planning");
 const active = tabs.some((t) => t.id === section) ? section : "planning";
 const props = cc.data ? { cc, data: cc.data, ask: setRequest, setNotice } : null;
 const userId = useAuth().user?.id ?? null;
 const admin = cc.status === "ready" ? cc.transport : null;
 const storeName = (storeId: string) => cc.data?.rooftops.find((r) => r.storeId === storeId)?.name ?? `Rooftop ${storeId.slice(0, 8)}`;
 // On a narrow screen the row of tabs scrolls; the chosen one stays in view.
 useEffect(() => { document.getElementById(`mp-tab-${active}`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [active]);
 return <div data-mp-admin className="flex flex-col gap-[22px]">
  {cc.fixture && <p role="note" className="rounded-[6px] border border-[#D7E1ED] bg-white px-4 py-3 text-[13px]"><strong>Design fixture.</strong> Synthetic test rooftops and test digests served by an in-memory stand-in; nothing is persisted.</p>}
  {cc.status !== "ready" && <div role="status" className="rounded-[6px] border border-[#D7E1ED] bg-white px-4 py-3 text-[13px]"><strong>{STATUS_TEXT[cc.status].title}</strong><p className="mt-1 text-[#52677C]">{STATUS_TEXT[cc.status].detail}</p>{(cc.status === "unavailable" || cc.status === "invalid") && <button type="button" onClick={() => void cc.reload()} className="mt-2 h-11 rounded-[6px] border border-[#D7E1ED] px-3 font-bold">Try again</button>}</div>}
  <div role="tablist" aria-label="Command center sections" className="-mx-1 flex gap-1 overflow-x-auto border-b border-[#D7E1ED] px-1 md:flex-wrap md:overflow-visible">
   {tabs.map((t) => <button key={t.id} type="button" role="tab" id={`mp-tab-${t.id}`} aria-selected={active === t.id} aria-controls={`mp-panel-${t.id}`} onClick={() => setSection(t.id)}
    className={`-mb-px h-11 shrink-0 whitespace-nowrap border-b-2 px-3 text-[14px] ${active === t.id ? "border-[#075BE8] font-bold text-[#075BE8]" : "border-transparent text-[#52677C]"}`}>{t.label}</button>)}
  </div>
  <CommandNotice notice={notice} onReload={() => { setNotice(null); void cc.reload(); }} onDismiss={() => setNotice(null)} />
  <div role="tabpanel" id={`mp-panel-${active}`} aria-labelledby={`mp-tab-${active}`} className="flex min-w-0 flex-col gap-[22px]">
   {active === "planning" && <MediaPlanningBody />}
   {props && active === "platform" && <PlatformSection {...props} openArtworkControls={() => setSection("controls")} />}
   {admin && active === "controls" && <ArtworkControlsSection transport={admin} onSaved={cc.reload} />}
   {admin && active === "access" && <AccessSection transport={admin} />}
   {admin && active === "approvals" && <DeliveryApprovalsSection transport={admin} storeName={storeName} />}
   {admin && active === "calibration" && <CalibrationSection transport={admin} userId={userId} />}
   {admin && active === "photographs" && <PhotographsSection transport={admin} storeName={storeName} />}
   {admin && active === "history" && <HistorySection transport={admin} storeName={storeName} />}
   {props && active === "rooftops" && <RooftopsSection {...props} />}
   {props && active === "artwork" && <ArtworkSection {...props} />}
   {props && active === "compositions" && <CompositionsSection {...props} />}
   {props && active === "readiness" && <><ArtworkReadiness data={props.data} /><GenerationEvidencePanel fixture={cc.fixture}/></>}
   {props && active === "operations" && <GenerationOperations data={props.data} />}
   {props && active === "diagnostics" && <DiagnosticsSection {...props} />}
  </div>
  <ReasonDialog request={request} onClose={close} />
 </div>;
}

const STATUS_TEXT: Record<Exclude<CommandCenterStatus, "ready">, { title: string; detail: string }> = {
 "not-connected": { title: "Not connected", detail: "The command-center routes are not enabled in this build, so no controls are shown. The planning library below is read-only." },
 loading: { title: "Reading the server state", detail: "Controls appear once the server projections are read." },
 denied: { title: "Access refused", detail: "The server checks Super Admin access and refused it." },
 unavailable: { title: "Server unavailable", detail: "The server did not answer. No control is shown until it does." },
 invalid: { title: "Server answer rejected", detail: "The server answer did not pass validation, so no control is shown." },
};

export default function MarketpassIntelligenceView() {
 const {user,isAdmin,loading}=useAuth();
 const fixture=useConsoleFixture();
 if(!fixture){
  if(loading)return <p role="status">Checking platform access…</p>;
  if(!user||!isAdmin)return <p>Platform administrator access required.</p>;
 }
 return <div data-mp-console><ConsoleFrame title="Image Intelligence Command Center" subtitle="Platform controls, rooftop privileges, artwork governance and diagnostics for MarketPASS imagery." scope="Super Admin · MarketPASS imagery"><Link to="/platform-admin?tab=health" className="text-sm font-semibold text-[#075BE8]">Platform tools</Link><CommandCenterBody/></ConsoleFrame></div>;
}
