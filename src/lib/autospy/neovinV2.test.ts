import {describe,it,expect,vi} from "vitest";
import {enrichFactoryBuild,planEnrichment} from "./neovinV2";
const vin="5N1AL0MM0FC123456", other="5N1AL0MM0FC123457";
const evidence={vin,version:"v",buildCode:"b",optionCodes:["P1"],optionsComplete:true,verified:true};
describe("NeoVIN V2 candidate",()=>{
 it("plans only unique missing valid VINs",()=>{
   expect(planEnrichment([vin,vin,other,"bad"],new Set([other]),10)).toEqual([vin]);
   expect(planEnrichment([vin],new Set(),0)).toEqual([]);
   expect(()=>planEnrichment([vin],new Set(),-1)).toThrow();
 });
 it("does not contact provider without contract and reservation",async()=>{
   const get=vi.fn(async()=>({status:200,body:{}})), reserve=vi.fn(async()=>false);
   expect(await enrichFactoryBuild(vin,{get},{contractCertified:false,parse:()=>evidence},reserve)).toMatchObject({reason:"uncertified_contract"});
   expect(reserve).not.toHaveBeenCalled();
   expect(await enrichFactoryBuild(vin,{get},{contractCertified:true,parse:()=>evidence},reserve)).toMatchObject({reason:"budget_denied"});
   expect(get).not.toHaveBeenCalled();
 });
 it("validates VIN binding and completeness",async()=>{
   for(const e of [{...evidence,vin:other},{...evidence,optionsComplete:false},{...evidence,optionCodes:null},{...evidence,buildCode:""}]){
     expect(await enrichFactoryBuild(vin,{get:async()=>({status:200,body:{}})},{contractCertified:true,parse:()=>e},async()=>true)).toMatchObject({kind:"unverified"});
   }
   expect(await enrichFactoryBuild(vin,{get:async()=>({status:200,body:{}})},{contractCertified:true,parse:()=>evidence},async()=>true)).toMatchObject({kind:"verified",evidence});
 });
 it("reports rate limiting without verified evidence",async()=>{
   expect(await enrichFactoryBuild(vin,{get:async()=>({status:429,body:{}})},{contractCertified:true,parse:()=>evidence},async()=>true)).toMatchObject({kind:"rate_limited"});
 });
});
