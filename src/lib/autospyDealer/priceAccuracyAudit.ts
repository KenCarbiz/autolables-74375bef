// Offline audit math. Production caller must authenticate source evidence,
// independently observed status, rooftop and sampling population.
export type PriceAuditObservation={id:string;rooftopId:string;vin:string;observedAt:string;advertisedCents:number;currency:"USD";termsFingerprint:string};
export type PriceAuditPair={captured:PriceAuditObservation;reference:PriceAuditObservation|null;independentlyObserved:boolean};
const valid=(o:PriceAuditObservation)=>Boolean(o.id.trim()&&o.rooftopId.trim()&&/^[A-HJ-NPR-Z0-9]{17}$/.test(o.vin)&&Number.isSafeInteger(o.advertisedCents)&&o.advertisedCents>0&&o.advertisedCents<=1_000_000_000&&o.currency==="USD"&&o.termsFingerprint.trim()&&Number.isFinite(Date.parse(o.observedAt)));
export function summarizePriceAudit(pairs:readonly PriceAuditPair[],maxSeparationMs:number){
 if(!Number.isSafeInteger(maxSeparationMs)||maxSeparationMs<0||maxSeparationMs>900000)throw Error("invalid_audit_time_window");
 const ids=new Set<string>(),references=new Set<string>();
 let exact=0,discrepancies=0,unverified=0,absoluteErrorCents=0;
 for(const p of pairs){
  const a=p.captured,b=p.reference;
  if(!valid(a)||ids.has(a.id))throw Error("invalid_or_duplicate_audit_sample");
  ids.add(a.id);
  if(b&&references.has(b.id))throw Error("duplicate_reference_evidence");
  if(b)references.add(b.id);
  if(!b||!p.independentlyObserved||!valid(b)||a.id===b.id||a.vin!==b.vin||a.rooftopId!==b.rooftopId||a.currency!==b.currency||a.termsFingerprint!==b.termsFingerprint||Math.abs(Date.parse(a.observedAt)-Date.parse(b.observedAt))>maxSeparationMs){unverified++;continue;}
  const difference=Math.abs(a.advertisedCents-b.advertisedCents);
  if(difference===0)exact++;else discrepancies++;
  absoluteErrorCents+=difference;
 }
 const checked=exact+discrepancies;
 return {sampleSize:pairs.length,checked,exact,discrepancies,unverified,exactMatchPercent:checked?100*exact/checked:null,auditCoveragePercent:pairs.length?100*checked/pairs.length:null,meanAbsoluteDifferenceCents:checked?absoluteErrorCents/checked:null};
}
