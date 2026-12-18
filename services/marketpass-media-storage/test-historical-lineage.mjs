import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {loadHistoricalDigests,lineageReachesHistorical,rootAttested,lineageFromAncestry,buildLineageGate,createServerLineageGate,ANCESTRY_SQL} from "./historical-digest-gate.mjs";

const h=s=>createHash("sha256").update(s).digest("hex");
const HIST=h("historical"),A=h("a"),B=h("b"),C=h("c"),D=h("d");
const manifest=new TextEncoder().encode(JSON.stringify({record_count:1,records:[{sha256:HIST}]}));
const pin={schema:"mp-artwork-repository-pin-v1",manifest_sha256:createHash("sha256").update(manifest).digest("hex"),expected_records:1};
const gate=loadHistoricalDigests(manifest,pin);
assert.equal(gate.ok,true);
const graph=m=>d=>m[d]??null;
const ATT={rootAttested:()=>true};

assert.deepEqual(lineageReachesHistorical(gate,[A],graph({[A]:[B],[B]:[C],[C]:[]}),ATT),{clean:true});
for(const depth of [1,2,5]){
  const m={};let prev=HIST;const chain=[];
  for(let i=0;i<depth;i++){chain.push(h("n"+i))}
  chain.forEach((d,i)=>{m[d]=[i+1<chain.length?chain[i+1]:HIST]});
  const r=lineageReachesHistorical(gate,[chain[0]],graph(m));
  assert.equal(r.clean,false);assert.equal(r.reason,"lineage-reaches-historical-artwork");
}
assert.equal(lineageReachesHistorical(gate,[A],graph({[A]:[B]})).reason,"lineage-record-missing");
assert.equal(lineageReachesHistorical(gate,[A],graph({[A]:[B],[B]:[A]})).reason,"lineage-cycle");
assert.equal(lineageReachesHistorical(gate,["zz"],graph({})).reason,"malformed-digest");
assert.equal(lineageReachesHistorical(gate,[],graph({})).reason,"lineage-input");
assert.equal(lineageReachesHistorical({ok:false},[A],graph({})).reason,"historical-gate");
assert.equal(lineageReachesHistorical(gate,[A,D],graph({[A]:[],[D]:[HIST]}),ATT).clean,false);
const diamond={[A]:[B,C],[B]:[D],[C]:[D],[D]:[]};
assert.deepEqual(lineageReachesHistorical(gate,[A],graph(diamond),ATT),{clean:true});
// A parentless node is not a clean root without a server attestation (a re-encoded historical picture with no recorded parents).
assert.equal(lineageReachesHistorical(gate,[A],graph({[A]:[]})).reason,"lineage-not-recorded");
assert.equal(lineageReachesHistorical(gate,[A],graph(diamond)).reason,"lineage-not-recorded");
assert.equal(lineageReachesHistorical(gate,[A],graph({[A]:[]}),{rootAttested:()=>false}).reason,"lineage-not-recorded");
assert.equal(lineageReachesHistorical(gate,[A],graph({[A]:[]}),{rootAttested:()=>"yes"}).reason,"lineage-not-recorded");
const T={registry:new Set([A]),receipts:new Map([[B,A]])};
assert.equal(rootAttested({origin:"original-provider-generation",providerReceiptSha256:B},A,T),true);
assert.equal(rootAttested({origin:"original-provider-generation",providerReceiptSha256:B},A),false);
assert.equal(rootAttested({origin:"original-provider-generation",providerReceiptSha256:C},A,T),false);
assert.equal(rootAttested({origin:"original-provider-generation",providerReceiptSha256:B},C,T),false);
assert.equal(rootAttested({origin:"original-provider-generation",providerReceiptSha256:B},A,{registry:[],receipts:new Set([B])}),false);
assert.equal(rootAttested({origin:"original-provider-generation"},A,T),false);
assert.equal(rootAttested({origin:"owner-supplied-reference",registryId:"ref-x",registrySha256:A},A,T),true);
assert.equal(rootAttested({origin:"owner-supplied-reference",registryId:"ref-x",registrySha256:A},A,{registry:new Set(),receipts:new Map()}),false);
assert.equal(rootAttested({origin:"owner-supplied-reference",registryId:"ref-x",registrySha256:B},A,T),false);
assert.equal(rootAttested({origin:"synthetic-test"},A,T),false);
const anc=lineageFromAncestry([{child_sha:A,parent_sha:B},{child_sha:B,parent_sha:C}],{[C]:{origin:"original-provider-generation",providerReceiptSha256:D}},{registry:[],receipts:new Map([[D,C]])});
const untrusted=lineageFromAncestry([{child_sha:A,parent_sha:B},{child_sha:B,parent_sha:C}],{[C]:{origin:"original-provider-generation",providerReceiptSha256:D}});
assert.equal(lineageReachesHistorical(gate,[A],untrusted.parentsOf,untrusted).reason,"lineage-not-recorded");
const built=buildLineageGate({gate,ancestryRows:[{child_sha:A,parent_sha:B},{child_sha:B,parent_sha:C}],records:{[C]:{origin:"original-provider-generation",providerReceiptSha256:D}},registry:[],receipts:new Map([[D,C]])});
assert.deepEqual(lineageReachesHistorical(built.gate,[A],built.parentsOf,built),{clean:true});
assert.throws(()=>buildLineageGate({gate,ancestryRows:[],records:{}}),/registry and receipts/);
assert.deepEqual(lineageReachesHistorical(gate,[A],anc.parentsOf,anc),{clean:true});
const anc2=lineageFromAncestry([{child_sha:A,parent_sha:B}],{});
assert.equal(lineageReachesHistorical(gate,[A],anc2.parentsOf,anc2).reason,"lineage-record-missing");
const anc3=lineageFromAncestry([{child_sha:A,parent_sha:HIST}],{});
assert.equal(lineageReachesHistorical(gate,[A],anc3.parentsOf,anc3).reason,"lineage-reaches-historical-artwork");
{
 const trust={records:{[C]:{origin:"original-provider-generation",providerReceiptSha256:D}},registry:[],receipts:new Map([[D,C]])};
 const sg=createServerLineageGate({gate,...trust});
 assert.equal(lineageReachesHistorical(sg.gate,[A],sg.parentsOf,sg).reason,"lineage-record-missing","the gate itself knows no ancestry");
 const reads=[];
 const la=await sg.refresh([A],async(sql,params)=>{reads.push([sql,params]);return [{child_sha:A,parent_sha:B},{child_sha:B,parent_sha:C}];});
 assert.equal(la.rows,2);assert.deepEqual(reads,[[ANCESTRY_SQL,["{"+A+"}"]]]);
 assert.deepEqual(lineageReachesHistorical(sg.gate,[A],la.parentsOf,la),{clean:true});
 const lb=await sg.refresh([A],async()=>[{child_sha:A,parent_sha:HIST}]);
 assert.equal(lineageReachesHistorical(sg.gate,[A],lb.parentsOf,lb).reason,"lineage-reaches-historical-artwork");
 assert.deepEqual(lineageReachesHistorical(sg.gate,[A],la.parentsOf,la),{clean:true},"a later refresh never changes an earlier job's lookup");
 assert.equal(lineageReachesHistorical(sg.gate,[A],sg.parentsOf,sg).reason,"lineage-record-missing","and never changes the shared gate");
 assert.ok(Object.isFrozen(la));
 await assert.rejects(sg.refresh(["not-a-digest"],async()=>[]),/roots/);
 await assert.rejects(sg.refresh([A],async()=>null),/rows/);
 assert.throws(()=>createServerLineageGate({gate,records:{}}),/registry and receipts/);
}
console.log("historical lineage: ok");
