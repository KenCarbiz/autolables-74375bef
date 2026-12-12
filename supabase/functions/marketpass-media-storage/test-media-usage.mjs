import assert from "node:assert/strict";
import {summarizeMediaUsage} from "./media-usage.mjs";
function runCases(assert){
 const tenant="a0000000-0000-4000-8000-000000000001",uid=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0"),a=uid(2),b=uid(3),x="a".repeat(64),y="b".repeat(64),month="2026-12";
 const mk=()=>({tenant,month,objects:[{tenant,sha256:x,bytes:101,verified:true},{tenant,sha256:y,bytes:40,verified:true}],references:[{tenant,store:a,referenceId:uid(10),sha256:x},{tenant,store:a,referenceId:uid(11),sha256:x},{tenant,store:b,referenceId:uid(12),sha256:x}],meterWindows:[{tenant,store:a,day:"2026-12-01",finalized:true,deliveryBytes:800,originBytes:200,requests:8,cacheHits:6}],budgets:[{tenant,store:a,month,settledCents:23,reservedCents:17,frozen:false}]});
 let n=0;const check=fn=>{fn();n++};
 const result=summarizeMediaUsage(mk());
 for(const [k,v] of [["catalogVerifiedBytes","141"],["logicalReferenceBytes","303"],["unallocatedBytes","40"],["distinctObjects",2],["referenceCount",3],["observedMeterDays",1],["coverageComplete",false],["invoice",null]])check(()=>assert.equal(result[k],v));
 for(const [k,v] of [["deliveryBytes","800"],["originBytes","200"],["requests","8"],["cacheHits","6"],["settledCents","23"],["reservedCents","17"]])check(()=>assert.equal(result.totals[k],v));
 check(()=>assert.equal(result.stores[0].allocatedBytes,"51"));check(()=>assert.equal(result.stores[1].allocatedBytes,"50"));
 check(()=>assert.equal(result.stores[1].budgetPresent,false));check(()=>assert.equal(result.stores[0].logicalBytes,"202"));
 check(()=>{const z=mk();z.references.reverse();assert.equal(summarizeMediaUsage(z).stores[0].allocatedBytes,"51")});
 check(()=>{const z=mk();z.references=[];assert.equal(summarizeMediaUsage(z).unallocatedBytes,"141")});
 check(()=>{const z=mk();z.meterWindows=[];assert.equal(summarizeMediaUsage(z).coverageComplete,false)});
 check(()=>{const z=mk();z.budgets[0].frozen=true;assert.equal(summarizeMediaUsage(z).stores[0].budgetFrozen,true)});
 check(()=>{const z=mk();z.meterWindows=[];const r=summarizeMediaUsage(z);for(const k of ["deliveryBytes","originBytes","requests","cacheHits"])assert.equal(r.totals[k],null);assert.equal(r.totals.settledCents,"23");for(const s of r.stores)for(const k of ["deliveryBytes","originBytes","requests","cacheHits"])assert.equal(s[k],null)});
 check(()=>{const z=mk();z.budgets=[];const r=summarizeMediaUsage(z);for(const k of ["settledCents","reservedCents"]){assert.equal(r.totals[k],null);for(const s of r.stores)assert.equal(s[k],null)}assert.equal(r.totals.deliveryBytes,"800")});
 check(()=>{const r=summarizeMediaUsage(mk());const sa=r.stores.find(s=>s.store===a),sb=r.stores.find(s=>s.store===b);assert.equal(sa.deliveryBytes,"800");assert.equal(sa.settledCents,"23");assert.equal(sb.deliveryBytes,null);assert.equal(sb.requests,null);assert.equal(sb.settledCents,null);assert.equal(sb.reservedCents,null)});
 check(()=>{const z=mk();z.meterWindows[0].deliveryBytes=0;z.meterWindows[0].originBytes=0;z.meterWindows[0].requests=0;z.meterWindows[0].cacheHits=0;const r=summarizeMediaUsage(z);assert.equal(r.totals.deliveryBytes,"0");assert.equal(r.stores.find(s=>s.store===a).requests,"0")});
 check(()=>{const z=mk();z.budgets[0].settledCents=0;z.budgets[0].reservedCents=0;const r=summarizeMediaUsage(z);assert.equal(r.totals.settledCents,"0");assert.equal(r.stores.find(s=>s.store===a).reservedCents,"0")});
 for(const mutate of [z=>z.objects.push(z.objects[0]),z=>z.objects[0].tenant=uid(99),z=>z.objects[0].verified=false,z=>z.objects[0].bytes=-1,z=>z.objects[0].bytes=52428801,z=>z.references.push(z.references[0]),z=>z.references[0].sha256="c".repeat(64),z=>z.references[0].tenant=uid(99),z=>z.meterWindows.push(z.meterWindows[0]),z=>z.meterWindows[0].finalized=false,z=>z.meterWindows[0].day="2026-11-01",z=>z.meterWindows[0].cacheHits=9,z=>z.meterWindows[0].originBytes=-1,z=>z.budgets.push(z.budgets[0]),z=>z.budgets[0].settledCents=0.5,z=>z.budgets[0].tenant=uid(99),z=>z.month="2026-13"]){check(()=>{const z=mk();mutate(z);assert.throws(()=>summarizeMediaUsage(z))})}
 check(()=>{const z=mk();z.month="2026-02";z.budgets[0].month=z.month;z.meterWindows[0].day="2026-02-30";assert.throws(()=>summarizeMediaUsage(z))});
 return n;
}
console.log(`${runCases(assert)} media accounting cases passed`);
