import {describe,it,expect} from "vitest";
import {resolveRequestSponsors} from "./sponsorScopeV2";
const a={tenantId:"a",rooftopId:"1",providerDealerIds:["p1","p2"],authorized:true};
const b={tenantId:"b",rooftopId:"2",providerDealerIds:["p2"],authorized:true};
describe("request sponsor scope",()=>{
 it("selects only authorized overlapping rooftop scopes and deduplicates them",()=>{
  expect(resolveRequestSponsors(["p1","p2"],[a,b,a,{...b,tenantId:"c",authorized:false},{...b,tenantId:"d",providerDealerIds:["p3"]}])).toEqual([{tenantId:"a",rooftopId:"1"},{tenantId:"b",rooftopId:"2"}]);
 });
 it("requires every requested competitor to have an authorized sponsor",()=>{
  expect(()=>resolveRequestSponsors(["p1","p3"],[a,b])).toThrow("unfunded_provider_scope");
  expect(()=>resolveRequestSponsors(["p1"],[{...a,authorized:false}])).toThrow("unfunded_provider_scope");
 });
 it("rejects invalid request scopes",()=>{
  for(const ids of [[],[""],["p1","p1"]]) expect(()=>resolveRequestSponsors(ids,[a])).toThrow("invalid_provider_scope");
 });
});
