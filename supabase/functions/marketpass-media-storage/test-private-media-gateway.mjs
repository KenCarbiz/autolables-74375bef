import { createHash } from "node:crypto";
import { createPrivateMediaGateway } from "./private-media-gateway.mjs";
async function runGatewayTests(create,hash){
  const expect=(ok,label)=>{if(!ok)throw Error("FAILED: "+label);count++;};
  let count=0;
  const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
  const bytes=new Uint8Array([1,2,3,4]),digest=await hash(bytes);
  const scope={tenant:id(1),store:id(2),stay:id(3),channel:"marketpass",profile:"wide-16x9",policyRevision:"policy1",settingsRevision:"mpc1:1:1:1",sourceKind:"factory",configurationSha:"a".repeat(64),masterSourceSha:"b".repeat(64),backgroundSha:"c".repeat(64),scopeRevision:"auth1",current:true,entitled:true,channelAuthorized:true,placementApproved:true,appearanceVerified:true,regionVerified:true};
  const version=id(4);
  const meta={tenant:scope.tenant,store:scope.store,stay:scope.stay,channel:scope.channel,profile:scope.profile,policyRevision:scope.policyRevision,snapshotRevision:"2",snapshotSha:"d".repeat(64),versionId:version,headRevision:"1",renditionId:id(5),objectSha:digest,mime:"image/webp",byteCount:bytes.length,width:1600,height:900,eligibleUntil:"2030-01-01T00:00:00.000Z",settingsRevision:scope.settingsRevision,sourceRevision:"s1",publicationRevision:"p1",mediaRevision:"m1",custodySeq:"0"};
  const get={method:"GET",headers:{}};
  function fixture(overrides={},enabled=true){
    const state={a:{...scope},r:{...meta},calls:0,lookups:0,reads:0,hits:0,writes:0,now:Date.parse("2029-01-01T00:00:00Z")};
    const ports={now:()=>state.now,sha256:hash,authorizeRequest:async()=>{state.calls++;return state.a;},
      lookupCurrent:async(a,v)=>{state.lookups++;return v===version&&a.tenant===scope.tenant&&a.store===scope.store&&a.stay===scope.stay&&a.channel===scope.channel&&a.profile===scope.profile?state.r:null;},
      readPrivate:async(t,k,{maxBytes})=>{state.reads++;expect(t===scope.tenant&&k===scope.tenant+"/"+digest+".webp"&&maxBytes===bytes.length,"private canonical bounded read");return {mime:meta.mime,bytes:bytes.slice()};},...overrides};
    return {state,ports,serve:create({enabled},ports)};
  }
  let f=fixture();let r=await f.serve(get,version);
  expect(r.status===200&&r.body.length===4,"authorized full object");
  expect(f.state.calls===2&&f.state.lookups===2&&f.state.reads===1,"fresh two-stage auth");
  expect(r.headers["cache-control"].includes("no-store")&&!r.headers.location&&!r.headers.etag,"no redirect, public cache or ETag");
  f=fixture({},false);expect((await f.serve(get,version)).status===404&&f.state.calls===0,"disabled denies before auth");
  f=fixture();expect((await f.serve(get,"some/private/key")).status===404&&f.state.calls===0,"opaque UUID only");
  f=fixture();expect((await f.serve({method:"POST"},version)).status===404&&f.state.calls===0,"unsupported method denied");
  for(const flag of ["current","entitled","channelAuthorized","placementApproved","appearanceVerified","regionVerified"]){
    f=fixture();f.state.a[flag]=false;expect((await f.serve(get,version)).status===404&&f.state.reads===0,"denied "+flag);
  }
  for(const [key,value] of [["tenant",id(9)],["store",id(9)],["stay",id(9)],["channel","customer-room"],["profile","square-1x1"]]){
    f=fixture();f.state.a[key]=value;expect((await f.serve(get,version)).status===404&&f.state.reads===0,"scope mismatch "+key);
  }
  f=fixture();expect((await f.serve(get,id(8))).status===404&&f.state.reads===0,"old/unknown version");
  f=fixture();f.state.r.settingsRevision="mpc1:0:0:0";expect((await f.serve(get,version)).status===404&&f.state.reads===0,"stale preference");
  f=fixture();f.state.r.eligibleUntil="2020-01-01T00:00:00Z";expect((await f.serve(get,version)).status===404&&f.state.reads===0,"expired rights");
  f=fixture();f.state.r.byteCount=16777217;expect((await f.serve(get,version)).status===404&&f.state.reads===0,"oversize metadata");
  f=fixture({readPrivate:async()=>({mime:"image/webp",bytes:new Uint8Array([4,3,2,1])})});expect((await f.serve(get,version)).status===404,"corrupt origin");
  f=fixture({readPrivate:async()=>({mime:"image/png",bytes:bytes.slice()})});expect((await f.serve(get,version)).status===404,"mime mismatch");
  f=fixture({readPrivate:async()=>{throw Error("origin secret");}});r=await f.serve(get,version);expect(r.status===404&&r.body===null&&!JSON.stringify(r).includes("secret"),"origin outage uniform denial");
  f=fixture({authorizeRequest:async()=>{throw Error("auth secret");}});expect((await f.serve(get,version)).status===404,"auth outage");
  f=fixture({cache:{read:async()=>({mime:meta.mime,bytes:bytes.slice()})}});expect((await f.serve(get,version)).status===200&&f.state.calls===2&&f.state.reads===0,"cache hit cannot bypass authorization");
  f=fixture({cache:{read:async()=>({mime:meta.mime,bytes:new Uint8Array([4,3,2,1])})}});expect((await f.serve(get,version)).status===404,"corrupt cache");
  f=fixture({cache:{read:async()=>{f.state.a.entitled=false;return {mime:meta.mime,bytes:bytes.slice()};}}});expect((await f.serve(get,version)).status===404&&f.state.calls===2,"revocation during cache hit");
  f=fixture({cache:{read:async()=>null,write:async()=>{f.state.writes++;f.state.r=null;}}});expect((await f.serve(get,version)).status===404&&f.state.writes===1,"revocation after origin read");
  f=fixture({readPrivate:async()=>{f.state.r={...meta,custodySeq:"1"};return {mime:meta.mime,bytes:bytes.slice()};}});expect((await f.serve(get,version)).status===404,"custody revision changes during read");
  f=fixture({readPrivate:async()=>{f.state.now=Date.parse("2031-01-01T00:00:00Z");return {mime:meta.mime,bytes:bytes.slice()};}});expect((await f.serve(get,version)).status===404,"rights expire during read");
  f=fixture();r=await f.serve({method:"HEAD",headers:{"if-none-match":"x"}},version);expect(r.status===200&&r.body===null&&f.state.calls===2,"HEAD authorized, no bytes");
  f=fixture();r=await f.serve({method:"GET",headers:{"range":"bytes=0-1","if-none-match":"x"}},version);expect(r.status===200&&r.body.length===4&&f.state.calls===2,"range and conditional cannot bypass");
  f=fixture();f.state.a.entitled=false;r=await f.serve({method:"GET",headers:{"range":"bytes=0-1","if-none-match":"x"}},version);expect(r.status===404&&f.state.reads===0,"revoked conditional request");
  for(const key of ["tenant","store","stay","channel","profile","policyRevision"]){
    f=fixture();f.state.r[key]="mismatched";expect((await f.serve(get,version)).status===404&&f.state.reads===0,"lookup scope mismatch "+key);
  }
  f=fixture();delete f.state.r.snapshotSha;expect((await f.serve(get,version)).status===404,"missing ready snapshot digest");
  f=fixture();f.state.r.snapshotRevision="0";expect((await f.serve(get,version)).status===404,"invalid snapshot revision");
  f=fixture();f.state.r.width=1700;expect((await f.serve(get,version)).status===404,"profile dimensions mismatch");
  f=fixture({readPrivate:async()=>{f.state.r={...meta,snapshotRevision:"3"};return {mime:meta.mime,bytes:bytes.slice()};}});expect((await f.serve(get,version)).status===404,"snapshot generation changes during read");
  f=fixture({readPrivate:async()=>{f.state.r={...meta,snapshotSha:"e".repeat(64)};return {mime:meta.mime,bytes:bytes.slice()};}});expect((await f.serve(get,version)).status===404,"snapshot digest changes during read");
  f=fixture();r=await f.serve(get,version);expect(r.headers["cdn-cache-control"]==="no-store"&&r.headers["surrogate-control"]==="no-store"&&r.headers["accept-ranges"]==="none","outer CDN cannot cache by intended response policy");
  // Watchdog also makes a missing deadline fail promptly rather than hang CI.
  const stall=()=>new Promise(()=>{});
  const watchdog=async promise=>{
    let timer;
    try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("FAILED: gateway response never settled")),1500)})]);}
    finally{clearTimeout(timer);}
  };
  const denyPromptly=async(label,overrides)=>{
    const x=fixture(overrides);
    const reply=await watchdog(create({enabled:true,portTimeoutMs:25,requestTimeoutMs:1000},x.ports)(get,version));
    expect(reply.status===404&&reply.body===null&&reply.headers["cache-control"].includes("no-store"),label);
  };
  for(const name of ["authorizeRequest","lookupCurrent","readPrivate","sha256"])await denyPromptly("stalled "+name+" denied",{[name]:stall});
  await denyPromptly("stalled cache read denied",{cache:{read:stall}});
  await denyPromptly("stalled cache write denied",{cache:{read:async()=>null,write:stall}});
  let authCalls=0;
  await denyPromptly("stalled second authorization denies already read bytes",{authorizeRequest:async()=>++authCalls===1?scope:stall()});
  let resolveLate;
  f=fixture({authorizeRequest:()=>new Promise(resolve=>{resolveLate=resolve;})});
  r=await watchdog(create({enabled:true,portTimeoutMs:25},f.ports)(get,version));
  expect(r.status===404&&f.state.reads===0,"late grant not returned");
  resolveLate(scope);await Promise.resolve();await Promise.resolve();
  expect(f.state.lookups===0&&f.state.reads===0,"late grant does not resume gateway work");
  const pause=()=>new Promise(resolve=>setTimeout(resolve,35));
  f=fixture();
  const originalAuth=f.ports.authorizeRequest,originalLookup=f.ports.lookupCurrent;
  f.ports.authorizeRequest=async(...args)=>{await pause();return originalAuth(...args);};
  f.ports.lookupCurrent=async(...args)=>{await pause();return originalLookup(...args);};
  r=await watchdog(create({enabled:true,portTimeoutMs:500,requestTimeoutMs:55},f.ports)(get,version));
  expect(r.status===404&&f.state.reads===0,"total request deadline caps successive waits");
  // R2: real cancellation. Each stalled port records the trailing {signal}
  // argument it was handed and settles only when that signal aborts, as a
  // conforming transport does. A race that merely rejects leaves it pending.
  const observe=()=>{
    const seen=[];
    const port=(...args)=>{
      const o=args[args.length-1];seen.push(o);
      return new Promise((_,reject)=>o?.signal?.addEventListener("abort",()=>reject(Error("transport aborted")),{once:true}));
    };
    return {seen,port};
  };
  const aborted=(seen)=>seen.length===1&&seen[0]?.signal instanceof AbortSignal&&seen[0].signal.aborted===true&&Number.isInteger(seen[0].timeoutMs)&&seen[0].timeoutMs>=1;
  for(const name of ["authorizeRequest","lookupCurrent","readPrivate","sha256"]){
    const o=observe();const x=fixture({[name]:o.port});
    const reply=await watchdog(create({enabled:true,portTimeoutMs:25,requestTimeoutMs:1000},x.ports)(get,version));
    expect(reply.status===404&&aborted(o.seen),"stalled "+name+" transport observes abort");
  }
  for(const [label,cache] of [["cache read",o=>({read:o.port})],["cache write",o=>({read:async()=>null,write:o.port})]]){
    const o=observe();const x=fixture({cache:cache(o)});
    const reply=await watchdog(create({enabled:true,portTimeoutMs:25,requestTimeoutMs:1000},x.ports)(get,version));
    expect(reply.status===404&&aborted(o.seen),"stalled "+label+" transport observes abort");
  }
  {
    const o=observe();let n=0;
    const x=fixture({authorizeRequest:(...args)=>++n===1?scope:o.port(...args)});
    const reply=await watchdog(create({enabled:true,portTimeoutMs:25,requestTimeoutMs:1000},x.ports)(get,version));
    expect(reply.status===404&&aborted(o.seen),"stalled second authorization transport observes abort");
  }
  {
    // Total deadline shorter than the per-port deadline still aborts in-flight I/O.
    const o=observe();
    const x=fixture({lookupCurrent:o.port});
    const started=performance.now();
    const reply=await watchdog(create({enabled:true,portTimeoutMs:5000,requestTimeoutMs:40},x.ports)(get,version));
    expect(reply.status===404&&aborted(o.seen)&&performance.now()-started<1000,"total deadline aborts in-flight transport");
  }
  {
    const signals=[];
    const x=fixture();
    for(const name of ["authorizeRequest","lookupCurrent","readPrivate","sha256"]){const orig=x.ports[name];x.ports[name]=(...args)=>{signals.push(args[args.length-1].signal);return orig(...args);};}
    const reply=await create({enabled:true},x.ports)(get,version);
    expect(reply.status===200&&signals.length===6&&signals.every(v=>v instanceof AbortSignal),"every port call receives a signal on success");
  }
  return count;
}
const count=await runGatewayTests(createPrivateMediaGateway,async bytes=>createHash("sha256").update(bytes).digest("hex"));
console.log("Private gateway candidate: "+count+" assertions passed");
