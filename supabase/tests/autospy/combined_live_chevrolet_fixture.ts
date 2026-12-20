// Real collector + scratch PostgreSQL RPCs + live Chevrolet full-inventory bridge.
// No HTTP transport, vendor credentials, production connection or paid calls.
import { certifiedRate, economicsCall, recordOwnerEvidence, FIXTURE_PAGE_MICROUSD } from "./syndicationEconomicsFixture.ts";
import { runScopedCollectionV2, type ScopedConfig } from "../../../src/lib/autospy/scopedCollectionV2.ts";
import { parseInventoryRow } from "../../../src/lib/autospy/provider.ts";
import { buildVehiclePricing } from "../../../src/lib/autospy/vehiclePricingV2.ts";
import { projectLiveChevroletEvidence } from "../../../src/lib/autospy/liveInventoryEvidenceBridge.ts";
import { liveChevroletDashboardRequest } from "../../../src/lib/autospy/liveChevroletDashboardRequest.ts";
import { NO_CAPABILITIES } from "../../../src/lib/autospy/contracts.ts";
import type { CompetitorEvidence } from "../../../src/lib/autospy/position.ts";
import type { PersistenceRpc } from "../../../src/lib/autospy/collectionPersistenceV2.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const q = (s: unknown) => "'" + String(s).replaceAll("'", "''") + "'";
const j = (v: unknown) => q(JSON.stringify(v)) + "::jsonb";
const arr = (v: unknown[]) => "ARRAY[" + v.map(q).join(",") + "]::text[]";
// Rerun after autospy_runtime_permission_boundary.sql: entry points are then
// executable by service_role only, and everything else stays withheld.
const boundary = (() => { try { return Deno.env.get("AUTOSPY_RUNTIME_BOUNDARY") === "installed"; } catch { return false; } })();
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
const contract="chevrolet-live-fixture";
const now = new Date(await sql("SELECT clock_timestamp();"));
const until = new Date(now.getTime()+86400000).toISOString();
const rate = certifiedRate(contract,until,new Date(now.getTime()-60000).toISOString());
const license = {contractRef:contract,sharedStorageAllowed:true,validUntil:until,retentionSeconds:86400};
await sql("INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds) VALUES ('marketcheck',"+q(contract)+",true,"+q(until)+",86400) ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400; UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';");
await recordOwnerEvidence(sql,q,contract,until);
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
  for(const [tenant,store,watch,limit] of [[aTenant,aStore,aWatch,refused?0:10000000],[bTenant,bStore,bWatch,10000000]] as const){
    await sql("INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES ("+[q(tenant),q(store),q("CHEVROLET"),q("autospy"),q("active"),q(until),q("operator_pilot")].join(",")+");"+
      "INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES ("+[q(watch),q(tenant),q(store),q("CHEVROLET"),q("active")].join(",")+");"+
      "INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES ("+[q(tenant),q(store),"date_trunc('month',now() AT TIME ZONE 'UTC')::date",String(limit),"true"].join(",")+");");
  }
  if(count===10) {
    const version=await sql("SELECT public.autospy_set_rooftop_competitor_capacity("+[q(aTenant)+"::uuid",q(aStore),q("expansion"),"NULL","0",q(aTenant)+"::uuid",q("Synthetic ten competitor entitlement")].join(",")+");",true);
    check(version==="1",tag+" explicit expansion entitlement");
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
  const subject=parseInventoryRow({...listings[0],id:tag+"-subject",vin:"1GCZZZZ00TF999999",price:56000},aStore,now.toISOString())!;
  const pricing=buildVehiclePricing({position:{subject:{tenantId:aTenant,rooftopId:aStore,oem:"CHEVROLET",listingInstanceId:subject.observation.listingInstanceId,vin:subject.observation.vin,build:subject.build,price:subject.observation.price},competitors:current,selectedDealerIds:dealers,freshDealerIds:dealers,calculatedAt:now.toISOString()},subjectFactory:null,subjectMsrpCents:5500000,competitorFactory:new Map(),competitorMsrpCents:new Map(current.map(e=>[e.vin,e.msrpCents])),maxObservationAgeMs:86400000});
  check(pricing.coverage.selectedDealers===count && pricing.coverage.freshDealers===count && pricing.advertised.rows.length===count && pricing.advertised.lowestCompetitor?.gapCents===600000 && pricing.verifiedFactory.rank===null,tag+" one subject VIN priced against current evidence without invented verified rank");
  // The collector has persisted exact current run membership through the real
  // SQL functions. Now exercise the proposed owner-only full-inventory bridge.
  const gm=crypto.randomUUID(), member=crypto.randomUUID(), owner=crypto.randomUUID(), ownerMember=crypto.randomUUID();
  // With the employee-grant lifecycle installed (the runtime boundary chain),
  // grants exist only through the owner's authenticated provision and revoke
  // commands; a direct row write is refused by the projection trigger. Without
  // it (the base chain) the fixture writes the grant row as before.
  const lifecycle=await sql("SELECT to_regproc('public.autospy_management_grant_provision_candidate') IS NOT NULL;")==="t";
  const grantWhere="tenant_id="+q(aTenant)+" AND store_id="+q(aStore)+" AND user_id="+q(gm)+" AND action='read_management'";
  const asOwner="SELECT set_config('request.jwt.claims',"+q(JSON.stringify({sub:owner}))+",true);";
  const revision=async()=>!lifecycle?0:Number(await sql("SELECT COALESCE((SELECT lifecycle_revision FROM public.autospy_accountability_grants WHERE "+grantWhere+"),0);"));
  const provision=async(expires:string,store=aStore)=>sql(asOwner+"SELECT public.autospy_management_grant_provision_candidate("+[q(aTenant),q(store),q("CHEVROLET"),q(member)+"::uuid",q("read_management"),
    expires,String(store===aStore?await revision():0),q(crypto.randomUUID())+"::uuid",q("Synthetic Chevrolet fixture explicit employee grant")].join(",")+");");
  const grantRead=async(expires:string)=>{
    if(lifecycle){ await provision(expires); return; }
    if(await sql("SELECT count(*) FROM public.autospy_accountability_grants WHERE "+grantWhere+";")==="0"){
      await sql("INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at) SELECT "+[q(aTenant),q(aStore),q(member),q(gm),"accepted_at",q("general_manager"),q("read_management"),"true",q(gm),expires].join(",")+" FROM public.tenant_members WHERE id="+q(member)+";");
    } else await sql("UPDATE public.autospy_accountability_grants SET enabled=true,expires_at="+expires+" WHERE "+grantWhere+";");
  };
  const revokeRead=async()=>{
    if(!lifecycle){ await sql("UPDATE public.autospy_accountability_grants SET enabled=false WHERE "+grantWhere+";"); return; }
    await sql(asOwner+"SELECT public.autospy_management_grant_revoke_candidate("+[q(aTenant),q(aStore),q(gm)+"::uuid",q("read_management"),String(await revision()),q(crypto.randomUUID())+"::uuid",q("Synthetic Chevrolet fixture revocation")].join(",")+");");
  };
  const ownVins=["1GCZZZZ00TF900001","1GCZZZZ00TF900002","1GCZZZZ00TF900003","1GCZZZZ00TF900004"];
  const ownPrices=[50200,50000,49000,48000];
  const ownIds=ownVins.map(()=>crypto.randomUUID());
  const observed=new Date(now.getTime()-120000).toISOString();
  await sql("INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES ("+[q(aStore),q(aTenant),q("active")].join(",")+"),("+[q(bStore),q(bTenant),q("active")].join(",")+");"+
    "INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES ("+[q(member),q(aTenant),q(gm),q("general_manager"),"now()-interval '1 day'"].join(",")+"),("+
    [q(ownerMember),q(aTenant),q(owner),q("owner"),"now()-interval '1 day'"].join(",")+");");
  await grantRead("now()+interval '1 day'");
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
  check(await sql("SELECT "+(boundary?"":"NOT ")+"has_function_privilege('service_role','public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)','EXECUTE');")==="t",tag+" no deployed application grants");
  // Revalidate the actual selected membership after the inventory read. The
  // staff member-pause path does not advance watchlist.version, so comparing
  // that version alone would authorize a response containing a paused dealer.
  const originalPacket=JSON.parse(await bridge());
  check(/^[0-9a-f]{32}$/.test(originalPacket.watchlistFingerprint),tag+" bridge binds canonical watchlist and licensed terms");
  const leaseExpression=(packet=originalPacket,user=gm,tenant=aTenant,store=aStore,ref=contract)=>
    "public.autospy_live_dashboard_lease_candidate("+[q(user)+"::uuid",q(tenant)+"::uuid",q(store)+"::uuid",q("CHEVROLET"),q(ref),String(packet.watchlistVersion)+"::bigint",q(packet.watchlistFingerprint)].join(",")+")";
  const lease=(packet=originalPacket)=>sql("SELECT "+leaseExpression(packet)+";");
  // Exercise the same request binding used by the edge entry point against
  // actual scratch SQL. Authentication here is an explicit fixture identity;
  // no production bearer token or hosted auth service is involved.
  const dashboardEnv:Record<string,string>={AUTOSPY_RELEASE_ENABLED:"true",AUTOSPY_LIVE_CHEVROLET_READ_ENABLED:"true",
    AUTOSPY_V2_CERTIFIED_CONTRACT_REF:contract,AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION:"chevrolet-fixture-decoder"};
  const response=await liveChevroletDashboardRequest({op:"live_chevrolet_dashboard",tenantId:aTenant,rooftopId:aStore},"scratch-gm",{
    now:()=>new Date(),getEnv:key=>dashboardEnv[key],
    authenticate:async(token,requested)=>token==="scratch-gm"&&requested.tenantId===aTenant&&requested.rooftopId===aStore?
      {userId:gm,tenantId:aTenant,rooftopId:aStore,caps:{...NO_CAPABILITIES,available:true,canViewReports:true,canViewComparisons:true,oems:["CHEVROLET"]}}:null,
    rpc:async(name,args)=>{
      check(args.p_user===gm&&args.p_tenant===aTenant&&args.p_store===aStore&&args.p_oem==="CHEVROLET"&&args.p_contract===contract,tag+" request binds authenticated physical scope");
      const value=name==="autospy_live_inventory_bridge_candidate"?await bridge():name==="autospy_live_dashboard_lease_candidate"?
        await lease({watchlistVersion:args.p_watchlist_version,watchlistFingerprint:args.p_watchlist_fingerprint}):null;
      return {data:value?JSON.parse(value):null,error:null};
    },
  });
  check(response.status===200&&"schema" in response.body&&response.body.totals.inventory===4&&response.body.totals.ranked===3,tag+" collector feeds the authenticated dashboard response through actual SQL and lease");
  check(response.headers["Cache-Control"].includes("no-store")&&!("licenseExpiresAt" in response.body)&&!("watchlistFingerprint" in response.body),tag+" browser response omits private admission metadata and forbids caching");
  check(await sql("SELECT ("+leaseExpression()+"->>'validUntil')::timestamptz=statement_timestamp()+interval '15 seconds';")==="t",tag+" authorized lease is bounded to fifteen seconds");
  check(await sql("SELECT "+leaseExpression(originalPacket,crypto.randomUUID())+";")===""&&
    await sql("SELECT "+leaseExpression(originalPacket,gm,bTenant,bStore)+";")==="",tag+" lease rejects unauthenticated actor and foreign physical scope");
  check(await sql("SELECT "+leaseExpression(originalPacket,gm,aTenant,aStore,"wrong-license")+";")==="",tag+" lease binds the current licensed contract");
  check(await sql("SELECT "+(boundary?"":"NOT ")+"has_function_privilege('service_role','public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)','EXECUTE') AND NOT has_function_privilege('anon','public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)','EXECUTE');")==="t",tag+" lease remains owner-only before reviewed production integration");
  check(await sql("SET TIME ZONE 'Pacific/Honolulu'; SELECT "+leaseExpression()+" IS NOT NULL;")==="t",tag+" canonical lease fingerprint is stable across database connection timezones");
  // Directory scope can change without a watchlist version, member state or
  // dealer-name change. Each changed field must independently reject the old
  // packet; rolling the transaction back must restore the valid original.
  const unchangedSelection="(SELECT jsonb_build_object('version',w.version,'state',m.state,'name',d.name) "+
    "FROM public.autospy_watchlists w JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id "+
    "JOIN public.autospy_directory d ON d.id=m.dealer_id WHERE w.id="+q(aWatch)+" AND m.dealer_id="+q(dealers[0])+")";
  const selectionBefore=JSON.parse(await sql("SELECT "+unchangedSelection+";"));
  for(const [field,assignment] of [
    ["provider","provider='fixture-other-provider'"],
    ["provider rooftop","provider_dealer_id="+q(tag+"-replaced-provider-rooftop")],
    ["franchises","franchises=ARRAY['FORD']::text[]"],
  ]){
    check(await sql("BEGIN; UPDATE public.autospy_directory SET "+assignment+" WHERE id="+q(dealers[0])+"; "+
      "SELECT "+leaseExpression()+" IS NULL AND "+unchangedSelection+"="+j(selectionBefore)+"; "+
      "ROLLBACK; SELECT "+leaseExpression()+" IS NOT NULL;")==="t\nt",
      tag+" changed "+field+" invalidates the prior packet with unchanged membership/version/name; rollback restores its lease");
  }
  // An operator can replace a watchlist with the same revision and members.
  // The old packet must not gain a lease from that new watchlist incarnation.
  const replacementWatch=crypto.randomUUID();
  check(await sql("BEGIN; UPDATE public.autospy_watchlists SET rooftop_id=rooftop_id||'-replaced',status='paused' WHERE id="+q(aWatch)+";"+
    "INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status,version) VALUES ("+
    [q(replacementWatch),q(aTenant),q(aStore),q("CHEVROLET"),q("active"),String(originalPacket.watchlistVersion)].join(",")+");"+
    "INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) SELECT "+q(replacementWatch)+"::uuid,dealer_id,state FROM public.autospy_watchlist_members WHERE watchlist_id="+q(aWatch)+";"+
    "SELECT "+leaseExpression()+" IS NULL; ROLLBACK;")==="t",tag+" replacement watchlist cannot reuse the prior ID's packet with identical version and members");
  // Retention changes are authoritative even when contract_ref is unchanged.
  // The five-minute-old observed inventory is no longer admitted at 60 seconds.
  await sql("UPDATE public.autospy_v2_license SET retention_seconds=60 WHERE provider='marketcheck';");
  const restrictedPacket=JSON.parse(await bridge());
  check(restrictedPacket.watchlistVersion===originalPacket.watchlistVersion&&restrictedPacket.watchlistFingerprint!==originalPacket.watchlistFingerprint&&await lease()==="",tag+" changed retention under the same contract invalidates the prior evidence packet");
  check(await lease(restrictedPacket)!==""&&projectLiveChevroletEvidence(restrictedPacket,{tenantId:aTenant,rooftopId:aStore,oem:"CHEVROLET"},new Date()).report.totals.ranked===0,tag+" refreshed packet excludes inventory outside the current licensed retention");
  await sql("UPDATE public.autospy_v2_license SET retention_seconds=86400 WHERE provider='marketcheck';");
  await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  const pausedPacket=JSON.parse(await bridge());
  check(pausedPacket.watchlistVersion===originalPacket.watchlistVersion&&pausedPacket.watchlistFingerprint!==originalPacket.watchlistFingerprint&&await lease()==="",tag+" member pause revokes the old response without a version increment");
  check(await lease(pausedPacket)!=="",tag+" newly read partial report retains valid scoped access");
  await sql("UPDATE public.autospy_watchlist_members SET state='active' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  await sql("UPDATE public.autospy_watchlists SET version=version+1 WHERE id="+q(aWatch)+";");
  check(await lease()==="",tag+" watchlist revision invalidates the old response");
  await sql("UPDATE public.autospy_watchlists SET version=version-1 WHERE id="+q(aWatch)+";");
  await revokeRead();
  check(await lease()===""&&await bridge()==="",tag+" explicit grant revocation stops the response");
  await grantRead("clock_timestamp()+interval '5 seconds'");
  check(await sql("SELECT ("+leaseExpression()+"->>'validUntil')::timestamptz=expires_at FROM public.autospy_accountability_grants WHERE "+grantWhere+";")==="t",tag+" regranted response cannot outlive the explicit grant");
  if(lifecycle){
    check(await sql("SELECT count(*) FROM public.autospy_management_grant_history WHERE "+grantWhere+";")==="3"&&await revision()===3,tag+" provision, revoke and regrant are each recorded once in grant history");
    await new Promise(r=>setTimeout(r,5500));
    check(await lease()===""&&await bridge()==="",tag+" expired grant stops the response");
    let foreign="";
    try{ await provision("now()+interval '1 day'",bStore); }catch(e){ foreign=String(e); }
    check(foreign.includes("active physical store"),tag+" owner cannot grant access to another tenant's store");
    check(await sql("SELECT count(*) FROM public.autospy_accountability_grants WHERE store_id="+q(bStore)+";")==="0",tag+" refused foreign grant leaves no row");
    let direct="";
    try{ await sql("UPDATE public.autospy_accountability_grants SET expires_at=now()+interval '1 day' WHERE "+grantWhere+";"); }catch(e){ direct=String(e); }
    check(direct.includes("matching immutable history"),tag+" a direct grant write is refused under the installed lifecycle");
  }
  await grantRead(q(until));
  const entitlementWhere="tenant_id="+q(aTenant)+" AND rooftop_id="+q(aStore)+" AND oem='CHEVROLET'";
  await sql("UPDATE public.autospy_entitlements SET paid_through=now()+interval '5 seconds' WHERE "+entitlementWhere+";");
  check(await sql("SELECT ("+leaseExpression()+"->>'validUntil')::timestamptz=paid_through FROM public.autospy_entitlements WHERE "+entitlementWhere+";")==="t",tag+" response cannot outlive the paid Chevrolet period");
  await sql("UPDATE public.autospy_entitlements SET paid_through=now()-interval '1 second' WHERE "+entitlementWhere+";");
  check(await lease()==="",tag+" expired paid period stops the response");
  await sql("UPDATE public.autospy_entitlements SET paid_through="+q(until)+" WHERE "+entitlementWhere+";");
  await sql("UPDATE public.autospy_v2_license SET valid_until=now()+interval '5 seconds' WHERE provider='marketcheck';");
  check(await lease()==="",tag+" changed provider expiry invalidates the previous licensed snapshot");
  const shortLicensePacket=JSON.parse(await bridge());
  check(await sql("SELECT ("+leaseExpression(shortLicensePacket)+"->>'validUntil')::timestamptz=valid_until FROM public.autospy_v2_license WHERE provider='marketcheck';")==="t",tag+" refreshed response cannot outlive the provider license");
  await sql("UPDATE public.autospy_v2_license SET valid_until="+q(until)+" WHERE provider='marketcheck';");
  await sql("UPDATE public.vehicle_listings SET price=price+100 WHERE id="+q(ownIds[0])+";");
  check((await read()).report.rows.find(r=>r.vin===ownVins[0])?.headline.dealerRank===null,tag+" changed own listing price cannot inherit old observation timestamp");
  await sql("UPDATE public.vehicle_listings SET price=price-100 WHERE id="+q(ownIds[0])+";");
  if(boundary){
    // Installed chain loads the Files.com feed tables. A published listing whose
    // only feed row is retirement review is not live inventory.
    check(await sql("SELECT to_regclass('public.store_inventory') IS NOT NULL;")==="t",tag+" feed inventory table present under the boundary");
    const baseInventory=(await read()).report.totals.inventory;
    const feedRow=crypto.randomUUID();
    await sql("INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition,feed_price_status,presence,listing_id) VALUES ("+[q(feedRow),q(aStore),q(crypto.randomUUID()),q(ownVins[0]),q("new"),q("known"),q("retirement_review"),q(ownIds[0])].join(",")+");");
    const held=await read();
    check(held.report.totals.inventory===baseInventory-1&&!held.report.rows.some(r=>r.vin===ownVins[0]),tag+" retirement-review feed row removes a still-published listing from live inventory");
    await sql("UPDATE public.store_inventory SET presence='present' WHERE id="+q(feedRow)+";");
    const back=await read();
    check(back.report.totals.inventory===baseInventory&&back.report.rows.some(r=>r.vin===ownVins[0]),tag+" listing returns once its feed row is present");
    await sql("DELETE FROM public.store_inventory WHERE id="+q(feedRow)+";");
  }
  await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
  const partial=await read();
  check(partial.report.coverage.state==="partial"&&partial.report.rows.every(r=>r.headline.rankScope==="observed_subset"),tag+" paused dealer prevents complete market rank");
  await sql("UPDATE public.autospy_watchlist_members SET state='active' WHERE watchlist_id="+q(aWatch)+" AND dealer_id="+q(dealers[0])+";");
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
  await scenario(5,"chevrolet-live-five");
  await scenario(10,"chevrolet-live-ten");
  await scenario(5,"chevrolet-live-budget-denied",true);
}finally{
  await sql("UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';");
}
console.log("Combined offline collector and current evidence certification completed. No external provider calls.");
