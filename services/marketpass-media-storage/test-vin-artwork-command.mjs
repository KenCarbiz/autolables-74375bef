import assert from "node:assert/strict";
import {planVinArtworkChange} from "./vin-artwork-command.mjs";
function runCases(a){
 const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0"),scope={tenant:id(1),store:id(2),stay:id(3),vin:"5N1DL1GS9PC374214",channel:"marketpass",profile:"wide-16x9"},revs={platformRevision:"1",rooftopRevision:"2",preferenceRevision:"3",headRevision:"4",snapshotRevision:"5"},r={policy:"p1",settings:"s1",source:"x1",publication:"u1",media:"m1"};
 const mk=()=>{const c={...scope,...revs,...r,actor:id(4),authorized:true,current:true,inStock:true,custodyVerified:true,subscribed:true,deliveryAllowed:true,preferenceCurrent:true,channelAllowed:true,placementApproved:true,condition:"new",factoryAllowed:true,candidate:{...scope,...r,id:id(5),family:"signature-v1",current:true,approved:true,rightsCurrent:true,digestBlocked:false,verifiedBytes:true,sha:"a".repeat(64),sourceKind:"factory",appearanceVerified:true,reviewPins:[id(6),id(7),id(8)]}};return [c,{...scope,...revs,action:"assign",rendition:id(5),rollbackVersion:null,reason:"Approved artwork replacement"}]};
 let n=0;const check=f=>{f();n++};
 const ok=planVinArtworkChange(...mk());check(()=>a.equal(ok.ok,true));check(()=>a.equal(ok.publicationAuthorized,false));check(()=>a.equal(ok.paidDispatch,false));check(()=>a.equal(ok.requiresAtomicRecheck,true));check(()=>a.equal(ok.command.actor,id(4)));
 for(const k of Object.keys(scope))check(()=>{const [c,q]=mk();q[k]="other";a.equal(planVinArtworkChange(c,q).reason,"stale-or-wrong-scope")});
 for(const k of Object.keys(revs))check(()=>{const [c,q]=mk();q[k]="99";a.equal(planVinArtworkChange(c,q).reason,"stale-or-wrong-scope")});
 for(const k of ["authorized","current","inStock","custodyVerified","subscribed"])check(()=>{const [c,q]=mk();c[k]=false;a.equal(planVinArtworkChange(c,q).reason,"scope-not-current")});
 for(const k of ["deliveryAllowed","preferenceCurrent","channelAllowed","placementApproved"])check(()=>{const [c,q]=mk();c[k]=false;a.equal(planVinArtworkChange(c,q).reason,"delivery-not-permitted")});
 for(const change of [c=>c.candidate.stay=id(99),c=>c.candidate.tenant=id(99),c=>c.candidate.approved=false,c=>c.candidate.rightsCurrent=false,c=>c.candidate.digestBlocked=true,c=>c.candidate.verifiedBytes=false,c=>c.candidate.media="stale",c=>c.candidate.family="retail-marketing-v1",c=>c.candidate.reviewPins=[id(6),id(6),id(7)]])check(()=>{const [c,q]=mk();change(c);a.equal(planVinArtworkChange(c,q).reason,"candidate-not-current")});
 check(()=>{const [c,q]=mk();c.candidate.appearanceVerified=false;a.equal(planVinArtworkChange(c,q).reason,"new-appearance-not-permitted")});
 check(()=>{const [c,q]=mk();c.condition="used";a.equal(planVinArtworkChange(c,q).reason,"used-source-not-permitted")});
 check(()=>{const [c,q]=mk();c.condition="used";c.actualAllowed=true;c.candidate.sourceKind="actual-enhanced";c.candidate.actualStayVerified=true;a.equal(planVinArtworkChange(c,q).ok,true);c.candidate.actualStayVerified=false;a.equal(planVinArtworkChange(c,q).reason,"used-source-not-permitted")});
 check(()=>{const [c,q]=mk();c.condition="used";c.representativeAllowed=true;c.candidate.sourceKind="representative";a.equal(planVinArtworkChange(c,q).reason,"used-source-not-permitted");c.candidate.disclosureApproved=true;a.equal(planVinArtworkChange(c,q).ok,true)});
 check(()=>{const [c,q]=mk();c.condition="cpo";a.equal(planVinArtworkChange(c,q).reason,"cpo-not-permitted")});
 for(const action of ["original","suppress"]){
  const wq=q=>({...q,action,rendition:null,rollbackVersion:null,reason:"Withdraw generated artwork"});
  for(const k of ["inStock","custodyVerified","subscribed"])check(()=>{const [c,q]=mk();c[k]=false;const x=planVinArtworkChange(c,wq(q));a.equal(x.ok,true);a.equal(x.command.action,action);a.equal(x.command.rendition,null);a.equal(x.publicationAuthorized,false);a.equal(x.paidDispatch,false)});
  check(()=>{const [c,q]=mk();Object.assign(c,{inStock:false,custodyVerified:false,subscribed:false,deliveryAllowed:false,preferenceCurrent:false,channelAllowed:false,placementApproved:false});a.equal(planVinArtworkChange(c,wq(q)).ok,true)});
  for(const k of ["authorized","current"])check(()=>{const [c,q]=mk();c[k]=false;c.inStock=false;a.equal(planVinArtworkChange(c,wq(q)).reason,"scope-not-current")});
  check(()=>{const [c,q]=mk();c.inStock=false;const w=wq(q);w.stay=id(99);a.equal(planVinArtworkChange(c,w).reason,"stale-or-wrong-scope")});
  check(()=>{const [c,q]=mk();c.inStock=false;const w=wq(q);w.headRevision="99";a.equal(planVinArtworkChange(c,w).reason,"stale-or-wrong-scope")});
  check(()=>{const [c,q]=mk();c.subscribed=false;const w=wq(q);w.rendition=id(5);a.equal(planVinArtworkChange(c,w).reason,"invalid-target")});
 }
 for(const action of ["assign","rollback"])for(const k of ["inStock","custodyVerified","subscribed","deliveryAllowed"])check(()=>{const [c,q]=mk();c[k]=false;const w=action==="assign"?q:{...q,action,rendition:null,rollbackVersion:id(9)};a.equal(planVinArtworkChange(c,w).ok,false)});
 for(const action of ["original","suppress"])check(()=>{const [c,q]=mk();q.action=action;q.rendition=null;c.deliveryAllowed=false;c.candidate=null;a.equal(planVinArtworkChange(c,q).ok,true)});
 check(()=>{const [c,q]=mk();q.action="suppress";a.equal(planVinArtworkChange(c,q).reason,"invalid-target")});
 check(()=>{const [c,q]=mk();q.actor=id(99);a.equal(planVinArtworkChange(c,q).reason,"stale-or-wrong-scope")});
 check(()=>{const [c,q]=mk();q.reason=" ";a.equal(planVinArtworkChange(c,q).reason,"invalid-command")});
 check(()=>{const [c,q]=mk();q.action="rollback";q.rendition=null;q.rollbackVersion=id(9);c.historical={...scope,id:id(9),rendition:id(5),revision:"2",action:"assign",reviewPins:[...c.candidate.reviewPins]};a.equal(planVinArtworkChange(c,q).ok,true);c.historical.reviewPins[0]=id(99);a.equal(planVinArtworkChange(c,q).reason,"rollback-not-current")});
 check(()=>{const [c,q]=mk();c.headRevision="9223372036854775807";a.equal(planVinArtworkChange(c,q).reason,"unverified-context")});
 return n;
}
console.log(`${runCases(assert)} VIN artwork command cases passed`);
