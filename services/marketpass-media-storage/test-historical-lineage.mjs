import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {loadHistoricalDigests,lineageReachesHistorical} from "./historical-digest-gate.mjs";

const h=s=>createHash("sha256").update(s).digest("hex");
const HIST=h("historical"),A=h("a"),B=h("b"),C=h("c"),D=h("d");
const manifest=new TextEncoder().encode(JSON.stringify({record_count:1,records:[{sha256:HIST}]}));
const pin={schema:"mp-artwork-repository-pin-v1",manifest_sha256:createHash("sha256").update(manifest).digest("hex"),expected_records:1};
const gate=loadHistoricalDigests(manifest,pin);
assert.equal(gate.ok,true);
const graph=m=>d=>m[d]??null;

assert.deepEqual(lineageReachesHistorical(gate,[A],graph({[A]:[B],[B]:[C],[C]:[]})),{clean:true});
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
assert.equal(lineageReachesHistorical(gate,[A,D],graph({[A]:[],[D]:[HIST]})).clean,false);
const diamond={[A]:[B,C],[B]:[D],[C]:[D],[D]:[]};
assert.deepEqual(lineageReachesHistorical(gate,[A],graph(diamond)),{clean:true});
console.log("historical lineage: ok");
