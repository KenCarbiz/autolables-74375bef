import { describe, expect, it, vi } from "vitest";
import { collectWatchlistV2, type V2CollectDeps } from "./collectV2";
import type { WatchMember } from "./collect";
const members: WatchMember[]=[{rooftopId:"a",providerDealerId:"pa",state:"active"},{rooftopId:"b",providerDealerId:"pb",state:"active"},{rooftopId:"c",providerDealerId:"pc",state:"paused"}];
const row=(owner:string,vin:string)=>({mc_rooftop_id:owner,vin,inventory_type:"new",price:50000,last_seen_at:"2026-12-11T06:00:00Z",build:{year:2027,make:"INFINITI",model:"QX60",trim:"LUXE"}});
const rows=[row("pa","5N1AL0MM0FC123456"),row("pb","5N1AL0MM0FC123457")];
function fixture(): V2CollectDeps {return {transport:{get:vi.fn(async()=>({status:200,body:{listings:rows,num_found:2}}))},reservePage:vi.fn(async()=>true),previous:vi.fn(async()=>new Map()),now:new Date("2026-12-11T12:00:00Z"),maxIds:10,pageSize:2,maxPagesPerBatch:2,releaseEnabled:true,licenseVerified:true,providerCertified:true};}
describe("V2 collection orchestration",()=>{
 it("shares a single request across selected dealers without including paused members",async()=>{
  const d=fixture(),out=await collectWatchlistV2(members,d);
  expect(d.reservePage).toHaveBeenCalledExactlyOnceWith(["pa","pb"],0);
  expect(d.transport.get).toHaveBeenCalledTimes(1);
  expect(out.a.rows[0].observation.competitorRooftopId).toBe("a");
  expect(out.b.rows[0].observation.competitorRooftopId).toBe("b");
  expect(out.a.status).toBe("baseline_pending");
  expect(out.a.events).toHaveLength(0);
  expect(out.c.status).toBe("paused");
 });
 it("fails closed for each missing authorization",async()=>{
  for(const key of ["releaseEnabled","licenseVerified","providerCertified"] as const){
   const d=fixture();d[key]=false;const out=await collectWatchlistV2(members,d);
   expect(out.a.reason).toBe("v2_not_authorized");expect(d.transport.get).not.toHaveBeenCalled();expect(d.reservePage).not.toHaveBeenCalled();
  }
 });
 it("reserves every page and discards partial batches after a later refusal",async()=>{
  const d=fixture();d.pageSize=1;
  d.transport.get=vi.fn(async()=>({status:200,body:{listings:[rows[0]],num_found:2}}));
  d.reservePage=vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const out=await collectWatchlistV2(members,d);
  expect(d.reservePage).toHaveBeenCalledTimes(2);expect(d.transport.get).toHaveBeenCalledTimes(1);
  for(const id of ["a","b"]){expect(out[id].reason).toBe("budget_refused");expect(out[id].rows).toHaveLength(0);expect(out[id].events).toHaveLength(0);}
  expect(d.previous).not.toHaveBeenCalled();
 });
 it("never advances a baseline for an incomplete response",async()=>{
  const d=fixture();d.transport.get=vi.fn(async()=>({status:200,body:{listings:[rows[0]],num_found:3}}));
  const out=await collectWatchlistV2(members,d);expect(out.a.status).toBe("failed");expect(out.a.rows).toHaveLength(0);expect(d.previous).not.toHaveBeenCalled();
 });
});

describe("V2 collection coverage and stop conditions",()=>{
 it("does not infer empty inventory from a combined response",async()=>{
  const d=fixture();d.transport.get=vi.fn(async()=>({status:200,body:{listings:[rows[0]],num_found:1}}));
  const out=await collectWatchlistV2(members,d);
  expect(out.a.status).toBe("baseline_pending");
  expect(out.b.reason).toBe("dealer_coverage_unverified");
  expect(d.previous).not.toHaveBeenCalledWith("b");
 });
 it("rejects duplicate provider IDs before requesting data",async()=>{
  const d=fixture();
  await expect(collectWatchlistV2([members[0],{...members[1],providerDealerId:"pa"}],d)).rejects.toThrow("duplicate_provider_dealer");
  expect(d.transport.get).not.toHaveBeenCalled();
 });
 it("stops subsequent batches after provider throttling",async()=>{
  const d=fixture();d.maxIds=1;d.transport.get=vi.fn(async()=>({status:429,body:null}));
  const out=await collectWatchlistV2(members,d);
  expect(d.transport.get).toHaveBeenCalledTimes(1);
  expect(d.reservePage).toHaveBeenCalledTimes(1);
  expect(out.a.reason).toContain("rate_limited");
  expect(out.b.reason).toBe("not_collected");
 });
 it("stops subsequent batches after a budget refusal",async()=>{
  const d=fixture();d.maxIds=1;d.reservePage=vi.fn(async()=>false);
  const out=await collectWatchlistV2(members,d);
  expect(d.reservePage).toHaveBeenCalledTimes(1);
  expect(d.transport.get).not.toHaveBeenCalled();
  expect(out.a.reason).toBe("budget_refused");
  expect(out.b.reason).toBe("not_collected");
 });
 it("refuses stale or undated provider inventory as fresh evidence",async()=>{
  for(const seen of ["2026-12-08T12:00:00Z",undefined]){
   const d=fixture();d.transport.get=vi.fn(async()=>({status:200,body:{listings:rows.map(r=>({...r,last_seen_at:seen})),num_found:2}}));
   const out=await collectWatchlistV2(members,d);
   expect(out.a.status).toBe("stale");expect(out.a.reason).toBe("provider_inventory_stale");expect(out.a.rows).toHaveLength(0);
  }
 });
 it("stops before dispatch when the validated total needs more pages than allowed",async()=>{
  const d=fixture();d.pageSize=1;d.maxPagesPerBatch=2;
  d.transport.get=vi.fn(async()=>({status:200,body:{listings:[rows[0]],num_found:3}}));
  const out=await collectWatchlistV2(members,d);
  expect(d.transport.get).toHaveBeenCalledTimes(1);expect(d.reservePage).toHaveBeenCalledTimes(1);
  expect(out.a.reason).toContain("page_limit_exceeded");
 });
});
