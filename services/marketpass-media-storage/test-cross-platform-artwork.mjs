import assert from "node:assert/strict";
import {ARTWORK_CONTRACT,validateCrossPlatformArtwork as validate} from "./cross-platform-artwork.mjs";
const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const now=1700000000000, time=n=>new Date(now+n).toISOString();
const labels={factory:"Vehicle illustration — not actual VIN photography.","actual-enhanced":"Actual vehicle — background digitally enhanced.",representative:"Representative vehicle illustration — not a photo of this vehicle. Actual condition and equipment may differ."};
function fixture(app="autolabels",channel="marketpass",condition="new",sourceKind="factory"){
 const raw={contract:ARTWORK_CONTRACT,scope:{tenantId:id(1),storeId:id(2),instanceId:id(3),vin:"TESTCAR1234567890"},condition,placement:{app,channel,family:"signature-v1"},revisions:{platform:"1",rooftop:"2",preferences:"3",snapshot:"4",head:"5",custodySeq:"6",source:"source-1",publication:"pub-1",media:"media-1",policy:"policy-1",climate:"climate-1",sign:"sign-1"},identity:{artworkId:id(4),compositionSha:"a".repeat(64),sourceKind,appearanceSha:sourceKind==="actual-enhanced"?null:"b".repeat(64),configurationSha:sourceKind==="actual-enhanced"?null:"c".repeat(64),sourceSha:"d".repeat(64),backgroundSha:"e".repeat(64)},rendition:{versionId:id(channel==="customer-room"?6:5),objectSha:"f".repeat(64),mime:"image/webp",byteCount:1024,width:1600,height:900,profile:"wide-16x9"},disclosure:labels[sourceKind],issuedAt:time(-1000),expiresAt:time(10000)};
 const expected={scope:structuredClone(raw.scope),condition,placement:structuredClone(raw.placement),revisions:structuredClone(raw.revisions),identity:structuredClone(raw.identity),rendition:structuredClone(raw.rendition),transportVerified:true,current:true,entitled:true,placementAuthorized:true,custodyVerified:true,inStock:true,expiresAt:time(15000)};
 return {raw,expected};
}
let cases=0;
function success(f){const r=validate(f.raw,f.expected,now);assert.equal(r.ok,true);assert.equal(r.requiresFreshGatewayAuthorization,true);assert.equal(r.publicationAuthorized,false);assert.equal(r.paidDispatch,false);assert.equal(Object.isFrozen(r.reference.identity),true);cases++;return r;}
function deny(f,reason){const r=validate(f.raw,f.expected,now);assert.equal(r.ok,false);assert.equal(r.reason,reason);assert.equal(r.publicationAuthorized,false);assert.equal(r.paidDispatch,false);assert.equal("reference" in r,false);cases++;}
const al=success(fixture()), af=success(fixture("autofilm")), room=success(fixture("autofilm","customer-room"));
assert.deepEqual(al.reference.identity,af.reference.identity);assert.deepEqual(af.reference.identity,room.reference.identity);assert.notEqual(room.reference.rendition.versionId,af.reference.rendition.versionId);
success(fixture("autofilm","customer-room","used","actual-enhanced"));
success(fixture("autofilm","marketpass","cpo","representative"));
for(const k of ["transportVerified","current","entitled","placementAuthorized","custodyVerified","inStock"]){const f=fixture();f.expected[k]=false;deny(f,"authority");}
for(const k of ["tenantId","storeId","instanceId"]){const f=fixture();f.raw.scope[k]=id(99);deny(f,"scope");}
{const f=fixture();f.raw.scope.vin="TESTCAR1234567891";deny(f,"scope");}
for(const k of Object.keys(fixture().raw.revisions)){const f=fixture();f.raw.revisions[k]=["platform","rooftop","preferences","snapshot","head","custodySeq"].includes(k)?"99":"changed";deny(f,"revisions");}
for(const k of ["compositionSha","appearanceSha","configurationSha","sourceSha","backgroundSha"]){const f=fixture();f.raw.identity[k]="0".repeat(64);deny(f,"identity");}
{const f=fixture();f.raw.identity.artworkId=id(99);deny(f,"identity");}
{const f=fixture();f.raw.rendition.versionId=id(99);deny(f,"rendition");}
{const f=fixture();f.raw.rendition.objectSha="0".repeat(64);deny(f,"rendition");}
{const f=fixture();f.raw.rendition.width=900;deny(f,"rendition");}
{const f=fixture();f.raw.rendition.byteCount=16777217;deny(f,"rendition");}
{const f=fixture();f.raw.disclosure="Actual VIN photo";deny(f,"disclosure");}
{const f=fixture("autofilm");f.raw.placement.channel="customer-room";deny(f,"placement");}
{const f=fixture();f.raw.placement.app="autofilm";deny(f,"placement");}
{const f=fixture();f.raw.url="https://example.invalid/artwork.webp";deny(f,"contract");}
{const f=fixture();f.raw.identity.customerId=id(99);deny(f,"identity");}
{const f=fixture();f.raw.expiresAt=time(0);deny(f,"expiry");}
{const f=fixture();f.raw.expiresAt=time(20000);deny(f,"expiry");}
{const f=fixture();f.raw.issuedAt=time(1);deny(f,"expiry");}
{const f=fixture();f.expected.expiresAt=time(-1);deny(f,"expiry");}
{const f=fixture();f.raw.issuedAt=time(-30000);deny(f,"expiry");}
{const f=fixture();f.raw.contract="unknown";deny(f,"contract");}
{const f=fixture();f.raw.identity.sourceKind="representative";deny(f,"identity");}
{const f=fixture("autofilm","customer-room","used","actual-enhanced");f.raw.identity.sourceKind="factory";deny(f,"identity");}
{const f=fixture();f.raw.rendition={...f.raw.rendition,width:3440,height:1440,profile:"ultrawide-3440x1440"};f.expected.rendition=structuredClone(f.raw.rendition);success(f);}
console.log(cases+" cross-platform artwork contract cases passed (reference only, no publication)");
