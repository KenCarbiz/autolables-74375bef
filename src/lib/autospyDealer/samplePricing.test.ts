import {describe,it,expect} from "vitest";
import {parseSamplePrice,adjustSamplePrice,samplePricePosition} from "./samplePricing";
describe("local sample pricing math",()=>{
 it("rejects invalid, nonpositive, nonfinite and out-of-range values",()=>{for(const raw of ["","-1","0","NaN","Infinity","1e3","1.001","10000001"])expect(parseSamplePrice(raw)).toBeNull();expect(parseSamplePrice("49995.50")).toBe(49995.5);});
 it("calculates bounded adjustments and comparison deltas",()=>{expect(adjustSamplePrice("49995",-100)).toBe("49895");expect(adjustSamplePrice("50",-50)).toBeNull();expect(adjustSamplePrice("10000000",50)).toBeNull();expect(samplePricePosition(48900,48900)).toEqual({delta:0,label:"Tied"});expect(samplePricePosition(48650,48900)).toEqual({delta:-250,label:"Below comparison"});expect(samplePricePosition(NaN,48900)).toBeNull();});
});
