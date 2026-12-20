// Non-production cost accounting reference.
export function summarizeMediaUsage(input){
  // Read-only accounting reference. Inputs must come from verified internal
  // inventory, reconciled metering and the existing generation budget ledger.
  // No tariff discovery, billing, reservation or provider call.
  const bad=()=>{throw Error("invalid media accounting input")};
  const u=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  const nat=v=>Number.isSafeInteger(v)&&v>=0;
  const arr=(v,max)=>Array.isArray(v)&&v.length<=max;
  if(!input||!u(input.tenant)||typeof input.month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)||!arr(input.objects,200000)||!arr(input.references,500000)||!arr(input.meterWindows,50000)||!arr(input.budgets,10000))bad();
  const {tenant,month}=input,objects=new Map(),refs=new Map(),stores=new Map(),windows=new Set(),budgetStores=new Set();
  const row=s=>{if(!u(s))bad();if(!stores.has(s))stores.set(s,{store:s,logicalBytes:0n,allocatedBytes:0n,deliveryBytes:0n,originBytes:0n,requests:0n,cacheHits:0n,settledCents:0n,reservedCents:0n,budgetPresent:false,budgetFrozen:false});return stores.get(s)};
  let uniqueBytes=0n,logicalBytes=0n,unallocatedBytes=0n,deliveryBytes=0n,originBytes=0n,requests=0n,cacheHits=0n,settledCents=0n,reservedCents=0n;
  for(const o of input.objects){
    if(!o||o.tenant!==tenant||!sha(o.sha256)||!nat(o.bytes)||o.bytes<1||o.bytes>52428800||objects.has(o.sha256)||o.verified!==true)bad();
    objects.set(o.sha256,o.bytes);uniqueBytes+=BigInt(o.bytes);
  }
  const seenRef=new Set();
  for(const r of input.references){
    if(!r||r.tenant!==tenant||!u(r.store)||!u(r.referenceId)||!sha(r.sha256)||!objects.has(r.sha256)||seenRef.has(r.referenceId))bad();
    seenRef.add(r.referenceId);const s=row(r.store),bytes=BigInt(objects.get(r.sha256));s.logicalBytes+=bytes;logicalBytes+=bytes;
    if(!refs.has(r.sha256))refs.set(r.sha256,new Set());refs.get(r.sha256).add(r.store);
  }
  // Point-in-time allocation, not historical byte-hours or an invoice.
  // Equal share among referencing rooftops, deterministic remainder.
  for(const [digest,bytes] of objects){
    const ids=[...(refs.get(digest)||[])].sort(),b=BigInt(bytes);
    if(!ids.length){unallocatedBytes+=b;continue}
    const count=BigInt(ids.length),share=b/count,rem=b%count;
    ids.forEach((s,i)=>row(s).allocatedBytes+=share+(BigInt(i)<rem?1n:0n));
  }
  // One finalized UTC day per rooftop, for this month's delivery gateway only.
  // Upstream must reconcile duplicate events, cache hits and origin transfer.
  // Missing days are never interpreted as verified zero.
  for(const w of input.meterWindows){
    if(!w||w.tenant!==tenant||!u(w.store)||typeof w.day!=="string"||!w.day.startsWith(month+"-")||! /^\d{4}-\d{2}-(0[1-9]|[12]\d|3[01])$/.test(w.day)||w.finalized!==true)bad();
    const y=Number(month.slice(0,4)),m=Number(month.slice(5,7)),day=Number(w.day.slice(8)),days=m===2?(y%4===0&&(y%100!==0||y%400===0)?29:28):[4,6,9,11].includes(m)?30:31;
    if(day>days||!["deliveryBytes","originBytes","requests","cacheHits"].every(k=>nat(w[k]))||w.cacheHits>w.requests)bad();
    const key=w.store+"/"+w.day;if(windows.has(key))bad();windows.add(key);
    const s=row(w.store);
    for(const k of ["deliveryBytes","originBytes","requests","cacheHits"])s[k]+=BigInt(w[k]);
    deliveryBytes+=BigInt(w.deliveryBytes);originBytes+=BigInt(w.originBytes);requests+=BigInt(w.requests);cacheHits+=BigInt(w.cacheHits);
  }
  // Existing budget rows are the source; never sum reservations as expense.
  for(const b of input.budgets){
    if(!b||b.tenant!==tenant||!u(b.store)||b.month!==month||!nat(b.settledCents)||!nat(b.reservedCents)||typeof b.frozen!=="boolean"||budgetStores.has(b.store))bad();
    budgetStores.add(b.store);const s=row(b.store);s.budgetPresent=true;s.budgetFrozen=b.frozen;s.settledCents=BigInt(b.settledCents);s.reservedCents=BigInt(b.reservedCents);settledCents+=s.settledCents;reservedCents+=s.reservedCents;
  }
  const encode=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==="bigint"?v.toString():v]));
  // Unknown is not zero: a rooftop with no finalized meter day has no measured
  // delivery, and one with no budget row has no measured spend.
  const metered=new Set([...windows].map(k=>k.split("/")[0]));
  const unknownIf=(o,cond,keys)=>{if(cond)for(const k of keys)o[k]=null;return o};
  return {tenant,month,measurement:"partial-point-in-time",catalogVerifiedBytes:uniqueBytes.toString(),logicalReferenceBytes:logicalBytes.toString(),unallocatedBytes:unallocatedBytes.toString(),distinctObjects:objects.size,referenceCount:seenRef.size,observedMeterDays:windows.size,coverageComplete:false,totals:unknownIf(unknownIf(encode({deliveryBytes,originBytes,requests,cacheHits,settledCents,reservedCents}),windows.size===0,["deliveryBytes","originBytes","requests","cacheHits"]),budgetStores.size===0,["settledCents","reservedCents"]),stores:[...stores.values()].sort((a,b)=>a.store.localeCompare(b.store)).map(encode).map(o=>unknownIf(unknownIf(o,!metered.has(o.store),["deliveryBytes","originBytes","requests","cacheHits"]),!o.budgetPresent,["settledCents","reservedCents"])),invoice:null};
}
