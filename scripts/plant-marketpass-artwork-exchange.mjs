// Mutation plants for the artwork exchange producer. Each plant is a single-line
// change applied to a scratch copy of the files (never to the working tree); the
// named suite must go red. A plant that stays green is a missing check.
// Needs the same PG environment as scripts/test-marketpass-artwork-exchange.sh.
import {spawnSync} from "node:child_process";
import {cpSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";

const ROOT=join(dirname(fileURLToPath(import.meta.url)),"..");
const MIG="supabase/migrations/20261210119000_marketpass_artwork_exchange_candidate.sql";
const RUNTIME="supabase/functions/marketpass-media-storage/artwork-exchange-runtime.mjs";
const UNIT="supabase/functions/marketpass-media-storage/test-artwork-exchange-runtime.mjs";
const DB="scripts/test-marketpass-artwork-exchange.sh";

const plants=[
 {name:"remove ON CONFLICT handling from the nonce claim",file:MIG,from:" ON CONFLICT(issuer,nonce) DO NOTHING;",to:";",suite:"db"},
 {name:"drop the issuer check",file:MIG,from:" OR p_issuer<>'autofilm-server' THEN RETURN false;",to:" THEN RETURN false;",suite:"db"},
 {name:"drop the expiry-in-the-future check",file:MIG,from:"IF p_expires_ms<=v_now_ms OR p_expires_ms>v_now_ms+60000 THEN",to:"IF p_expires_ms>v_now_ms+60000 THEN",suite:"db"},
 {name:"drop the 60-second horizon",file:MIG,from:"IF p_expires_ms<=v_now_ms OR p_expires_ms>v_now_ms+60000 THEN",to:"IF p_expires_ms<=v_now_ms THEN",suite:"db"},
 {name:"ignore grant status",file:MIG,from:"v_placement:=v_have AND gr.status='active' AND",to:"v_placement:=v_have AND",suite:"db"},
 {name:"ignore the channel flag on the rooftop",file:MIG,from:" SELECT r.enabled AND CASE p_channel WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room ELSE false END",to:" SELECT r.enabled AND true",suite:"db"},
 {name:"ignore the serving pause",file:MIG,from:" SELECT NOT s.serving_paused,1 INTO v_serve,v_ctl",to:" SELECT true,1 INTO v_serve,v_ctl",suite:"db"},
 {name:"ignore entitlement status",file:MIG,from:"count(*) FILTER (WHERE e.status='active' AND (e.expires_at IS NULL OR e.expires_at>v_now))",to:"count(*) FILTER (WHERE true)",suite:"db"},
 {name:"accept a grant of another tenant or store",file:MIG,from:" AND gr.tenant_id=p_tenant AND gr.store_id=p_store AND gr.app=p_app",to:" AND gr.app=p_app",suite:"db"},
 {name:"let a revoked grant be restored",file:MIG,from:" IF OLD.status IN ('revoked','retired') THEN",to:" IF false THEN",suite:"db"},
 {name:"ignore the sale in in_stock",file:MIG,from:"AND i.presence='present' AND vi.status='active' AND vi.custody_state='in_stock');",to:"AND i.presence='present' AND vi.status='active');",suite:"db"},
 {name:"reference ignores the authority verdict",file:MIG,from:"  WHERE a.current AND p_app='autofilm'),",to:"  WHERE p_app='autofilm'),",suite:"db"},
 {name:"invent a climate revision",file:MIG,from:"RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT NULL::text $$;",to:"RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT 'invented-climate'::text $$;",suite:"db"},
 {name:"skip the deadline",file:RUNTIME,from:"const timer=setTimeout(()=>{controller.abort(Error(\"deadline\"));reject(Error(\"deadline\"));},deadlineMs);",to:"const timer=setTimeout(()=>{},deadlineMs);",suite:"unit"},
 {name:"race the deadline without aborting the transport (unit)",file:RUNTIME,from:"controller.abort(Error(\"deadline\"));reject(",to:"reject(",suite:"unit"},
 {name:"race the deadline without aborting the transport (database statement keeps running)",file:RUNTIME,from:"controller.abort(Error(\"deadline\"));reject(",to:"reject(",suite:"db"},
 {name:"return 200 on denial",file:RUNTIME,from:"if(!reply)return notFound();",to:"if(!reply)return new Response(\"{}\",{status:200});",suite:"unit"},
 {name:"accept any content type",file:RUNTIME,from:"||!JSON_TYPE.test(request.headers.get(\"content-type\")??\"\")",to:"",suite:"unit"},
 {name:"accept one key for both directions",file:RUNTIME,from:"if(sameBytes(request,response))return null;",to:"",suite:"unit"},
];

function copyTree(dest){
 mkdirSync(join(dest,"scripts"),{recursive:true});
 cpSync(join(ROOT,DB),join(dest,DB));
 mkdirSync(join(dest,"supabase/migrations"),{recursive:true});
 for(const f of readdirSync(join(ROOT,"supabase/migrations")).filter(f=>/^20261210.*_marketpass_.*\.sql$/.test(f)))cpSync(join(ROOT,"supabase/migrations",f),join(dest,"supabase/migrations",f));
 mkdirSync(join(dest,"supabase/tests"),{recursive:true});
 for(const d of ["marketpass_snapshot","marketpass_media_integration","marketpass_artwork_exchange","autofilm_ownership"])cpSync(join(ROOT,"supabase/tests",d),join(dest,"supabase/tests",d),{recursive:true});
 cpSync(join(ROOT,"supabase/functions/marketpass-media-storage"),join(dest,"supabase/functions/marketpass-media-storage"),{recursive:true,filter:p=>!/\.(md|json)$/.test(p)});
}
function run(dest,suite){
 const cmd=suite==="db"?["bash",[join(dest,DB)]]:["node",[join(dest,UNIT)]];
 const r=spawnSync(cmd[0],cmd[1],{cwd:dest,encoding:"utf8",timeout:suite==="db"?240000:20000,env:{...process.env}});
 const text=(r.stdout||"")+(r.stderr||"");
 const line=text.split("\n").find(l=>/FAILED|ERROR|AssertionError|Error:/.test(l))||"";
 return {status:r.status,timedOut:r.error?.code==="ETIMEDOUT",line:line.trim().slice(0,200),text};
}

const work=mkdtempSync(join(tmpdir(),"alx-plant-"));
let survived=0,red=0;
try{
 const base=join(work,"baseline");copyTree(base);
 const b1=run(base,"unit"),b2=run(base,"db");
 if(b1.status!==0||b2.status!==0){console.log("ERROR unmutated baseline is not green; plants prove nothing ("+(b1.status!==0?"unit":"db")+")");console.log((b1.status!==0?b1:b2).text.slice(-1500));process.exit(1);}
 console.log("ok  baseline copy is green (unit and database suites)");
 let n=0;
 for(const p of plants){
  const dest=join(work,"p"+(++n));copyTree(dest);
  const file=join(dest,p.file),src=readFileSync(file,"utf8"),count=src.split(p.from).length-1;
  if(count!==1){console.log("ERROR plant '"+p.name+"': the target line matched "+count+" times; update the plant");process.exit(1);}
  writeFileSync(file,src.replace(p.from,()=>p.to));
  const r=run(dest,p.suite);
  if(r.status===0){survived++;console.log("SURVIVED  "+p.name+"  (suite stayed green)");}
  else{red++;console.log("red  "+p.name+"  -> "+(r.timedOut?"suite timed out (hang counts as red)":r.line||"non-zero exit "+r.status));}
  rmSync(dest,{recursive:true,force:true});
 }
}finally{rmSync(work,{recursive:true,force:true});}
console.log(red+" of "+plants.length+" plants turned a check red; "+survived+" survived");
process.exit(survived?1:0);
