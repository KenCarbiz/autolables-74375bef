// Real collector + scratch PostgreSQL RPCs + current evidence + VIN projection.
// No HTTP transport, vendor credentials, production connection or paid calls.
import { certifiedRate, economicsCall, recordOwnerEvidence, FIXTURE_PAGE_MICROUSD } from "./syndicationEconomicsFixture.ts";
import { runScopedCollectionV2, type ScopedConfig } from "../../../src/lib/autospy/scopedCollectionV2.ts";
import { parseInventoryRow } from "../../../src/lib/autospy/provider.ts";
import { buildVehiclePricing } from "../../../src/lib/autospy/vehiclePricingV2.ts";
import type { CompetitorEvidence } from "../../../src/lib/autospy/position.ts";
import type { PersistenceRpc } from "../../../src/lib/autospy/collectionPersistenceV2.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const q = (s: unknown) => "'" + String(s).replaceAll("'", "''") + "'";
const j = (v: unknown) => q(JSON.stringify(v)) + "::jsonb";
const arr = (v: unknown[]) => "ARRAY[" + v.map(q).join(",") + "]::text[]";
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("FAILED: " + message);
  console.log("ok  " + message);
}
async function sql(statement: string, service = false): Promise<string> {
  const cmd = new Deno.Command("psql", { args: ["-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-p", "5432", "-U", "postgres", "-d", "autospy_test",
    "-c", (service ? "SET ROLE service_role; " : "") + statement], stdout: "piped", stderr: "piped" });
  const r = await cmd.output();
  if (!r.success) throw Error(new TextDecoder().decode(r.stderr));
  return new TextDecoder().decode(r.stdout).trim();
}
const rpcCalls: {name:string;args:Record<string,unknown>}[] = [];
const rpc: PersistenceRpc = async (name, a) => {
  rpcCalls.push({name,args:a});
  const prefix = [q(a.p_watchlist)+"::uuid",q(a.p_contract)];
  let params: string[];
  switch(name) {
    case "autospy_v2_claim_collection":
      params = [...prefix,q(a.p_claim)+"::uuid",q(a.p_run_day)+"::date"]; break;
    case "autospy_v2_reserve_inventory_page":
      params = [...prefix,q(a.p_request)+"::uuid",q(a.p_total)+"::bigint",arr(a.p_provider_ids as string[])]; break;
    case "autospy_v2_previous_observations":
      params = [...prefix,q(a.p_dealer)]; break;
    case "autospy_v2_persist_scoped_run":
      params = [prefix[0],q(a.p_dealer),prefix[1],q(a.p_run_key),q(a.p_status),j(a.p_observations),j(a.p_events)]; break;
    default: { const e = economicsCall(name, a, q, arr); if (!e) throw Error("unexpected_rpc"); params = e.params; if (e.raw) { try { return { data: await sql("SELECT public."+name+"("+params.join(",")+");", true), error: null }; } catch (err) { return { data: null, error: String(err) }; } } }
  }
  try {
    const data = await sql("SELECT public."+name+"("+params.join(",")+");",true);
    return {data:data==="t"?true:data==="f"?false:data?JSON.parse(data):null,error:null};
  } catch(e) { return {data:null,error:String(e)}; }
};
const aTenant="a0000000-0000-4000-8000-000000000001";
const bTenant="b0000000-0000-4000-8000-000000000002";
const contract="combined-fixture";
const now = new Date(await sql("SELECT clock_timestamp();"));
const until = new Date(now.getTime()+86400000).toISOString();
const rate = certifiedRate(contract,until,new Date(now.getTime()-60000).toISOString());
const license = {contractRef:contract,sharedStorageAllowed:true,validUntil:until,retentionSeconds:86400};
await sql("INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds) VALUES ('marketcheck',"+q(contract)+",true,"+q(until)+",86400) ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400; UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';");
await recordOwnerEvidence(sql,q,contract,until);
const build = {year:2027,make:"INFINITI",model:"QX60",trim:"LUXE",drivetrain:"AWD",powertrain:"gas",body_type:"SUV"};
type Evidence = {dealerId:string;rows:(CompetitorEvidence & {msrpCents:number})[]};
async function evidence(tenant:string, rooftop:string, watch:string, dealer:string):Promise<Evidence|null> {
  const out=await sql("SELECT public.autospy_v2_current_pricing_evidence("+[q(tenant)+"::uuid",q(rooftop),q("INFINITI"),q(watch)+"::uuid",q(dealer),q(contract)].join(",")+");",true);
  return out?JSON.parse(out):null;
}
async function scenario(count:5|10, tag:string, refused=false) {
  const aWatch=crypto.randomUUID(), bWatch=crypto.randomUUID(), aStore=tag+"-own-a", bStore=tag+"-own-b";
  const dealers=Array.from({length:count},(_,i)=>tag+"-dealer-"+String(i+1).padStart(2,"0"));
  const providerIds=dealers.map(d=>d+"-provider");
  await sql("INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES "+dealers.map((d,i)=>"("+[q(d),q("marketcheck"),q(providerIds[i]),q(d),q("{INFINITI}")].join(",")+")").join(",")+";");
  for(const [tenant,store,watch,limit] of [[aTenant,aStore,aWatch,refused?0:10000000],[bTenant,bStore,bWatch,10000000]] as const){
    await sql("INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES ("+[q(tenant),q(store),q("INFINITI"),q("autospy"),q("active"),q(until),q("operator_pilot")].join(",")+");"+
      "INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES ("+[q(watch),q(tenant),q(store),q("INFINITI"),q("active")].join(",")+");"+
      "INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES ("+[q(tenant),q(store),"date_trunc('month',now() AT TIME ZONE 'UTC')::date",String(limit),"true"].join(",")+");");
  }
  if(count===10) {
    const version=await sql("SELECT public.autospy_set_rooftop_competitor_capacity("+[q(aTenant)+"::uuid",q(aStore),q("expansion"),"NULL","0",q(aTenant)+"::uuid",q("Synthetic ten competitor entitlement")].join(",")+");",true);
    check(version==="1",tag+" explicit expansion entitlement");
  }
  await sql("INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES "+[...dealers.map(d=>"("+[q(aWatch),q(d),q("active")].join(",")+")"),"("+[q(bWatch),q(dealers[0]),q("active")].join(",")+")"].join(",")+";");
  const listings=dealers.map((d,i)=>({mc_dealership:{mc_rooftop_id:providerIds[i],mc_dealership_group_id:tag+"-shared-group"},...(i%2?{mc_rooftop_id:providerIds[i]}:{}),
    vin:"5N1AL0MM0FC"+String(i+1).padStart(6,"0"),id:d+"-listing",inventory_type:"new",price:50000+i*100,msrp:55000,
    last_seen_at:new Date(now.getTime()-300000).toISOString(),build}));
  for(let i=0;i<count;i++){
    const prior=parseInventoryRow({...listings[i],last_seen_at:new Date(now.getTime()-3600000).toISOString()},dealers[i],now.toISOString());
    if(!prior) throw Error("invalid_fixture");
    const o=prior.observation;
    const result=await rpc("autospy_v2_persist_scoped_run",{p_watchlist:aWatch,p_contract:contract,p_dealer:dealers[i],p_run_key:tag+"-prior-"+i,p_status:"baseline_pending",
      p_observations:[{id:o.id,dealer_id:dealers[i],provider:o.provider,listing_instance_id:o.listingInstanceId,vin:o.vin,observed_at:o.observedAt,fetched_at:o.fetchedAt,price:o.price,build:prior.build,expires_at:new Date(Date.parse(o.observedAt!)+86400000).toISOString(),msrp_cents:prior.msrpCents}],p_events:[]});
    check(!result.error,tag+" historical fixture seeded "+i);
  }
  check(await evidence(aTenant,aStore,aWatch,dealers[0])===null,tag+" no fallback to historical evidence");
  const config:ScopedConfig={watchlistId:aWatch,watchlistIds:[aWatch],contractRef:contract,inventoryPageMicrousd:FIXTURE_PAGE_MICROUSD,providerMaxAgeMs:172800000,maxIds:5,pageSize:20,maxPagesPerBatch:2,rate};
  let fetches=0;
  const deps={rpc,license,now,clock:()=>now,newId:()=>crypto.randomUUID(),transport:{get:async(path:string,params:Record<string,string>)=>{
    fetches++;
    check(path===rate.path && params.owned==="true" && params.car_type==="new",tag+" fixture-only inventory endpoint");
    const ids=params.mc_rooftop_id.split(",");
    check(ids.length<=5 && ids.every(id=>providerIds.includes(id)),tag+" independent batch-size fence");
    const rows=listings.filter(l=>ids.includes(l.mc_dealership.mc_rooftop_id));
    return {status:200,body:{listings:rows,num_found:rows.length}};
  }}};
  const before=rpcCalls.length;
  for(const microusd of [1000001,5000000]){
    let rejected=false;try{await runScopedCollectionV2({...config,inventoryPageMicrousd:microusd,rate:{...rate,microusd}},deps)}catch(e){rejected=String(e).includes("invalid_certified_rate")}
    check(rejected,tag+" rate rejected "+microusd);
  }
  for(const evidenceRate of [undefined,{...rate,validUntil:now.toISOString()}]){
    let rejected=false;try{await runScopedCollectionV2({...config,rate:evidenceRate} as ScopedConfig,deps)}catch(e){rejected=String(e).includes("invalid_certified_rate")}
    check(rejected,tag+" missing or expired rate refused");
  }
  check(fetches===0 && rpcCalls.length===before,tag+" invalid rates do not claim reserve or fetch");
  const result=await runScopedCollectionV2(config,deps);
  const budget=async()=>Number(await sql("SELECT coalesce(sum(reserved_microusd),0) FROM public.autospy_v2_budget WHERE rooftop_id IN ("+q(aStore)+","+q(bStore)+");"));
  if(refused){
    check(fetches===0 && await budget()===0,tag+" zero budget blocks transport and debit");
    check(Object.values(result.summaries).every(s=>!s.persisted),tag+" refused collection cannot publish evidence");
    check(await evidence(aTenant,aStore,aWatch,dealers[0])===null,tag+" refused collection cannot read historical data");
    return;
  }
  const expectedPages=Math.ceil(count/5);
  check(result.selected===count && result.claimed===count && fetches===expectedPages,tag+" complete scoped collection");
  check(Object.keys(result.summaries).length===count && Object.values(result.summaries).every(s=>s.persisted && s.status==="fresh" && s.rows===1),tag+" exact persisted current coverage");
  check(await budget()===expectedPages*1000000,tag+" exactly the certified contract rate per page reserved");
  const allocation=JSON.parse(await sql("SELECT jsonb_object_agg(rooftop_id,reserved_microusd) FROM public.autospy_v2_budget WHERE rooftop_id IN ("+q(aStore)+","+q(bStore)+");"));
  check(allocation[aStore]===expectedPages*1000000-500000 && allocation[bStore]===500000,tag+" shared sponsor allocation preserves rooftop attribution");
  const current:(CompetitorEvidence & {msrpCents:number})[]=[];
  for(let i=0;i<count;i++){
    const e=await evidence(aTenant,aStore,aWatch,dealers[i]);
    check(e?.dealerId===dealers[i] && e.rows.length===1 && e.rows[0].rooftopId===dealers[i] && e.rows[0].vin===listings[i].vin && e.rows[0].msrpCents===5500000,tag+" current reader exact rooftop "+i);
    current.push(e.rows[0]);
  }
  check(await evidence(bTenant,aStore,aWatch,dealers[0])===null,tag+" foreign tenant denied");
  check(await evidence(aTenant,bStore,aWatch,dealers[0])===null,tag+" foreign rooftop denied");
  check(await evidence(bTenant,bStore,bWatch,dealers[1])===null,tag+" unselected competitor denied");
  check((await evidence(bTenant,bStore,bWatch,dealers[0]))?.rows.length===1,tag+" independently entitled shared competitor readable");
  const subject=parseInventoryRow({...listings[0],id:tag+"-subject",vin:"5N1AL0MM0FC999999",price:56000},aStore,now.toISOString())!;
  const pricing=buildVehiclePricing({position:{subject:{tenantId:aTenant,rooftopId:aStore,oem:"INFINITI",listingInstanceId:subject.observation.listingInstanceId,vin:subject.observation.vin,build:subject.build,price:subject.observation.price},competitors:current,selectedDealerIds:dealers,freshDealerIds:dealers,calculatedAt:now.toISOString()},subjectFactory:null,subjectMsrpCents:5500000,competitorFactory:new Map(),competitorMsrpCents:new Map(current.map(e=>[e.vin,e.msrpCents])),maxObservationAgeMs:86400000});
  check(pricing.coverage.selectedDealers===count && pricing.coverage.freshDealers===count && pricing.advertised.rows.length===count && pricing.advertised.lowestCompetitor?.gapCents===600000 && pricing.verifiedFactory.rank===null,tag+" one subject VIN priced against current evidence without invented verified rank");
  const same=await runScopedCollectionV2(config,deps);
  const shared=await runScopedCollectionV2({...config,watchlistId:bWatch,watchlistIds:[bWatch]},deps);
  check(same.claimed===0 && shared.claimed===0 && fetches===expectedPages && await budget()===expectedPages*1000000,tag+" same-day and shared-watchlist retries do not spend");
  const reservation=rpcCalls.slice(before).find(c=>c.name==="autospy_v2_reserve_syndication_page");
  check(reservation,tag+" actual reservation captured");
  check((await rpc(reservation.name,reservation.args)).data===false && await budget()===expectedPages*1000000,tag+" reservation replay cannot debit twice");
  await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  check(await evidence(aTenant,aStore,aWatch,dealers[0])===null,tag+" paused selection revokes current evidence");
}
try{
  await scenario(5,"combined-five");
  await scenario(10,"combined-ten");
  await scenario(5,"combined-budget-denied",true);
}finally{
  await sql("UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';");
}
console.log("Combined offline collector and current evidence certification completed. No external provider calls.");
