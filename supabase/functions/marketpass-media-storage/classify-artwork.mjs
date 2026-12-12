// Metadata-only classification, not approval.
export function classifyArtwork(catalog,room,background) {
 const records=[],seen=new Set();
 const add=(source,id,path,sha,width,height,category,review,fields={})=>{
   if(typeof path!=="string"||! /^[A-Za-z0-9/_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:png|webp|jpe?g)$/i.test(path)||path.includes("..")||typeof sha!=="string"||!/^[a-f0-9]{64}$/.test(sha)||![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))throw Error("invalid asset metadata");
   const key=JSON.stringify([source,id]);if(seen.has(key))throw Error("duplicate asset identity");seen.add(key);
   records.push({source,id,path,sha256:sha,width,height,category,review,eligible:false,...fields});
 };
 for(const v of catalog){
   if(!["ai-hero-draft","oem-reference"].includes(v.kind))throw Error("unsupported catalog kind");
   add("marketpass",v.id,v.file,v.sha256,v.width,v.height,v.kind==="oem-reference"?"oem-reference":"composite-hero",v.kind==="oem-reference"?"reference-only":"needs-appearance-evidence",{model:v.model,year:v.modelYear,trim:v.trim,paintLabel:v.paintName,scene:v.lightingScene,season:v.lightingSeason,archiveReportedPresent:v.assetsPresent===true});
 }
 for(const r of room.records)for(const [device,f] of Object.entries(r.files)){
   if(!["desktop","desktop-wide","tablet","mobile","master"].includes(device))throw Error("unknown device");
   add("customer-room",[r.model,r.color_choice,r.scene,device].join("/"),f.path,f.sha256,f.width,f.height,device==="master"?"composite-master":"device-export","needs-appearance-evidence",{model:r.model,paintLabel:r.color_label,scene:r.scene,device});
 }
 for(const b of background.entries)add("background",b.path,b.path,b.sha256,b.width,b.height,b.kind==="ref-02"?"design-reference":"background-candidate",b.reviewState,{make:b.make});
 const group=new Map();for(const r of records){const v=group.get(r.sha256)||[];v.push([r.source,r.id]);group.set(r.sha256,v)}
 const counts={};for(const r of records){const k=r.category;counts[k]=(counts[k]||0)+1}
 return {records,counts,total:records.length,distinctReportedDigests:group.size,duplicateDigestGroups:[...group].filter(([,v])=>v.length>1).map(([sha256,entries])=>({sha256,entries})),eligible:0};
}
