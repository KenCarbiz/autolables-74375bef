import { describe, expect, it } from "vitest";
import { oemLabelCopyOf } from "../../../../../supabase/functions/factory-sticker-orchestrate/oemLabelCopy.ts";
const vin = "5N1AL1HZ6VC346379";
const valid = {vin, source_sha256: "a".repeat(64), reviewed_at:"2026-12-13T21:30:00Z", base_msrp:1000, destination:100, total:1200,
  options:[{name:"Priced equipment",price:100,contents:[]},{name:"Unpriced package",price:null,contents:[]}]};
describe("OEM informational-copy input validation", () => {
  it("accepts an explicitly unpriced option without representing it as zero", () => {
    expect(oemLabelCopyOf(valid,vin)?.lines[1].price).toBeNull();
  });
  it.each(["not a timestamp","2026-12-13","2026-12-13T21:30:00"])("rejects invalid review metadata %s", reviewed_at => {
    expect(oemLabelCopyOf({...valid,reviewed_at},vin)).toBeNull();
  });
  it.each([undefined,null,"bad",-100,0])("rejects invalid base price %s",base_msrp => {
    expect(oemLabelCopyOf({...valid,base_msrp},vin)).toBeNull();
  });
  it.each([undefined,null,"bad",-1])("rejects invalid destination %s",destination => {
    expect(oemLabelCopyOf({...valid,destination},vin)).toBeNull();
  });
  it.each([undefined,null,"bad",-1])("rejects invalid total %s",total => {
    expect(oemLabelCopyOf({...valid,total},vin)).toBeNull();
  });
  it.each([undefined,"bad",-1,0.001,"1e2",Infinity])("rejects malformed option price %s instead of coercing it to unpriced",price => {
    expect(oemLabelCopyOf({...valid, options:[...valid.options,{name:"Invalid extra line",price}]},vin)).toBeNull();
  });
  it.each([null,{}, {price:null}, {name:"  ",price:null}, {name:"Bad contents",price:null,contents:[false]}])("rejects malformed line %j instead of dropping it",line => {
    expect(oemLabelCopyOf({...valid,options:[...valid.options,line]},vin)).toBeNull();
  });
  it("requires an explicit option array, even when total equals base and destination", () => {
    expect(oemLabelCopyOf({...valid,total:1100,options:undefined},vin)).toBeNull();
    expect(oemLabelCopyOf({...valid,total:1100,options:[]},vin)).not.toBeNull();
  });
  it("reconciles exact integer cents and refuses a one-cent mismatch", () => {
    const copy = {...valid,base_msrp:"1000.01",destination:"100.02",total:"1200.06",options:[{name:"Option",price:"100.03"}]};
    expect(oemLabelCopyOf(copy,vin)?.total).toBe(1200.06);
    expect(oemLabelCopyOf({...copy,total:"1200.07"},vin)).toBeNull();
  });
});
