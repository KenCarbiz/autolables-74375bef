import assert from "node:assert/strict";
import {validateDiagnostics} from "./diagnostics-projection.mjs";
function runCases(assert){
 const tenant="a0000000-0000-4000-8000-000000000001";
 const mk=()=>({schemaVersion:1,tenantId:tenant,asOf:"2026-12-10T19:00:00+00:00",periodStart:"2026-12-01",catalog:{objects:"5",registeredBytes:"9007199254740993",masters:"2",backgrounds:"1",renditions:"1"},reviewStates:{"review-rights-current":"3","digest-blocked":"1"},jobStates:{processing:"2",reconciliation:"1"},expiredProcessingLeases:"1",deliveryHeadRecords:"1",generationBudget:{rows:"1",frozen:"0",capCents:"100",reservedCents:"20",settledCents:"50"},liveEligibleCoverage:null,actualStorageBilledBytes:null,bandwidthBytes:null,invoiceCents:null});
 let n=0;const check=fn=>{fn();n++};const v=validateDiagnostics(mk(),tenant);
 check(()=>assert.equal(v.catalog.registeredBytes,"9007199254740993"));check(()=>assert.equal(v.reviewStates.unreviewed,"0"));check(()=>assert.equal(v.jobStates.failed,"0"));check(()=>assert.equal(v.liveEligibleCoverage,null));check(()=>assert.equal(v.generationBudget.reservedCents,"20"));
 check(()=>{const a=mk();a.generationBudget={rows:"0",frozen:"0",capCents:null,reservedCents:null,settledCents:null};assert.equal(validateDiagnostics(a,tenant).generationBudget.capCents,null)});
 for(const mutate of [a=>a.tenantId="wrong",a=>a.schemaVersion=2,a=>a.asOf="bad",a=>a.periodStart="2026-11-01",a=>a.catalog.objects=5,a=>a.catalog.registeredBytes="-1",a=>a.reviewStates.unreviewed="1",a=>a.reviewStates.eligible="0",a=>a.jobStates.unknown="0",a=>a.expiredProcessingLeases="3",a=>a.generationBudget.frozen="2",a=>a.generationBudget.capCents=null,a=>a.generationBudget.rows="0",a=>a.liveEligibleCoverage="0",a=>a.invoiceCents="0",a=>a.rawVIN="test",a=>delete a.bandwidthBytes])check(()=>{const a=mk();mutate(a);assert.throws(()=>validateDiagnostics(a,tenant))});
 return n;
}
console.log(`${runCases(assert)} diagnostics contract cases passed`);
