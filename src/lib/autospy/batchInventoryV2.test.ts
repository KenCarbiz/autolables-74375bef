import { describe, expect, it } from "vitest";
import { collectBatchedInventory } from "./batchInventoryV2";
import type { AutospyTransport } from "./provider";
const dealers = [{rooftopId:"local-a",providerDealerId:"a"},{rooftopId:"local-b",providerDealerId:"b"}];
const now = new Date("2026-12-11T12:00:00Z");
const config = {maxIds:10,pageSize:2,maxPagesPerBatch:2};
const listing = (owner: string, vin: string) => ({mc_rooftop_id:owner,vin,inventory_type:"new",price:50000,build:{year:2027,make:"INFINITI",model:"QX60",trim:"LUXE"}});
const a = listing("a","5N1AL0MM0FC123456"), b = listing("b","5N1AL0MM0FC123457");
const run = (listings: unknown[], total=listings.length) => collectBatchedInventory({get:async()=>({status:200,body:{listings,num_found:total}})},dealers,config,now);
describe("candidate batched inventory",()=>{
  it("attributes two competitors by explicit rooftop, not position",async()=>{
    const calls: Record<string,string>[]=[];
    const transport: AutospyTransport={get:async(_path,params)=>{calls.push(params);return {status:200,body:{num_found:2,listings:[b,a]}};}};
    const result=await collectBatchedInventory(transport,dealers,config,now);
    expect(result.complete).toBe(true);
    expect(result.rows.map(x=>x.observation.competitorRooftopId)).toEqual(["local-b","local-a"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].mc_rooftop_id).toBe("a,b");
  });
  it("rejects foreign, missing and conflicting ownership",async()=>{
    for(const row of [{...a,mc_rooftop_id:"foreign"},{...a,mc_rooftop_id:null},{...a,dealer:{mc_rooftop_id:"b"}}]){
      const result=await run([row]);
      expect(result.complete).toBe(false);
      expect(result.rows).toHaveLength(0);
      expect(result.issues).toContain("unverified_rooftop");
    }
  });
  it("attributes modern-only rooftop identities even for two stores in the same group", async()=>{
    const {mc_rooftop_id: _a, ...ra}=a, {mc_rooftop_id: _b, ...rb}=b;
    const result=await run([{...rb,mc_dealership:{mc_rooftop_id:"b",mc_dealership_group_id:"group"}},
      {...ra,mc_dealership:{mc_rooftop_id:"a",mc_dealership_group_id:"group"}}]);
    expect(result.complete).toBe(true);
    expect(result.rows.map(x=>x.observation.competitorRooftopId)).toEqual(["local-b","local-a"]);
    expect((await run([{...a,dealer:{mc_rooftop_id:"a"},mc_dealership:{mc_rooftop_id:"a"}}])).complete).toBe(true);
  });
  it("refuses conflicting, malformed or unselected modern rooftop identities, even within one group",async()=>{
    const {mc_rooftop_id: _, ...row}=a;
    for(const candidate of [
      {...a,mc_dealership:{mc_rooftop_id:"b",mc_dealership_group_id:"group"}},
      {...row,dealer:{mc_rooftop_id:"a"},mc_dealership:{mc_rooftop_id:"b",mc_dealership_group_id:"group"}},
      {...row,mc_dealership:{mc_rooftop_id:"foreign",mc_dealership_group_id:"group"}},
      {...a,mc_dealership:{mc_rooftop_id:null}},
      {...row,mc_dealership:{mc_dealership_group_id:"group"}},
    ]){
      const result=await run([candidate]);
      expect(result.complete).toBe(false); expect(result.rows).toHaveLength(0); expect(result.issues).toContain("unverified_rooftop");
    }
  });
  it("never marks truncated pages complete",async()=>{
    expect((await run([a],3)).complete).toBe(false);
  });
  it("keeps the most recently seen advertisement when a rooftop lists the same VIN twice",async()=>{
    const older={...a,price:41000,last_seen_at:"2026-12-10T06:00:00Z"},newer={...a,price:40000,last_seen_at:"2026-12-11T06:00:00Z"};
    for(const order of [[older,newer],[newer,older]]){
      const result=await run(order);
      expect(result.complete).toBe(true);expect(result.duplicates).toBe(1);expect(result.rows).toHaveLength(1);
      expect(Date.parse(result.rows[0].observation.observedAt!)).toBe(Date.parse(newer.last_seen_at));
    }
    const tie=await run([{...a,price:41000},{...a,price:40000}]);
    expect(tie.complete).toBe(true);expect(tie.rows).toHaveLength(1);
  });
  it("handles later-page rate limiting without claiming full coverage",async()=>{
    const result=await collectBatchedInventory({get:async(_p,params)=>params.start==="0"?{status:200,body:{num_found:3,listings:[a,b]}}:{status:429,body:{}}},dealers,config,now);
    expect(result.complete).toBe(false);
    expect(result.issues).toContain("rate_limited");
    expect(result.rows).toHaveLength(2);
  });
  it("does not accept an invalid listing or malformed response",async()=>{
    expect((await run([{...a,vin:"invalid"}])).complete).toBe(false);
    const result=await collectBatchedInventory({get:async()=>({status:200,body:{}})},dealers,config,now);
    expect(result.complete).toBe(false);
  });
});
