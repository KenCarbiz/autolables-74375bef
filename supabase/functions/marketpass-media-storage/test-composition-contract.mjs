// The approved composition contract (scripts/marketpass-media/composition-contract-v1.json)
// is the single source: the SQL seeds, the native device profile sizes mirrored in
// src/lib/marketpass/nativeScreenProfiles.ts and the historical digest migration
// must agree with it exactly.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const read=p=>readFileSync(root+p,"utf8");
const contract=JSON.parse(read("scripts/marketpass-media/composition-contract-v1.json"));
const sql=read("supabase/migrations/20261211105500_marketpass_approved_compositions.sql");
const hist=read("supabase/migrations/20261211105450_marketpass_historical_artwork.sql");
const ts=read("src/lib/marketpass/nativeScreenProfiles.ts");
const pin=JSON.parse(read("scripts/marketpass-media/artwork-repository-pin.json"));
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++;};
const q=v=>v===null?"NULL":`'${String(v).replace(/'/g,"''")}'`;

ok(contract.schema==="mp-composition-contract-v1"&&contract.compositions.length===8,"eight approved compositions");
ok(JSON.stringify(contract.compositions.map(c=>c.code))==='["MP-01","MP-02","MP-03","MP-04","RI-01","RI-02","RI-03","RI-04"]',"codes are MP-01..04 and RI-01..04");
for(const c of contract.compositions){
 const row=`(${q(c.code)},${q(c.family)},${q(c.label)},${q(c.scene)},${q(c.anchor)},${q(c.building_angle)},${q(c.camera_profile)},ARRAY[${c.requirements.map(q).join(",")}]::text[],${q(contract.revision)})`;
 ok(sql.includes(row),`${c.code} is seeded exactly as the contract states`);
}
const cam=Object.fromEntries(contract.camera_profiles.map(c=>[c.id,c]));
ok(contract.compositions.filter(c=>c.family==="cinematic").every(c=>c.camera_profile==="mp-locked-straight"&&c.building_angle==="angled"&&c.requirements.includes("visible-sky")),
 "MarketPASS: locked camera, angled background, visible sky");
ok(cam["mp-locked-straight"].wheels==="straight"&&cam["ri-signature-straight"].wheels==="straight"&&cam["ri-sport-turned"].wheels==="turned","Signature straight wheels, Sport turned wheels");
const ri=contract.compositions.filter(c=>c.family==="retail-inventory").map(c=>`${c.building_angle}/${cam[c.camera_profile].wheels}`).sort();
ok(JSON.stringify(ri)==='["angled/straight","angled/turned","straight-on/straight","straight-on/turned"]',"retail: building angle and vehicle profile are independent (all four pairs)");
ok(contract.camera_profiles.every(c=>c.geometry===null&&c.calibration==="pending-spec"),"no camera measurement is invented in the contract");
for(const c of contract.camera_profiles)ok(sql.includes(`(${q(c.id)},${q(c.family)},${q(c.wheels)},${q(c.label)})`),`camera ${c.id} is seeded exactly`);
ok(!/INSERT INTO public\.mp_composition_camera_profiles\([^)]*(yaw|height|lens|steering)/.test(sql),"the camera seed carries no geometry");

const profileRe=/\{\s*"id": "([^"]+)",\s*"family": "([^"]+)",\s*"device": "[^"]*",\s*"width": (\d+),\s*"height": (\d+)/g;
const dims=Object.fromEntries([...ts.matchAll(profileRe)].map(m=>[m[1],[+m[3],+m[4]]]));
ok(Object.keys(dims).length===17,"the mirrored native profile list has 17 entries");
ok(ts.includes(`"commit": "${contract.device_profiles.source.commit}"`)&&ts.includes(`"revision": "${contract.device_profiles.source.revision}"`),"the TS mirror and the contract pin the same profile manifest");
let devices=0;
for(const [fam,ids] of Object.entries(contract.device_profiles.by_family))for(const id of ids){
 ok(dims[id],`${id} exists in the pinned manifest`);
 ok(sql.includes(`(${q(id)},${q(fam)},${dims[id][0]},${dims[id][1]},${q(contract.device_profiles.source.revision)})`),`${id} is seeded at its exact native size`);
 devices++;
}
ok(devices===11&&!Object.values(contract.device_profiles.by_family).flat().includes("mp-layered-desktop"),"eleven device profiles; the legacy layered profile is excluded");
ok(sql.includes(`program='${contract.generation_program}'`),"bindings are fixed to the new generation program");

const digests=[...hist.matchAll(/\('([a-f0-9]{64})'\)/g)].map(m=>m[1]);
ok(digests.length===pin.expected_records&&new Set(digests).size===716,"all 716 pinned archive digests are historical, none repeated");
ok(hist.includes(pin.commit),"the historical digests name the pinned archive commit");
ok(!/approved|retired/i.test(hist.replace(/retirement records/i,"")),"the historical migration changes no approval or retirement state");
console.log(`${n} composition contract checks passed`);
