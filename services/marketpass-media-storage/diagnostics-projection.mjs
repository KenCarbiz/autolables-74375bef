// Non-production read-only projection validator.
export function validateDiagnostics(x,tenant){
 const nat=v=>typeof v==="string"&&/^(0|[1-9]\d{0,39})$/.test(v);
 const fail=()=>{throw Error("invalid diagnostic projection")};
 const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 const exact=(v,keys)=>obj(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
 const top=["schemaVersion","tenantId","asOf","periodStart","catalog","reviewStates","jobStates","expiredProcessingLeases","deliveryHeadRecords","generationBudget","liveEligibleCoverage","actualStorageBilledBytes","bandwidthBytes","invoiceCents"];
 if(!exact(x,top)||x.schemaVersion!==1||x.tenantId!==tenant||typeof tenant!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(tenant)||typeof x.asOf!=="string"||!Number.isFinite(Date.parse(x.asOf))||typeof x.periodStart!=="string"||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(x.periodStart)||new Date(x.asOf).toISOString().slice(0,7)!==x.periodStart.slice(0,7))fail();
 const catalogKeys=["objects","registeredBytes","masters","backgrounds","renditions"];
 if(!exact(x.catalog,catalogKeys)||!catalogKeys.every(k=>nat(x.catalog[k])))fail();
 const reviewKeys=["digest-blocked","unreviewed","conflict","rejected","review-rights-current","rights-expired-or-invalid"],jobKeys=["queued","processing","reconciliation","review","ready","failed","cancelled"];
 const group=(v,keys)=>{if(!obj(v)||!Object.entries(v).every(([k,n])=>keys.includes(k)&&nat(n)))fail();return Object.fromEntries(keys.map(k=>[k,v[k]??"0"]))};
 const reviewStates=group(x.reviewStates,reviewKeys),jobStates=group(x.jobStates,jobKeys);
 if(Object.values(reviewStates).reduce((n,v)=>n+BigInt(v),0n)!==["masters","backgrounds","renditions"].reduce((n,k)=>n+BigInt(x.catalog[k]),0n))fail();
 if(!nat(x.expiredProcessingLeases)||BigInt(x.expiredProcessingLeases)>BigInt(jobStates.processing)||!nat(x.deliveryHeadRecords))fail();
 const b=x.generationBudget,keys=["rows","frozen","capCents","reservedCents","settledCents"];
 if(!exact(b,keys)||!nat(b.rows)||!nat(b.frozen)||BigInt(b.frozen)>BigInt(b.rows))fail();
 if(!keys.slice(2).every(k=>b.rows==="0"?b[k]===null:nat(b[k])))fail();
 if(["liveEligibleCoverage","actualStorageBilledBytes","bandwidthBytes","invoiceCents"].some(k=>x[k]!==null))fail();
 return {...x,catalog:{...x.catalog},generationBudget:{...b},reviewStates,jobStates};
}
