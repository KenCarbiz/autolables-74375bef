import assert from "node:assert/strict";
import { createAdminCommandHandler } from "./admin-command-routes.mjs";

const ORIGIN="https://dealer.example.test";
const USER="60000000-0000-4000-8000-000000000001";
const STORE="60000000-0000-4000-8000-0000000000a1";
const TENANT="60000000-0000-4000-8000-0000000000a0";
const TOKEN="eyJhbGciOiJIUzI1NiJ9.session.signature";
const NOW=Date.parse("2026-12-11T12:00:00Z");
const calls=[];
const ports=(rpcAnswer=()=>({data:{changed:true,revision:"2"},error:null}))=>({
 now:()=>NOW,
 verifySession:async t=>t===TOKEN?{verified:true,userId:USER,expiresAt:"2026-12-11T13:00:00Z"}:null,
 rpc:async(token,fn,args)=>{calls.push({token,fn,args});return rpcAnswer(fn,args);},
});
const req=(path,{method="GET",body,headers={}}={})=>new Request(ORIGIN+path,{method,body:body===undefined?undefined:JSON.stringify(body),
 headers:{"sec-fetch-site":"same-origin",authorization:`Bearer ${TOKEN}`,...(body===undefined?{}:{"content-type":"application/json"}),...headers}});
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++;};
const h=createAdminCommandHandler({enabled:true,origin:ORIGIN},ports());

let r=await h(req("/api/marketpass/admin/command-center/state"));
ok(r.status===200&&(await r.json()).ok===true&&calls.at(-1).fn==="mp_admin_command_center"&&calls.at(-1).token===TOKEN,"a read runs the projection as the signed-in user");
ok(r.headers.get("cache-control").includes("no-store"),"answers are no-store");
r=await h(req(`/api/marketpass/admin/image-studio/${STORE}/document`));
ok(r.status===200&&calls.at(-1).fn==="mp_dealer_image_studio"&&calls.at(-1).args.p_store===STORE,"the studio document read takes the store from the exact path");

const before=calls.length;
for(const bad of [
 req("/api/marketpass/admin/command-center/state",{headers:{authorization:"Bearer nope-nope-nope-nope-nope"}}),
 req("/api/marketpass/admin/command-center/state",{headers:{"sec-fetch-site":"cross-site"}}),
 req("/api/marketpass/admin/command-center/state?x=1"),
 req("/api/marketpass/admin/command-center/secrets"),
 req("/api/marketpass/admin/command-center/state",{headers:{origin:"https://evil.example.test"}}),
 new Request("https://evil.example.test/api/marketpass/admin/command-center/state",{headers:{"sec-fetch-site":"same-origin",authorization:`Bearer ${TOKEN}`}}),
]){r=await h(bad);ok(r.status===404,"refused as a bodiless 404 before any database call");}
ok(calls.length===before,"no refused request reached the database");

r=await h(req("/api/marketpass/admin/command-center/platform-controls",{method:"POST",body:{expectedRevision:"11",flags:{enabled:true,preparation:true,paid_generation:false,delivery:false},reason:"pause"}}));
ok(r.status===200&&calls.at(-1).fn==="mp_admin_set_platform_controls"&&calls.at(-1).args.p_expected==="11","a well-formed command reaches its function");
r=await h(req("/api/marketpass/admin/command-center/platform-controls",{method:"POST",body:{expectedRevision:"11",flags:{enabled:true,preparation:true,paid_generation:false,delivery:false},reason:"x",role:"admin"}}));
ok(r.status===422,"an extra field (a claimed role) is refused");
r=await h(req("/api/marketpass/admin/command-center/rooftop-privilege",{method:"POST",body:{tenantId:TENANT,storeId:STORE,expectedRevision:"1",action:"delete",reason:"x"}}));
ok(r.status===422,"an unknown action is refused");
r=await h(req(`/api/marketpass/admin/image-studio/${STORE}/document`,{method:"POST",body:{expectedRevision:"3",document:{newMode:"original"},reason:"Saved"}}));
ok(r.status===200&&calls.at(-1).fn==="mp_dealer_image_studio_save"&&calls.at(-1).args.p_expected==="3","the studio save passes the expected revision");

for(const [code,status,kind] of [["40001",409,"stale"],["42501",403,"forbidden"],["22023",422,"invalid"],["23514",422,"invalid"],["XX000",502,"unavailable"]]){
 const hh=createAdminCommandHandler({enabled:true,origin:ORIGIN},ports(()=>({data:null,error:{code,message:"stale revision"}})));
 r=await hh(req("/api/marketpass/admin/command-center/emergency-shutdown",{method:"POST",body:{expectedRevision:"1",engage:true,confirm:"SHUTDOWN",reason:"incident"}}));
 const b=await r.json();
 ok(r.status===status&&b.error===kind&&b.ok===undefined,`SQLSTATE ${code} maps to ${status} ${kind}, never ok`);
}
const off=createAdminCommandHandler({enabled:false,origin:ORIGIN},ports());
ok((await off(req("/api/marketpass/admin/command-center/state"))).status===404,"a disabled handler answers nothing");
console.log(`${n} admin command route checks passed (mock ports; database behaviour is certified by the SQL suites)`);
