import {describe,it,expect,vi} from "vitest";
import {executeCollectionV2,type RuntimeCollectionDeps} from "./runtimeCollectionV2";
import type {WatchMember} from "./collect";
const members:WatchMember[]=[{rooftopId:"a",providerDealerId:"pa",state:"active"}];
const watches=[{tenantId:"tenant-a",rooftopId:"store-a",providerDealerIds:["pa"],authorized:true}];
const requestId="12345678-1234-4234-8234-123456789abc";
function fixture():RuntimeCollectionDeps{return {transport:{get:vi.fn(async()=>({status:200,body:{listings:[],num_found:0}}))},previous:vi.fn(async()=>new Map()),now:new Date("2026-12-11T12:00:00Z"),maxIds:10,pageSize:1,maxPagesPerBatch:2,releaseEnabled:true,licenseVerified:true,providerCertified:true,loadAuthorizedWatches:vi.fn(async()=>watches),reserveShared:vi.fn(async()=>true),newRequestId:()=>requestId,inventoryPageMicrousd:1000000};}
describe("unified collection authorization",()=>{
 it("resolves current sponsors and reserves before contacting the provider",async()=>{
  const d=fixture();const order:string[]=[];
  d.reserveShared=vi.fn(async()=>{order.push("reserve");return true;});
  d.transport.get=vi.fn(async()=>{order.push("provider");return {status:200,body:{listings:[],num_found:0}};});
  await executeCollectionV2(members,d);
  expect(order).toEqual(["reserve","provider"]);
  expect(d.reserveShared).toHaveBeenCalledWith({requestId,operation:"inventory_page",totalMicrousd:1000000,sponsors:[{tenantId:"tenant-a",rooftopId:"store-a"}]});
 });
 it("refuses requests if sponsor coverage is missing or reservation fails",async()=>{
  for(const reason of ["scope","budget","error"]){
   const d=fixture();
   if(reason==="scope")d.loadAuthorizedWatches=async()=>[];
   if(reason==="budget")d.reserveShared=async()=>false;
   if(reason==="error")d.reserveShared=async()=>{throw Error("unavailable");};
   const out=await executeCollectionV2(members,d);
   expect(out.a.reason).toBe("budget_refused");expect(d.transport.get).not.toHaveBeenCalled();
  }
 });
 it("refuses invalid rates and request identities",async()=>{
  const d=fixture();d.inventoryPageMicrousd=0;
  await expect(executeCollectionV2(members,d)).rejects.toThrow("invalid_certified_rate");
  const e=fixture();e.newRequestId=()=>"invalid";
  await executeCollectionV2(members,e);expect(e.reserveShared).not.toHaveBeenCalled();expect(e.transport.get).not.toHaveBeenCalled();
 });
});
