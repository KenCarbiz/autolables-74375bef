// Shared server-only candidate. No image URLs, customer identity, writes,
// provider calls, publication grants or change to marketpass-shared-1.0.1.
export const ARTWORK_CONTRACT="marketpass-artwork-1.0.0-candidate";
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(o,ks)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>own(o,k));
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const scopeKeys=["tenantId","storeId","instanceId","vin"];
const revisionKeys=["platform","rooftop","preferences","snapshot","head","custodySeq","source","publication","media","policy","climate","sign"];
const identityKeys=["artworkId","compositionSha","sourceKind","appearanceSha","configurationSha","sourceSha","backgroundSha"];
const renditionKeys=["versionId","objectSha","mime","byteCount","width","height","profile"];
const placementKeys=["app","channel","family"];
export const CR_NATIVE_GEOMETRY=Object.freeze(Object.fromEntries(Object.entries({"cr-desktop-wide":[1920,382],"cr-desktop":[1536,382],"cr-tablet":[1536,486],"cr-mobile":[780,576],"cr-showroom":[3440,1440]}).map(([k,v])=>[k,Object.freeze(v)])));
export const isNativeCustomerRoomProfile=p=>typeof p==="string"&&Object.prototype.hasOwnProperty.call(CR_NATIVE_GEOMETRY,p);
export const artworkFamilyForProfile=p=>isNativeCustomerRoomProfile(p)?"customer-room-signature":"signature-v1";
const geometry={"wide-16x9":[16,9],"compact-4x3":[4,3],"landscape-4x3":[4,3],"landscape-3x2":[3,2],"square-1x1":[1,1],"ultrawide-3440x1440":[43,18]};
const labels={factory:"Vehicle illustration — not actual VIN photography.","actual-enhanced":"Actual vehicle — background digitally enhanced.",representative:"Representative vehicle illustration — not a photo of this vehicle. Actual condition and equipment may differ."};
const same=(a,b,ks)=>ks.every(k=>a[k]===b[k]);
const validScope=s=>exact(s,scopeKeys)&&scopeKeys.slice(0,3).every(k=>uuid(s[k]))&&typeof s.vin==="string"&&/^[A-HJ-NPR-Z0-9]{17}$/.test(s.vin);
const validPlacement=p=>exact(p,placementKeys)&&((p.family==="signature-v1"&&(p.app==="autolabels"&&p.channel==="marketpass"||p.app==="autofilm"&&["marketpass","customer-room"].includes(p.channel)))||(p.family==="customer-room-signature"&&p.app==="autofilm"&&p.channel==="customer-room"));
const nativePlacement=(p,r,condition)=>p.family===artworkFamilyForProfile(r.profile)&&(!isNativeCustomerRoomProfile(r.profile)||(p.app==="autofilm"&&p.channel==="customer-room"&&condition==="new"));
const validRevisions=r=>exact(r,revisionKeys)&&revisionKeys.slice(0,6).every(k=>rev(r[k]))&&r.snapshot!=="0"&&r.head!=="0"&&revisionKeys.slice(6).every(k=>token(r[k]));
const validIdentity=(i,condition)=>exact(i,identityKeys)&&uuid(i.artworkId)&&sha(i.compositionSha)&&sha(i.sourceSha)&&sha(i.backgroundSha)&&
 (condition==="new"?i.sourceKind==="factory":["used","cpo"].includes(condition)&&["actual-enhanced","representative"].includes(i.sourceKind))&&
 (i.sourceKind==="actual-enhanced"?i.appearanceSha===null&&i.configurationSha===null:sha(i.appearanceSha)&&sha(i.configurationSha));
const validRendition=r=>{
 if(!exact(r,renditionKeys)||!uuid(r.versionId)||!sha(r.objectSha)||!["image/png","image/jpeg","image/webp"].includes(r.mime)||!Number.isInteger(r.byteCount)||r.byteCount<1||r.byteCount>16777216||!(own(geometry,r.profile)||isNativeCustomerRoomProfile(r.profile))||![r.width,r.height].every(x=>Number.isInteger(x)&&x>=1&&x<=16384)||r.width*r.height>40000000)return false;
 if(isNativeCustomerRoomProfile(r.profile)){const [w,h]=CR_NATIVE_GEOMETRY[r.profile];return r.width===w&&r.height===h;}
 const [w,h]=geometry[r.profile];return Math.abs(r.height-r.width*h/w)<=2;
};
const timestamp=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v?Date.parse(v):NaN;
const top=["contract","scope","condition","placement","revisions","identity","rendition","disclosure","issuedAt","expiresAt"];
const denied=reason=>Object.freeze({ok:false,reason,publicationAuthorized:false,paidDispatch:false});
// Expected must be server-derived independently of the response, including
// consumer app, placement, current grant, inventory stay and all authority pins.
// Authentication of the producer transport is a separate prerequisite.
export function validateCrossPlatformArtwork(raw,expected,nowMs){
 if(!Number.isSafeInteger(nowMs)||nowMs<1000000000000)return denied("clock");
 if(!expected||expected.transportVerified!==true||expected.current!==true||expected.entitled!==true||expected.placementAuthorized!==true||expected.custodyVerified!==true||expected.inStock!==true||!validScope(expected.scope)||!validPlacement(expected.placement)||!validRevisions(expected.revisions)||!validIdentity(expected.identity,expected.condition)||!validRendition(expected.rendition)||!nativePlacement(expected.placement,expected.rendition,expected.condition))return denied("authority");
 if(!exact(raw,top)||raw.contract!==ARTWORK_CONTRACT)return denied("contract");
 if(!validScope(raw.scope)||!same(raw.scope,expected.scope,scopeKeys)||raw.condition!==expected.condition)return denied("scope");
 if(!validPlacement(raw.placement)||!same(raw.placement,expected.placement,placementKeys))return denied("placement");
 if(!validRevisions(raw.revisions)||!same(raw.revisions,expected.revisions,revisionKeys))return denied("revisions");
 if(!validIdentity(raw.identity,raw.condition)||!same(raw.identity,expected.identity,identityKeys))return denied("identity");
 if(!validRendition(raw.rendition)||!nativePlacement(raw.placement,raw.rendition,raw.condition)||!same(raw.rendition,expected.rendition,renditionKeys))return denied("rendition");
 if(raw.disclosure!==labels[raw.identity.sourceKind])return denied("disclosure");
 const issued=timestamp(raw.issuedAt),expires=timestamp(raw.expiresAt),authorityExpiry=timestamp(expected.expiresAt);
 if(!Number.isFinite(issued)||!Number.isFinite(expires)||!Number.isFinite(authorityExpiry)||issued>nowMs||expires<=nowMs||authorityExpiry<=nowMs||expires>authorityExpiry||expires-issued>30000||expires<=issued)return denied("expiry");
 return Object.freeze({ok:true,reference:Object.freeze({scope:Object.freeze({...raw.scope}),placement:Object.freeze({...raw.placement}),condition:raw.condition,revisions:Object.freeze({...raw.revisions}),identity:Object.freeze({...raw.identity}),rendition:Object.freeze({...raw.rendition}),disclosure:raw.disclosure,expiresAt:raw.expiresAt}),requiresFreshGatewayAuthorization:true,publicationAuthorized:false,paidDispatch:false});
}
