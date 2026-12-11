import {describe,it,expect} from "vitest";
import {planObservationPersistence} from "./persistenceV2";
import {parseInventoryRow} from "./provider";
import type {DealerRun} from "./collect";
const now=new Date("2026-12-11T12:00:00Z");
const license={contractRef:"fixture",sharedStorageAllowed:true,validUntil:"2026-12-12T00:00:00Z",retentionSeconds:86400};
function fixture():DealerRun{
 const row=parseInventoryRow({vin:"5N1AL0MM0FC123456",id:"listing1",inventory_type:"new",price:50000,msrp:55000,last_seen_at:"2026-12-11T10:00:00Z",vdp_url:"https://example.com/car?api_key=secret&view=1",build:{year:2027,make:"INFINITI",model:"QX60",trim:"LUXE"}},"dealer1",now.toISOString())!;
 return {status:"baseline_pending",reason:null,rows:[row],events:[],baselines:1,unchanged:0};
}
describe("licensed persistence planning",()=>{
 it("binds observations to the dealer, expiry and contract and strips credentials",()=>{
  const out=planObservationPersistence("dealer1",fixture(),license,now);
  expect(out.contractRef).toBe("fixture");expect(out.observations[0].dealer_id).toBe("dealer1");
  expect(Date.parse(out.observations[0].expires_at)).toBe(Date.parse(license.validUntil));
  expect(out.observations[0].msrp_cents).toBe(5500000);
  expect(out.observations[0].source_url).toBe("https://example.com/car?view=1");
 });
 it("rejects incomplete, unauthorized, duplicate and wrong-dealer observations",()=>{
  expect(()=>planObservationPersistence("dealer1",{...fixture(),status:"failed"},license,now)).toThrow();
  expect(()=>planObservationPersistence("dealer1",fixture(),{...license,sharedStorageAllowed:false},now)).toThrow();
  expect(()=>planObservationPersistence("dealer2",fixture(),license,now)).toThrow();
  const run=fixture();run.rows.push(run.rows[0]);
  expect(()=>planObservationPersistence("dealer1",run,license,now)).toThrow();
 });
 it("rejects expired evidence and future source timestamps",()=>{
  expect(()=>planObservationPersistence("dealer1",fixture(),{...license,retentionSeconds:60},now)).toThrow("expired_observation");
  const run=fixture();run.rows[0].observation.observedAt="2026-12-11T13:00:00Z";
  expect(()=>planObservationPersistence("dealer1",run,license,now)).toThrow();
 });
});
