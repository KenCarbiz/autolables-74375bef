import {describe,it,expect} from "vitest";
import {parseInfinitiGenerationReview} from "./infinitiGenerationReview";

const row=(id:string,oem="infiniti",destination="marketpass",state="approved",usable=true,kind="native-composition")=>({id,oem,destination,state,usable,kind});
const sample=()=>({
 schema:"mp-admin-generation-projection-v1",version:"v1",readOnly:true,generatedAt:"2026-12-19T12:00:00Z",
 control:{mode:"disabled",emergencyStop:false,exclusionsImported:true,realProviderLocked:true},
 cameras:[],oemCoverage:[{oem:"infiniti",catalogs:[{status:"pinned"}],configurations:[{}]},{oem:"nissan",catalogs:[],configurations:[{},{}]}],
 backgroundMasters:[],library:[row("a"),row("b","infiniti","inventory"),row("c","nissan"),row("d","infiniti","marketpass","approved",false),row("e","infiniti","marketpass","verified",true)],
 jobs:{byState:{},recent:[]},spend:{budgets:[],authorizations:[],reconciledCharges:[]},missingArtwork:[],releaseBlockers:[]
});
describe("INFINITI MarketPASS generation review",()=>{
 it("limits observations to the OEM and destination; never asserts delivery coverage",()=>{
  const result=parseInfinitiGenerationReview(sample());
  expect(result?.byKind.find(r=>r.kind==="native-composition")).toEqual({kind:"native-composition",reported:3,approvedUsable:1});
  expect(result?.allDestinationConfigurationCount).toBe(1);
  expect(result?.allDestinationPinnedCatalogCount).toBe(1);
  expect(result?.deliveryCoverage).toBeNull();
 });
 it("distinguishes validated empty counts from unvalidated or ambiguous scope",()=>{
  expect(parseInfinitiGenerationReview({...sample(),library:[]})?.byKind.every(r=>r.reported===0)).toBe(true);
  expect(parseInfinitiGenerationReview({...sample(),oemCoverage:[]})).toBeNull();
  expect(parseInfinitiGenerationReview({...sample(),library:[row("a"),row("a")]})).toBeNull();
  expect(parseInfinitiGenerationReview({...sample(),library:[{...row("a"),destination:undefined}]})).toBeNull();
  expect(parseInfinitiGenerationReview({...sample(),library:[row("a","infiniti","marketpass","approved",true,"unexpected")]})).toBeNull();
  expect(parseInfinitiGenerationReview({...sample(),readOnly:false})).toBeNull();
 });
 it("does not return raw records or private object keys",()=>{
  const result=parseInfinitiGenerationReview({...sample(),library:[{...row("a"),storageKey:"private-test"}]});
  expect(JSON.stringify(result)).not.toContain("private-test");
 });
});
