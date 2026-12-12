import { useId, useState } from "react";
import { CarFront, History, ImageOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { V3Surface } from "@/components/admin/v3/AdminV3";
import { PrivateVinArtworkPreview, type PrivatePreviewTransport } from "./PrivateVinArtworkPreview";

const CHANNELS = {
  marketpass:"MarketPASS", "customer-room":"Customer Room", "website-vdp":"Website vehicle detail",
  "website-srp":"Website inventory results", "inventory-feed":"Inventory feed", "my-domain-inventory":"My Domain inventory",
  "website-marketing":"Website marketing", "my-domain-marketing":"My Domain marketing", social:"Social media",
} as const;
const PROFILES = ["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"] as const;
type Channel = keyof typeof CHANNELS;
type Profile = typeof PROFILES[number];
type Action = "assign"|"rollback"|"original"|"suppress";
type Source = "factory"|"actual-enhanced"|"representative"|"original"|"none";
type ReviewState = "pending"|"approved"|"revoked"|"not-applicable";
export type VinArtworkScope = { tenant: string; store: string; stay: string; vin: string };
type RevisionSet = { platform: string; rooftop: string; preferences: string; head: string; snapshot: string };
type HistoryItem = { version: string; source: Source; review: ReviewState };
export type VinArtworkProjection = {
  scope: VinArtworkScope;
  current: true;
  condition: "new"|"used"|"cpo";
  channel: Channel;
  profile: Profile;
  revisions: RevisionSet;
  source: Source;
  review: ReviewState;
  rights: "current"|"expired"|"unknown"|"not-applicable";
  disclosure: "required"|"approved"|"not-required"|"unknown";
  history: readonly HistoryItem[];
  reviewableActions: readonly Action[];
  /** Current head version id, when the head carries generated artwork. */
  currentVersionId?: string;
};

const hasOwn=(v:object,k:PropertyKey)=>Object.prototype.hasOwnProperty.call(v,k);
const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const revision=(v:unknown)=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const sources:Record<Source,string>={factory:"Factory imagery","actual-enhanced":"Actual VIN enhancement",representative:"Representative imagery",original:"Original photography",none:"No generated artwork"};
const actions:Record<Action,string>={assign:"Assign reviewed artwork",rollback:"Review previous version",original:"Restore original photography",suppress:"Suppress generated artwork"};
const reviews:Record<ReviewState,string>={pending:"Pending review",approved:"Approved review record",revoked:"Revoked","not-applicable":"Not applicable"};
function matchingScope(scope:VinArtworkScope,p:VinArtworkProjection){
  return p.current===true&&!!p.scope&&["tenant","store","stay"].every(k=>uuid(scope[k as "tenant"|"store"|"stay"])&&scope[k as "tenant"|"store"|"stay"]===p.scope[k as "tenant"|"store"|"stay"])&&
    /^[A-HJ-NPR-Z0-9]{17}$/.test(scope.vin)&&scope.vin===p.scope.vin;
}
function usable(scope:VinArtworkScope|null,p:VinArtworkProjection|null):p is VinArtworkProjection{
  return !!scope&&!!p&&matchingScope(scope,p)&&
    hasOwn(CHANNELS,p.channel)&&PROFILES.includes(p.profile)&&
    ["new","used","cpo"].includes(p.condition)&&
    !!p.revisions&&["platform","rooftop","preferences","head","snapshot"].every(k=>revision(p.revisions[k as keyof RevisionSet]))&&p.revisions.snapshot!=="0"&&
    hasOwn(sources,p.source)&&hasOwn(reviews,p.review)&&
    ["current","expired","unknown","not-applicable"].includes(p.rights)&&["required","approved","not-required","unknown"].includes(p.disclosure)&&
    Array.isArray(p.reviewableActions)&&p.reviewableActions.every(a=>hasOwn(actions,a))&&new Set(p.reviewableActions).size===p.reviewableActions.length&&
    (p.currentVersionId===undefined||uuid(p.currentVersionId))&&
    Array.isArray(p.history)&&p.history.length<=100&&p.history.every(h=>!!h&&revision(h.version)&&h.version!=="0"&&BigInt(h.version)<=BigInt(p.revisions.head)&&hasOwn(sources,h.source)&&hasOwn(reviews,h.review))&&new Set(p.history.map(h=>h.version)).size===p.history.length;
}

// Read-only VIN artwork component. No image URLs, authorization tokens, writes,
// provider calls, or client-side publication decisions. The only fetch is the
// private preview, through the caller's same-origin authenticated transport;
// the server re-checks role, rooftop, custody and revisions on every read.
export function VinArtworkManagerPreview({scope,projection,transport}:{scope:VinArtworkScope|null;projection:VinArtworkProjection|null;transport?:PrivatePreviewTransport}){
  if(!usable(scope,projection))return <V3Surface className="p-4 sm:p-5">
    <h2 className="flex items-center gap-2 font-semibold"><LockKeyhole aria-hidden="true" size={20}/> VIN artwork unavailable</h2>
    <p role="status" className="mt-2 text-sm text-adm-muted">A current verified inventory stay and artwork record are required. No artwork or history is displayed.</p>
  </V3Surface>;
  const key=JSON.stringify([projection.scope,projection.channel,projection.profile,projection.revisions,projection.reviewableActions]);
  return <VinArtworkBody key={key} projection={projection} transport={transport} binding={key}/>;
}

function VinArtworkBody({projection:p,transport,binding}:{projection:VinArtworkProjection;transport?:PrivatePreviewTransport;binding:string}){
  const previewable=!!transport&&!!p.currentVersionId&&p.review==="approved"&&p.rights==="current"&&p.source!=="original"&&p.source!=="none";
  const [action,setAction]=useState<Action|"">("");
  const [reason,setReason]=useState("");
  const id=useId();
  // Local review notes are discarded when scope or revision changes.
  // The projection describes reviewability only; even a complete draft cannot run.
  return <section aria-label="VIN artwork manager" className="min-w-0 space-y-4">
    <V3Surface className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2"><CarFront aria-hidden="true" className="text-adm-primary" size={24}/><h2 className="text-lg font-semibold">Individual VIN artwork</h2><span className="rounded-md border border-adm-divider px-2 py-1 text-xs text-adm-muted">Read-only candidate</span></div>
      <p className="mt-2 break-all font-mono text-sm">{p.scope.vin}</p>
      <p className="mt-1 text-sm text-adm-muted">{p.condition==="cpo"?"Certified pre-owned":p.condition==="new"?"New":"Used"} · {CHANNELS[p.channel]} · {p.profile}</p>
      <p className="mt-2 text-xs text-adm-muted">Inventory stay {p.scope.stay}</p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {previewable&&p.currentVersionId?<PrivateVinArtworkPreview versionId={p.currentVersionId} profile={p.profile} transport={transport as PrivatePreviewTransport} binding={binding}/>:
        <div className="flex aspect-video items-center justify-center rounded-lg border border-adm-divider bg-adm-surface p-4 text-center text-sm text-adm-muted">
          <div><ImageOff aria-hidden="true" className="mx-auto mb-2" size={26}/>{transport?"No approved artwork with current rights to preview.":"Private image preview not connected."}<br/>No substitute vehicle image is shown.</div>
        </div>}
        <dl className="grid content-start gap-3 rounded-lg border border-adm-divider p-3 text-sm">
          <div><dt className="text-xs text-adm-muted">Current source</dt><dd>{sources[p.source]}</dd></div>
          <div><dt className="text-xs text-adm-muted">Artwork review</dt><dd>{reviews[p.review]}</dd></div>
          <div><dt className="text-xs text-adm-muted">Recorded usage rights</dt><dd>{p.rights}</dd></div>
          <div><dt className="text-xs text-adm-muted">Representative disclosure</dt><dd>{p.disclosure}</dd></div>
          <div><dt className="text-xs text-adm-muted">Head / snapshot revisions</dt><dd className="break-all font-mono">{p.revisions.head} / {p.revisions.snapshot}</dd></div>
        </dl>
      </div>
      <p className="mt-3 flex items-start gap-2 text-xs text-adm-muted"><ShieldCheck className="shrink-0" aria-hidden="true" size={16}/>A review record does not authorize publication. Current custody, rights, preferences and platform controls must be checked again by the server.</p>
    </V3Surface>
    <V3Surface className="p-4 sm:p-5">
      <h3 className="flex items-center gap-2 font-semibold"><History aria-hidden="true" size={20}/> Version history</h3>
      {p.history.length===0?<p className="mt-2 text-sm text-adm-muted">No history in this verified projection.</p>:<div className="mt-3 overflow-x-auto"><table className="w-full min-w-[400px] text-left text-sm"><thead><tr className="border-b border-adm-divider text-xs text-adm-muted"><th scope="col" className="p-2">Version</th><th scope="col" className="p-2">Source</th><th scope="col" className="p-2">Review</th></tr></thead><tbody>{p.history.map(h=><tr key={h.version} className="border-b border-adm-divider"><th scope="row" className="p-2 font-mono">{h.version}</th><td className="p-2">{sources[h.source]}</td><td className="p-2">{reviews[h.review]}</td></tr>)}</tbody></table></div>}
    </V3Surface>
    <V3Surface className="p-4 sm:p-5">
      <h3 className="font-semibold">Plan a VIN override</h3>
      <p className="mt-1 text-sm text-adm-muted">Local draft only. Restoring or suppressing generated artwork does not delete the original dealer photographs.</p>
      <fieldset className="mt-3 grid gap-2 sm:grid-cols-2"><legend className="text-xs text-adm-muted">Reviewable actions</legend>
        {(Object.keys(actions) as Action[]).map(a=><label key={a} className="flex items-start gap-2 rounded-lg border border-adm-divider p-3 text-sm">
          <input type="radio" name={id+"-action"} checked={action===a} disabled={!p.reviewableActions.includes(a)} onChange={()=>{setAction(a);setReason("");}}/>
          <span>{actions[a]}{!p.reviewableActions.includes(a)&&<span className="block text-xs text-adm-muted">Not available in this projection</span>}</span>
        </label>)}
      </fieldset>
      <label htmlFor={id+"-reason"} className="mt-3 block text-sm font-medium">Reason for change</label>
      <textarea id={id+"-reason"} disabled={!action||!p.reviewableActions.includes(action)} maxLength={256} value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-md border border-adm-divider bg-adm-surface p-2 text-sm" rows={3}/>
      <p role="status" className="mt-2 text-xs text-adm-muted">{reason.length}/256 characters. Nothing is saved or published.</p>
    </V3Surface>
  </section>;
}
