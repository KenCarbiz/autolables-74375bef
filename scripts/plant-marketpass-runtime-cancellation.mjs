// Mutation plants for R2 cancellation and the R7 storage bridge. Each plant is a
// one-line change applied to a scratch copy of the media module directory (never
// the working tree); the named database-free suite must go red. A plant that
// stays green is a missing check.
import {spawnSync} from "node:child_process";
import {cpSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";

const ROOT=join(dirname(fileURLToPath(import.meta.url)),"..");
const DIR="supabase/functions/marketpass-media-storage";
const plants=[
 {name:"gateway races the deadline without aborting the port",file:"private-media-gateway.mjs",from:"const stop=()=>local.abort(Error(\"media deadline\"));",to:"const stop=()=>{};",suites:["test-private-media-gateway.mjs","test-runtime-delivery-adapter.mjs","test-private-storage-chain.mjs"]},
 {name:"gateway does not hand ports a signal",file:"private-media-gateway.mjs",from:"call(Object.freeze({signal:local.signal,",to:"call(Object.freeze({",suites:["test-private-media-gateway.mjs","test-runtime-delivery-adapter.mjs"]},
 {name:"runtime drops the signal before authoritative ports",file:"runtime-delivery-adapter.mjs",from:"return Object.freeze({signal:o?.signal})",to:"return Object.freeze({})",suites:["test-runtime-delivery-adapter.mjs","test-private-storage-chain.mjs"]},
 {name:"runtime gives queryPrimary no statement bound",file:"runtime-delivery-adapter.mjs",from:"statementTimeoutMs:statementMs(o)",to:"statementTimeoutMs:undefined",suites:["test-runtime-delivery-adapter.mjs"]},
 {name:"storage adapter ignores the caller's signal",file:"private-storage-adapter.mjs",from:"caller?.addEventListener(\"abort\",follow,{once:true});",to:"",suites:["test-private-storage-adapter.mjs","test-private-storage-chain.mjs"]},
 {name:"storage adapter leaves a stalled body running",file:"private-storage-adapter.mjs",from:"controller.signal.addEventListener?.(\"abort\",stop,{once:true});",to:"",suites:["test-private-storage-chain.mjs"]},
 {name:"storage bridge accepts another tenant",file:"private-storage-adapter.mjs",from:"if(requestedTenant!==tenant)throw Error(\"private storage tenant mismatch\");",to:"",suites:["test-private-storage-chain.mjs"]},
 {name:"exchange ports race the deadline without aborting the rpc",file:"artwork-exchange-runtime.mjs",from:"controller.abort(Error(\"deadline\"));reject(",to:"reject(",suites:["test-artwork-exchange-runtime.mjs"]},
 {name:"verifier drops the signal before the grant read",file:"runtime-authority-adapters.mjs",from:"return Object.freeze({signal:o?.signal})};",to:"return Object.freeze({})};",suites:["test-server-authority-ports.mjs"]},
 {name:"server executor ignores the abort",file:"server-authority-ports.mjs",from:"signal.addEventListener(\"abort\",cancel,{once:true});",to:"",suites:["test-server-authority-ports.mjs"]},
 {name:"server executor skips the statement timeout",file:"server-authority-ports.mjs",from:"await session.query(SET_TIMEOUT,[statementTimeoutMs+\"ms\"]);",to:"",suites:["test-server-authority-ports.mjs"]},
 {name:"proof issuer allows one key for two environments",file:"server-authority-ports.mjs",from:"if(keys.has(hex)||ids.has(k.keyId))return null;",to:"",suites:["test-server-authority-ports.mjs"]}
];
const run=(dir,suite)=>spawnSync("node",[join(dir,suite)],{cwd:dir,encoding:"utf8",timeout:30000});
const work=mkdtempSync(join(tmpdir(),"mp-cancel-plant-"));
let red=0,survived=0;
try{
 const base=join(work,"base");cpSync(join(ROOT,DIR),base,{recursive:true});
 for(const suite of [...new Set(plants.flatMap(p=>p.suites))]){
  const r=run(base,suite);
  if(r.status!==0){console.log("ERROR unmutated "+suite+" is not green; plants prove nothing");console.log((r.stdout+r.stderr).slice(-1500));process.exit(1);}
 }
 console.log("ok  baseline copy is green");
 let n=0;
 for(const p of plants){
  const dest=join(work,"p"+(++n));cpSync(join(ROOT,DIR),dest,{recursive:true});
  const file=join(dest,p.file),src=readFileSync(file,"utf8"),count=src.split(p.from).length-1;
  if(count!==1){console.log("ERROR plant '"+p.name+"' matched "+count+" times; update the plant");process.exit(1);}
  writeFileSync(file,src.replace(p.from,()=>p.to));
  for(const suite of p.suites){
   const r=run(dest,suite);
   if(r.status===0){survived++;console.log("SURVIVED  "+p.name+" in "+suite);}
   else{red++;console.log("red  "+p.name+" -> "+suite+(r.error?.code==="ETIMEDOUT"?" (timed out)":""));}
  }
  rmSync(dest,{recursive:true,force:true});
 }
}finally{rmSync(work,{recursive:true,force:true});}
console.log(red+" plant/suite pairs red; "+survived+" survived");
process.exit(survived?1:0);
