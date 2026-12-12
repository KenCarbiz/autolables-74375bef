// Server-side reference policy, not a rights verifier, compositor or writer.
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const channels={"marketpass":"signature-v1","customer-room":"signature-v1","website-vdp":"retail-inventory-v1","website-srp":"retail-inventory-v1","inventory-feed":"retail-inventory-v1","my-domain-inventory":"retail-inventory-v1","website-marketing":"retail-marketing-v1","my-domain-marketing":"retail-marketing-v1","social":"retail-marketing-v1"};
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const revisions=["platformRevision","rooftopRevision","preferenceRevision"];
const exactScope=(a,b)=>a&&b&&["tenant","store"].every(k=>a[k]===b[k]);
const live=(v,now)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)>now;

export function resolveShowroomBranding(s){
 const hold=reason=>Object.freeze({action:"hold",reason,paidDispatch:false,publicationAuthorized:false});
 if(!s||!uuid(s.tenant)||!uuid(s.store)||!token(s.geometry)||!profiles.includes(s.profile)||!Object.prototype.hasOwnProperty.call(channels,s.channel)||!["daylight","dusk"].includes(s.lighting)||!revisions.every(k=>rev(s[k]))||!Number.isSafeInteger(s.nowMs)||s.nowMs<0)return hold("invalid-scope");
 const family=channels[s.channel];
 if(family!=="signature-v1"&&s.lighting!=="daylight")return hold("retail-daylight-required");
 const controls=s.controls;
 if(!exactScope(controls,s)||controls.current!==true||controls.enabled!==true||controls.subscribed!==true||controls.preparationAllowed!==true||controls.channelAllowed!==true||!revisions.every(k=>controls[k]===s[k]))return hold("controls-not-current");
 const facility=s.facility;
 if(!exactScope(facility,s)||facility.current!==true||facility.approved!==true||facility.geometry!==s.geometry||facility.family!==family||facility.profile!==s.profile||facility.lighting!==s.lighting||!sha(facility.sha)||!uuid(facility.id)||!token(facility.signSlotRevision)||facility.blankSignVerified!==true||!live(facility.rightsUntil,s.nowMs))return hold("facility-not-approved");
 const pref=s.preference;
 if(!exactScope(pref,s)||pref.current!==true||pref.revision!==s.preferenceRevision||!["neutral","dealer"].includes(pref.mode))return hold("preference-not-current");
 const base={tenant:s.tenant,store:s.store,family,profile:s.profile,lighting:s.lighting,geometry:s.geometry,facilityId:facility.id,facilitySha:facility.sha,signSlotRevision:facility.signSlotRevision,platformRevision:s.platformRevision,rooftopRevision:s.rooftopRevision,preferenceRevision:s.preferenceRevision};
 // Neutral means the reviewed blank-sign facility, not a synthetic brand.
 if(pref.mode==="neutral")return Object.freeze({action:"prepare-neutral",...base,sign:null,signRevision:"neutral:"+facility.signSlotRevision,paidDispatch:false,publicationAuthorized:false});
 if(controls.brandingAllowed!==true)return hold("branding-not-granted");
 const sign=s.sign;
 if(!exactScope(sign,s)||sign.current!==true||sign.approved!==true||sign.rightsVerified!==true||sign.identityVerified!==true||sign.id!==pref.signId||!uuid(sign.id)||!sha(sign.sha)||!rev(sign.revision)||sign.geometry!==s.geometry||sign.signSlotRevision!==facility.signSlotRevision||sign.profile!==s.profile||sign.family!==family||sign.lighting!==s.lighting||sign.fitVerified!==true||sign.noCropVerified!==true||sign.noUnapprovedOemMarks!==true||!live(sign.rightsUntil,s.nowMs))return hold("sign-not-approved");
 return Object.freeze({action:"prepare-branded",...base,sign:Object.freeze({id:sign.id,sha:sign.sha,revision:sign.revision}),signRevision:"dealer:"+sign.id+":"+sign.revision+":"+facility.signSlotRevision,paidDispatch:false,publicationAuthorized:false});
}
