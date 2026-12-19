import { describe, expect, it } from "vitest";
import { estimateUsageCents, planBatch, exactFactoryEvidence, msrpAdjustedHeadline, canRequestPaidData } from "./intelligenceV2";
describe("AutoSpy V2 offline policy", () => {
  it("models the ten-rooftop monthly variable expense", () => {
    expect(estimateUsageCents({inventoryPages:60,enhancedDecodes:900,listingChecks:3000})).toBe(13800);
  });
  it("rejects negative and fractional request counts", () => {
    for (const inventoryPages of [-1,0.5,NaN,Infinity]) expect(() => estimateUsageCents({inventoryPages,enhancedDecodes:0,listingChecks:0})).toThrow();
  });
  it("honors the negotiated batch cap and rejects duplicate or injected ids", () => {
    expect(planBatch(["a","b","c"],2)).toEqual([["a","b"],["c"]]);
    expect(() => planBatch(["a","a"],2)).toThrow();
    expect(() => planBatch(["a,b"],2)).toThrow();
    expect(planBatch(Array.from({length:11},(_,i)=>String(i)),10).map(b=>b.length)).toEqual([10,1]);
    expect(() => planBatch(Array.from({length:1001},(_,i)=>String(i)),10)).toThrow();
    expect(() => planBatch(["a"],11)).toThrow();
    expect(() => planBatch(["a"],0)).toThrow();
  });
  const a = {vin:"5N1AL0MM0FC123456",version:"v1",buildCode:"b1",optionCodes:["X","Y"],optionsComplete:true,verified:true};
  const b = {...a,vin:"5N1AL0MM0FC123457",optionCodes:["y","x"]};
  it("requires complete verified equipment and separate VINs", () => {
    expect(exactFactoryEvidence(a,b)).toBe(true);
    expect(exactFactoryEvidence(a,a)).toBe(false);
    expect(exactFactoryEvidence(a,{...b,verified:false})).toBe(false);
    expect(exactFactoryEvidence(a,{...b,optionsComplete:false})).toBe(false);
    expect(exactFactoryEvidence(a,{...b,optionCodes:null})).toBe(false);
    expect(exactFactoryEvidence(a,{...b,optionCodes:["X"]})).toBe(false);
    expect(exactFactoryEvidence(a,{...b,buildCode:"b2"})).toBe(false);
  });
  it("keeps MSRP normalization explicit and rejects invalid values", () => {
    expect(msrpAdjustedHeadline(5450000,6000000,5800000)).toBe(5650000);
    expect(msrpAdjustedHeadline(0,6000000,5800000)).toBeNull();
    expect(msrpAdjustedHeadline(100,100,1000)).toBeNull();
  });
  it("denies paid activity unless every release gate and reservation passes", () => {
    const g={releaseEnabled:true,licenseVerified:true,providerCertified:true,remainingCents:100,reservationCents:100};
    expect(canRequestPaidData(g)).toBe(true);
    for (const key of ["releaseEnabled","licenseVerified","providerCertified"] as const) expect(canRequestPaidData({...g,[key]:false})).toBe(false);
    expect(canRequestPaidData({...g,remainingCents:99})).toBe(false);
    expect(canRequestPaidData({...g,reservationCents:0})).toBe(false);
  });
});
