import {describe,it,expect,vi} from "vitest";
import {readLiveChevroletDashboard,type LiveCaller,type LiveDeps} from "./liveChevroletDashboardCandidate";
import {NO_CAPABILITIES} from "./contracts";
import {price,factory} from "./inventoryPositionReportV2.fixture";
const now=new Date("2026-12-13T12:00:00Z"),observed="2026-12-13T10:00:00Z",expires="2026-12-14T00:00:00Z";
const scope={tenantId:"a0000000-0000-4000-8000-000000000001",rooftopId:"10000000-0000-4000-8000-000000000001",oem:"CHEVROLET"};
const caller:LiveCaller={...scope,userId:"40000000-0000-4000-8000-000000000001",caps:{...NO_CAPABILITIES,available:true,canViewReports:true,canViewComparisons:true,oems:["CHEVROLET"]}};
const vin=(i:number)=>"1GCZZZZ00T"+String(i).padStart(7,"0");
const build={year:2026,make:"CHEVROLET",model:"Silverado 1500",trim:"LT",drivetrain:"4WD",powertrain:"gas V8",body:"crew cab short bed"};
export function dashboardPacket(){
 const selectedDealers=Array.from({length:5},(_,i)=>({rooftopId:"r"+i,name:"Test competitor "+i,oem:scope.oem,status:"fresh"}));
 return {state:"ready",schema:"autospy-live-evidence-candidate/1",scope:{...scope},asOf:now.toISOString(),licenseExpiresAt:expires,watchlistVersion:1,watchlistFingerprint:"0123456789abcdef0123456789abcdef",unclassifiedOwnInventory:0,
 selectedDealers,own:[5200000,5000000,4900000].map((advertisedCents,i)=>({listingId:"own"+i,vin:vin(i+1),stockNumber:"S"+i,ymm:"2026 Chevrolet Silverado 1500",trim:"LT",rawBuild:{...build},advertisedCents,priceBasis:"advertised_cash",priceObservedAt:observed,priceExpiresAt:expires,factory:factory(vin(i+1)),factoryExpiresAt:expires})),
 competitors:selectedDealers.map((d,i)=>({evidence:{evidenceId:"obs"+i,rooftopId:d.rooftopId,listingInstanceId:"list"+i,vin:vin(100+i),build:{...build},price:price(5000000+i*100000),observedAt:observed},factory:factory(vin(100+i)),factoryExpiresAt:expires,msrpCents:6000000,availability:"active",expiresAt:expires}))};
}
export function depsFixture(){
 const env:Record<string,string>={AUTOSPY_RELEASE_ENABLED:"true",AUTOSPY_LIVE_CHEVROLET_READ_ENABLED:"true",AUTOSPY_V2_CERTIFIED_CONTRACT_REF:"scratch-contract",AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION:"scratch-decoder"};
 const deps={getEnv:(k:string)=>env[k],resolve:vi.fn(async():Promise<LiveCaller|null>=>caller),
 read:vi.fn(async():Promise<{data:unknown;error:unknown}>=>({data:dashboardPacket(),error:null})),
 reauthorize:vi.fn(async():Promise<{validUntil:string}|null>=>({validUntil:expires})),now:()=>now} satisfies LiveDeps;
 return {deps,env};
}
describe("authorized Chevrolet live read candidate",()=>{
 it("derives ranks on the server and exposes only the short-lived report",async()=>{
  const {deps}=depsFixture();const r=await readLiveChevroletDashboard(deps);
  expect(r.status).toBe(200);expect(r.headers["Cache-Control"]).toContain("no-store");
  expect(r.body).toMatchObject({schema:"autospy-live-dashboard-candidate/1",scope,totals:{inventory:3,ranked:3,aboveLowest:1,atLowest:1,belowLowest:1},validUntil:"2026-12-13T12:00:15.000Z",strategicRecommendations:"not_authorized"});
  expect(deps.read).toHaveBeenCalledWith({p_user:caller.userId,p_tenant:scope.tenantId,p_store:scope.rooftopId,p_oem:scope.oem,p_contract:"scratch-contract",p_decoder:"scratch-decoder"});
  expect(deps.resolve).toHaveBeenCalledTimes(2);expect(deps.reauthorize).toHaveBeenCalledWith(caller,1,"0123456789abcdef0123456789abcdef");
  expect(JSON.stringify(r.body)).not.toMatch(/rawBuild|scratch-contract|scratch-decoder|source_receipt/);
 });
 it("denies disabled or uncertified configurations before database reads",async()=>{
  for(const key of ["AUTOSPY_RELEASE_ENABLED","AUTOSPY_LIVE_CHEVROLET_READ_ENABLED","AUTOSPY_V2_CERTIFIED_CONTRACT_REF","AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]){
   const {deps,env}=depsFixture();delete env[key];expect((await readLiveChevroletDashboard(deps)).status).toBe(404);expect(deps.read).not.toHaveBeenCalled();
  }
 });
 it("rejects absent, non-manager, wrong OEM and nonphysical scopes",async()=>{
  for(const c of [null,{...caller,caps:{...caller.caps,canViewReports:false}},{...caller,oem:"FORD"},{...caller,rooftopId:"synthesized"}]){
   const {deps}=depsFixture();deps.resolve.mockResolvedValue(c);expect((await readLiveChevroletDashboard(deps)).status).toBe(404);expect(deps.read).not.toHaveBeenCalled();
  }
 });
 it("denies revocation or context switching during a read",async()=>{
  const {deps}=depsFixture();deps.resolve.mockResolvedValueOnce(caller).mockResolvedValueOnce(null);expect((await readLiveChevroletDashboard(deps)).status).toBe(404);
  const b=depsFixture();b.deps.resolve.mockResolvedValueOnce(caller).mockResolvedValueOnce({...caller,rooftopId:"10000000-0000-4000-8000-000000000002"});expect((await readLiveChevroletDashboard(b.deps)).status).toBe(404);
  const c=depsFixture();c.deps.reauthorize.mockResolvedValue(null);expect((await readLiveChevroletDashboard(c.deps)).status).toBe(404);
 });
 it("expires at the earliest grant or evidence expiration",async()=>{
  const {deps}=depsFixture();deps.reauthorize.mockResolvedValue({validUntil:"2026-12-13T12:00:04Z"});expect((await readLiveChevroletDashboard(deps)).body).toMatchObject({validUntil:"2026-12-13T12:00:04.000Z"});
  const b=depsFixture(),p=dashboardPacket();p.competitors[0].expiresAt="2026-12-13T12:00:02Z";b.deps.read.mockResolvedValue({data:p,error:null});expect((await readLiveChevroletDashboard(b.deps)).body).toMatchObject({validUntil:"2026-12-13T12:00:02.000Z"});
 });
 it("fails closed without a database result or valid packet",async()=>{
  for(const data of [null,{state:"license_unavailable"},{...dashboardPacket(),scope:{...scope,rooftopId:"other"}},{...dashboardPacket(),licenseExpiresAt:now.toISOString()}]){
   const {deps}=depsFixture();deps.read.mockResolvedValue({data,error:null});expect((await readLiveChevroletDashboard(deps)).status).not.toBe(200);
  }
  const {deps}=depsFixture();deps.read.mockRejectedValue(Error("private database detail"));expect(await readLiveChevroletDashboard(deps)).toMatchObject({status:503,body:{error:"live_evidence_unavailable"}});
 });
 it("refuses a report at the exact observation age deadline",async()=>{
  for(const source of ["own","competitor"]){
   const {deps}=depsFixture(),packet=dashboardPacket();
   if(source==="own")packet.own[0].priceObservedAt="2026-12-12T12:00:00Z";
   else packet.competitors[0].evidence.observedAt="2026-12-12T12:00:00Z";
   deps.read.mockResolvedValue({data:packet,error:null});
   expect((await readLiveChevroletDashboard(deps)).status).toBe(503);
  }
 });
 it("does not transmit evidence if projection consumes the authority lease",async()=>{
  const {deps}=depsFixture();
  deps.now=vi.fn().mockReturnValueOnce(now).mockReturnValueOnce(new Date(now.getTime()+16000));
  expect(await readLiveChevroletDashboard(deps)).toMatchObject({status:503,body:{error:"live_evidence_unavailable"}});
 });
 it("requires the exact watchlist membership fingerprint",async()=>{
  for(const fingerprint of [undefined,"", "not-a-fingerprint"]){
   const {deps}=depsFixture();deps.read.mockResolvedValue({data:{...dashboardPacket(),watchlistFingerprint:fingerprint},error:null});
   expect((await readLiveChevroletDashboard(deps)).status).toBe(503);
   expect(deps.reauthorize).not.toHaveBeenCalled();
  }
 });
});
