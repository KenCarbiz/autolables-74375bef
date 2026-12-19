import {describe,it,expect} from "vitest";
import {allocateSharedCost} from "./allocationV2";
describe("shared expense allocation",()=>{
 const a={tenantId:"a",rooftopId:"1"}, b={tenantId:"b",rooftopId:"2"}, c={tenantId:"c",rooftopId:"3"};
 it("preserves every microdollar with deterministic remainder allocation",()=>{
  const rows=allocateSharedCost(1000000,[c,a,b]);
  expect(rows.map(x=>x.reservedMicrousd)).toEqual([333334,333333,333333]);
  expect(rows.reduce((sum,x)=>sum+x.reservedMicrousd,0)).toBe(1000000);
  expect(rows).toEqual(allocateSharedCost(1000000,[b,c,a]));
 });
 it("rejects duplicate sponsors, invalid costs and empty scopes",()=>{
  for(const amount of [0,-1,1.5,NaN,Infinity]) expect(()=>allocateSharedCost(amount,[a])).toThrow();
  expect(()=>allocateSharedCost(10,[a,a])).toThrow();
  expect(()=>allocateSharedCost(10,[])).toThrow();
  expect(()=>allocateSharedCost(1,[a,b])).toThrow();
  expect(()=>allocateSharedCost(10,[{tenantId:"",rooftopId:"1"}])).toThrow();
 });
 it("does not mutate input",()=>{
  const sponsors=[b,a];allocateSharedCost(100,sponsors);expect(sponsors).toEqual([b,a]);
 });
});
