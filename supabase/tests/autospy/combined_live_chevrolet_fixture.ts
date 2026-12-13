// Real collector + scratch PostgreSQL RPCs + live Chevrolet full-inventory bridge.
// No HTTP transport, vendor credentials, production connection or paid calls.
import { runScopedCollectionV2, type ScopedConfig } from "../../../src/lib/autospy/scopedCollectionV2.ts";
import { parseInventoryRow } from "../../../src/lib/autospy/provider.ts";
import { buildVehiclePricing } from "../../../src/lib/autospy/vehiclePricingV2.ts";
import { projectLiveChevroletEvidence } from "../../../src/lib/autospy/liveInventoryEvidenceBridge.ts";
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
    default: throw Error("unexpected_rpc");
  }
  try {
    const data = await sql("SELECT public."+name+"("+params.join(",")+");",true);
    return {data:data==="t"?true:data==="f"?false:data?JSON.parse(data):null,error:null};
  } catch(e) { return {data:null,error:String(e)}; }
};
const aTenant="a0000000-0000-4000-8000-000000000001";
const bTenant="b0000000-0000-4000-8000-000000000002";
const contract="chevrolet-live-fixture";
const now = new Date(await sql("SELECT clock_timestamp();"));
const until = new Date(now.getTime()+86400000).toISOString();
const rate = {contractRef:contract,path:"/v2/dealerships/inventory",microusd:100000,validUntil:until,evidenceRef:"synthetic-rate-only"};
const license = {contractRef:contract,sharedStorageAllowed:true,validUntil:until,retentionSeconds:86400};
await sql("INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds) VALUES ('marketcheck',"+q(contract)+",true,"+q(until)+",86400) ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400; UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';");
const build = {year:2026,make:"CHEVROLET",model:"Silverado 1500",trim:"LT",drivetrain:"4WD",powertrain:"gas V8",body_type:"crew cab short bed"};
type Evidence = {dealerId:string;rows:(CompetitorEvidence & {msrpCents:number})[]};
async function evidence(tenant:string, rooftop:string, watch:string, dealer:string):Promise<Evidence|null> {
  const out=await sql("SELECT public.autospy_v2_current_pricing_evidence("+[q(tenant)+"::uuid",q(rooftop),q("CHEVROLET"),q(watch)+"::uuid",q(dealer),q(contract)].join(",")+");",true);
  return out?JSON.parse(out):null;
}
async function scenario(count:5|10, tag:string, refused=false) {
  const aWatch=crypto.randomUUID(), bWatch=crypto.randomUUID(), aStore=crypto.randomUUID(), bStore=crypto.randomUUID();
  const dealers=Array.from({length:count},(_,i)=>tag+"-dealer-"+String(i+1).padStart(2,"0"));
  const providerIds=dealers.map(d=>d+"-provider");
  await sql("INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES "+dealers.map((d,i)=>"("+[q(d),q("marketcheck"),q(providerIds[i]),q(d),q("{CHEVROLET}")].join(",")+")").join(",")+";");
  for(const [tenant,store,watch,limit] of [[aTenant,aStore,aWatch,refused?0:1000000],[bTenant,bStore,bWatch,1000000]] as const){
    await sql("INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES ("+[q(tenant),q(store),q("CHEVROLET"),q("autospy"),q("active"),q(until),q("operator_pilot")].join(",")+");"+
      "INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES ("+[q(watch),q(tenant),q(store),q("CHEVROLET"),q("active")].join(",")+");"+
      "INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES ("+[q(tenant),q(store),"date_trunc('month',now() AT TIME ZONE 'UTC')::date",String(limit),"true"].join(",")+");");
  }
  await sql("INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES "+[...dealers.map(d=>"("+[q(aWatch),q(d),q("active")].join(",")+")"),"("+[q(bWatch),q(dealers[0]),q("active")].join(",")+")"].join(",")+";");
  const listings=dealers.map((d,i)=>({mc_dealership:{mc_rooftop_id:providerIds[i],mc_dealership_group_id:tag+"-shared-group"},...(i%2?{mc_rooftop_id:providerIds[i]}:{}),
    vin:"1GCZZZZ00TF"+String(i+1).padStart(6,"0"),id:d+"-listing",inventory_type:"new",price:50000+i*100,msrp:55000,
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
  const config:ScopedConfig={watchlistId:aWatch,contractRef:contract,inventoryPageMicrousd:100000,maxIds:5,pageSize:20,maxPagesPerBatch:2,rate};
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
  for(const microusd of [100001,1000000]){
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
  check(await budget()===expectedPages*100000,tag+" exactly ten cents per page reserved");
  const allocation=JSON.parse(await sql("SELECT jsonb_object_agg(rooftop_id,reserved_microusd) FROM public.autospy_v2_budget WHERE rooftop_id IN ("+q(aStore)+","+q(bStore)+");"));
  check(allocation[aStore]===expectedPages*100000-50000 && allocation[bStore]===50000,tag+" shared sponsor allocation preserves rooftop attribution");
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
  const subject=parseInventoryRow({...listings[0],id:tag+"-subject",vin:"1GCZZZZ00TF999999",price:56000},aStore,now.toISOString())!;
  const pricing=buildVehiclePricing({position:{subject:{tenantId:aTenant,rooftopId:aStore,oem:"CHEVROLET",listingInstanceId:subject.observation.listingInstanceId,vin:subject.observation.vin,build:subject.build,price:subject.observation.price},competitors:current,selectedDealerIds:dealers,freshDealerIds:dealers,calculatedAt:now.toISOString()},subjectFactory:null,subjectMsrpCents:5500000,competitorFactory:new Map(),competitorMsrpCents:new Map(current.map(e=>[e.vin,e.msrpCents])),maxObservationAgeMs:86400000});
  check(pricing.coverage.selectedDealers===count && pricing.coverage.freshDealers===count && pricing.advertised.rows.length===count && pricing.advertised.lowestCompetitor?.gapCents===600000 && pricing.verifiedFactory.rank===null,tag+" one subject VIN priced against current evidence without invented verified rank");
  // The collector has persisted exact current run membership through the real
  // SQL functions. Now exercise the proposed owner-only full-inventory bridge.
  const gm=crypto.randomUUID(), member=crypto.randomUUID();
  const ownVins=["1GCZZZZ00TF900001","1GCZZZZ00TF900002","1GCZZZZ00TF900003","1GCZZZZ00TF900004"];
  const ownPrices=[50200,50000,49000,48000];
  const ownIds=ownVins.map(()=>crypto.randomUUID());
  const observed=new Date(now.getTime()-120000).toISOString();
  await sql("INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES ("+[q(aStore),q(aTenant),q("active")].join(",")+"),("+[q(bStore),q(bTenant),q("active")].join(",")+");"+
    "INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES ("+[q(member),q(aTenant),q(gm),q("general_manager"),"now()-interval '1 day'"].join(",")+");"+
    "INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at) SELECT "+[q(aTenant),q(aStore),q(member),q(gm),"accepted_at",q("general_manager"),q("read_management"),"true",q(gm),"now()+interval '1 day'"].join(",")+" FROM public.tenant_members WHERE id="+q(member)+";");
  for(let i=0;i<ownVins.length;i++){
    await sql("INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw) VALUES ("+[q(ownIds[i]),q(aTenant),q(aStore),q(ownVins[i]),String(ownPrices[i]),q("new"),q("active"),q("2026 Chevrolet Silverado 1500"),j({build})].join(",")+");");
    // Fourth VIN deliberately lacks an independently admitted current price.
    if(i<3) await sql("INSERT INTO public.autospy_own_price_admission_candidate(tenant_id,store_id,listing_id,vin,advertised_cents,observed_at,expires_at,source_receipt,price_basis) VALUES ("+[q(aTenant),q(aStore),q(ownIds[i]),q(ownVins[i]),String(ownPrices[i]*100),q(observed),q(until),q("synthetic-own-receipt-"+i),q("advertised_cash")].join(",")+");");
  }
  // Foreign/sold/used and unclassified inventory must not be ranked as Chevrolet.
  await sql("INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw) VALUES "+
    [[aTenant,aStore,"1GCZZZZ00TF900005","new","sold","2026 Chevrolet Silverado 1500",{build}],
     [aTenant,aStore,"1GCZZZZ00TF900006","used","active","2026 Chevrolet Silverado 1500",{build}],
     [bTenant,bStore,"1GCZZZZ00TF900007","new","active","2026 Chevrolet Silverado 1500",{build}],
     [aTenant,aStore,"1GCZZZZ00TF900008","new","active","",{}]].map(([t,s,v,condition,status,ymm,raw])=>"("+["gen_random_uuid()",q(t),q(s),q(v),"48000",q(condition),q(status),q(ymm),j(raw)].join(",")+")").join(",")+";");
  for(const v of [...ownVins,...listings.map(l=>l.vin)]){
    check(await sql("SELECT public.autospy_v2_cache_put("+[q(v),q("chevrolet-fixture-decoder"),q("fixture-build-v1"),q("silverado-lt-4wd"),arr(["PKG1"])].join(",")+");")==="t",tag+" synthetic factory evidence admitted");
  }
  const bridge=(user=gm,tenant=aTenant,store=aStore,oem="CHEVROLET",ref=contract)=>sql("SELECT public.autospy_live_inventory_bridge_candidate("+[q(user)+"::uuid",q(tenant)+"::uuid",q(store)+"::uuid",q(oem),q(ref),q("chevrolet-fixture-decoder")].join(",")+");");
  const read=async()=>projectLiveChevroletEvidence(JSON.parse(await bridge()),{tenantId:aTenant,rooftopId:aStore,oem:"CHEVROLET"},new Date());
  const projected=await read();
  check(projected.report.totals.inventory===4&&projected.report.totals.ranked===3&&projected.report.totals.aboveLowest===1&&projected.report.totals.atLowest===1&&projected.report.totals.belowLowest===1,tag+" full inventory report uses collector evidence; missing own price stays unranked");
  check(projected.unclassifiedOwnInventory===1&&!projected.inventoryClassificationComplete,tag+" unknown OEM count remains visible");
  const first=projected.report.rows.find(r=>r.vin===ownVins[0]);
  check(first?.headline.dealerRank?.position===3&&first.headline.dealerRank.denominatorIncludesSubjectDealer===count+1&&first.headline.gapToLowestCents===20000,tag+" exact advertised price position against selected Chevy dealers");
  check(first.reasons.includes("headline_offer_terms_unverified")&&projected.strategicRecommendations==="not_authorized",tag+" no invented verified cash or repricing authorization");
  check(await bridge(crypto.randomUUID())===""&&await bridge(gm,bTenant,bStore)===""&&await bridge(gm,aTenant,aStore,"INFINITI")==="",tag+" explicit authority and scope required");
  check(JSON.parse(await bridge(gm,aTenant,aStore,"CHEVROLET","wrong-license")).state==="license_unavailable",tag+" license fence");
  check(await sql("SELECT NOT has_function_privilege('service_role','public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)','EXECUTE');")==="t",tag+" no deployed application grants");
  await sql("UPDATE public.vehicle_listings SET price=price+100 WHERE id="+q(ownIds[0])+";");
  check((await read()).report.rows.find(r=>r.vin===ownVins[0])?.headline.dealerRank===null,tag+" changed own listing price cannot inherit old observation timestamp");
  await sql("UPDATE public.vehicle_listings SET price=price-100 WHERE id="+q(ownIds[0])+";");
  await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  const partial=await read();
  check(partial.report.coverage.state==="partial"&&partial.report.rows.every(r=>r.headline.rankScope==="observed_subset"),tag+" paused dealer prevents complete market rank");
  await sql("UPDATE public.autospy_watchlist_members SET state='active' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  const same=await runScopedCollectionV2(config,deps);
  const shared=await runScopedCollectionV2({...config,watchlistId:bWatch},deps);
  check(same.claimed===0 && shared.claimed===0 && fetches===expectedPages && await budget()===expectedPages*100000,tag+" same-day and shared-watchlist retries do not spend");
  const reservation=rpcCalls.slice(before).find(c=>c.name==="autospy_v2_reserve_inventory_page");
  check(reservation,tag+" actual reservation captured");
  check((await rpc(reservation.name,reservation.args)).data===false && await budget()===expectedPages*100000,tag+" reservation replay cannot debit twice");
  await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  check(await evidence(aTenant,aStore,aWatch,dealers[0])===null,tag+" paused selection revokes current evidence");
}
try{
  await scenario(5,"chevrolet-live-five");
  await scenario(10,"chevrolet-live-ten");
  await scenario(5,"chevrolet-live-budget-denied",true);
}finally{
  await sql("UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';");
}
console.log("Combined offline collector and current evidence certification completed. No external provider calls.");
