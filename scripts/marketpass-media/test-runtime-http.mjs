// Real loopback HTTP, actual disposable PostgreSQL lookup and actual disk bytes.
// Billing, customer identity and evidence authorities are explicitly synthetic.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createHash,randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {deflateSync} from "node:zlib";
import {createMarketpassHttpHandler} from "../../supabase/functions/marketpass-media-storage/runtime-http-handler.mjs";
const cid=process.argv[2];
assert.equal(process.env.MP_DISPOSABLE_TEST,"1");
assert.match(cid,/^[a-f0-9]{64}$/);
function docker(args,input){
 const p=spawnSync("docker",args,{input,encoding:"utf8",timeout:30000,maxBuffer:2**20});
 if(p.status!==0)throw Error("disposable command failed: "+(p.stderr||p.error||p.status));
 return p.stdout.trim();
}
assert.equal(docker(["inspect","--format","{{.HostConfig.NetworkMode}}",cid]),"none");
const psql=(s,vars=[])=>docker(["exec","-i",cid,"psql","-X","-qAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","mp_combined",...vars],s);
assert.equal(psql("SELECT to_regclass('public.mp_test_global_admins') IS NOT NULL;"),"t");
const sha=async b=>createHash("sha256").update(b).digest("hex");
function png(){
 const width=1600,height=900,raw=Buffer.alloc((width*3+1)*height);
 for(let y=0;y<height;y++){const off=y*(width*3+1);for(let x=0;x<width;x++){const i=off+1+x*3;raw[i]=x<8||x>=width-8?255:30;raw[i+1]=y<8||y>=height-8?255:65;raw[i+2]=115}}
 const chunk=(name,data)=>{const b=Buffer.concat([Buffer.from(name),data]);let crc=0xffffffff;for(const v of b){crc^=v;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}const n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(data.length);c.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([n,b,c]);};
 const ih=Buffer.alloc(13);ih.writeUInt32BE(width);ih.writeUInt32BE(height,4);ih[8]=8;ih[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ih),chunk("IDAT",deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]);
}
const bytes=png(),digest=await sha(bytes);
const fixture=await readFile(new URL("../../supabase/tests/marketpass_snapshot/69_runtime_http_fixture.sql",import.meta.url),"utf8");
const f=JSON.parse(psql(fixture,["-v","asset_sha="+digest,"-v","asset_bytes="+bytes.length]));
const scope=Object.freeze(Object.fromEntries(["tenant","store","stay","channel","profile","versionId"].map(k=>[k,f[k]])));
const token=randomBytes(32).toString("hex");
const root=await mkdtemp(join(tmpdir(),"mp-http-"));
const key=f.tenant+"/"+digest+".png";
await mkdir(join(root,f.tenant),{mode:0o700});await writeFile(join(root,key),bytes,{mode:0o600});
let subscribed=true,authorized=true,evidenceCurrent=true,cache=null,reads=0,queries=0,hook=null;
const ports={
 verifyRequest:async(req,id)=>authorized&&req.headers.get("authorization")==="Bearer "+token&&id===f.versionId?{...scope,verified:true,current:true,accessRevision:"fixture-auth-1",expiresAt:f.expiresAt}:null,
 readBillingAuthority:async s=>({...s,verified:true,current:true,app:"autolabels",status:subscribed?"active":"paused",billingRevision:"fixture-billing",expiresAt:f.expiresAt}),
 readCurrentEvidence:async s=>({...f,...s,verified:true,current:evidenceCurrent,placementApproved:true,appearanceVerified:true,regionVerified:true,evidenceRevision:"fixture-evidence"}),
 queryPrimary:async(sql,args)=>{
  queries++;
  // psql literal quoting is confined to this scratch harness; production
  // must use real bound parameters on its least-privilege primary connection.
  const vars=[];
  const bound=sql.replace(/\$(\d+)(?=::)/g,(_,n)=>{const a=args[Number(n)-1];if(a===null)return "NULL";assert.equal(typeof a,"string");assert.ok(a.length<257&&!/[\x00-\x1f]/.test(a));vars.push("-v","p"+n+"="+a);return ":'p"+n+"'";});
  return JSON.parse(psql("SELECT coalesce(json_agg(q),'[]'::json) FROM ("+bound+") q;",vars));
 },
 readPrivate:async(tenant,k,{maxBytes})=>{assert.equal(tenant,f.tenant);assert.equal(k,key);assert.equal(maxBytes,bytes.length);reads++;const b=await readFile(join(root,k));if(hook)await hook();return {mime:"image/png",bytes:new Uint8Array(b)}},
 cache:{read:async()=>cache,write:async(k,v)=>{assert.equal(k,key);cache=v}},
 sha256:sha,now:Date.now
};
const handle=createMarketpassHttpHandler({enabled:true},ports);
const server=createServer(async(req,res)=>{
 try{const request=new Request("http://127.0.0.1"+req.url,{method:req.method,headers:req.headers});const response=await handle(request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(response.body?Buffer.from(await response.arrayBuffer()):undefined);}
 catch{res.writeHead(500,{"cache-control":"no-store"});res.end();}
});
await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve)});
let checks=0;
const check=(v,m)=>{assert.ok(v,m);checks++;console.log("ok "+m)};
const url="http://127.0.0.1:"+server.address().port+"/private-marketpass-media/v1/"+f.versionId;
const get=(opts={},target=url)=>fetch(target,{...opts,headers:{authorization:"Bearer "+token,...opts.headers},redirect:"manual"});
try{
 let r=await get();check(r.status===200&&await sha(new Uint8Array(await r.arrayBuffer()))===digest,"actual DB metadata to actual HTTP PNG bytes");
 check(r.headers.get("content-type")==="image/png"&&r.headers.get("cache-control").includes("no-store")&&r.headers.get("cdn-cache-control")==="no-store"&&!r.headers.has("location"),"private HTTP headers");
 check(queries===2&&reads===1,"fresh DB lookup before and after origin");
 r=await get({headers:{Range:"bytes=0-1","If-None-Match":"anything"}});check(r.status===200&&(await r.arrayBuffer()).byteLength===bytes.length&&reads===1&&queries===4,"cache hit still checks real database, no 206 or 304");
 r=await get({method:"HEAD"});check(r.status===200&&(await r.arrayBuffer()).byteLength===0&&r.headers.get("content-length")===String(bytes.length),"HEAD no bytes");
 check((await get({headers:{authorization:"Bearer invalid"}})).status===404,"wrong request credential denied");
 check((await get({},url+"?tenant="+f.tenant)).status===404,"query scope override denied");
 check((await get({method:"POST"})).status===404,"unsupported method denied");
 subscribed=false;check((await get()).status===404,"fixture subscription revocation denies cached image");subscribed=true;
 evidenceCurrent=false;check((await get()).status===404,"fixture evidence revocation denies");evidenceCurrent=true;
 psql("UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;");
 check((await get()).status===404,"real database serving pause denies cached image");
 psql("UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;");
 check((await get()).status===200,"resume restores current authorized head");
 psql("UPDATE public.mp_dealer_media_preferences SET revision=4 WHERE tenant_id=:'t'::uuid AND store_id=:'s'::uuid;",["-v","t="+f.tenant,"-v","s="+f.store]);
 check((await get()).status===404,"real preference revision invalidates cached artwork");
 psql("UPDATE public.mp_dealer_media_preferences SET revision=3 WHERE tenant_id=:'t'::uuid AND store_id=:'s'::uuid;",["-v","t="+f.tenant,"-v","s="+f.store]);
 cache=null;hook=async()=>{psql("UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;")};
 check((await get()).status===404,"real database pause during origin read blocks response");
 hook=null;psql("UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;");
 check((await get()).status===200,"cached immutable bytes reauthorized after pause");
 cache=null;await writeFile(join(root,key),Buffer.alloc(bytes.length));
 check((await get()).status===404,"same-length corrupt disk bytes denied");
 await writeFile(join(root,key),bytes);
 check((await get()).status===200,"correct verified disk bytes restored");
 psql("INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) VALUES(:'t'::uuid,:'r'::uuid,:'d',2,'revoked',gen_random_uuid(),'synthetic HTTP revocation','policy');",["-v","t="+f.tenant,"-v","r="+f.renditionId,"-v","d="+digest]);
 check((await get()).status===404,"real digest revocation denies cached bytes");
 console.log(checks+" loopback HTTP integration checks passed (actual SQL/disk/HTTP; synthetic external authority)");
}finally{await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true})}
