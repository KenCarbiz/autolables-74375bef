// Read-only independent historical exclusion consistency tests. No images,
// provider calls, database writes, or live credentials are used.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync,existsSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const pin=JSON.parse(read("./artwork-repository-pin.json"));
const sourceSql=read("../../supabase/migrations/20261211105450_marketpass_historical_artwork.sql");
const setSha="63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86";
const expectedManifest="d834862b5547f037cbfa046bd56b12c74397b93de985de7770dfe70f8b57cea0";
const expectedSource="48be5ade1ee711666b77e89a953b2ec308f1454a";
const rawDigests=[...sourceSql.matchAll(/\('([a-f0-9]{64})'\)/g)].map(m=>m[1]);
function checkDigests(digests){
 assert.equal(digests.length,716,"complete historical record count");
 assert.equal(new Set(digests).size,716,"no duplicate digest");
 assert.ok(digests.every(d=>typeof d==="string"&&/^[a-f0-9]{64}$/.test(d)),"valid SHA-256 digests");
 assert.equal(hash([...digests].sort().join("\n")),setSha,"historical set drift");
}
test("private historical source remains pinned and never production eligible",()=>{
 assert.equal(pin.repository,"KenCarbiz/marketpass-artwork");assert.equal(pin.commit,expectedSource);
 assert.equal(pin.manifest_path,"manifests/originals.json");assert.equal(pin.manifest_sha256,expectedManifest);
 assert.equal(pin.expected_records,716);assert.equal(pin.approved,0);assert.equal(pin.production_eligible,0);
});
test("legacy historical SQL has the exact independently verified 716-digest set",()=>checkDigests(rawDigests));
test("missing, duplicated or altered historical digest refuses",()=>{
 assert.throws(()=>checkDigests(rawDigests.slice(1)),/complete historical/);
 assert.throws(()=>checkDigests([...rawDigests.slice(1),rawDigests[1]]),/duplicate/);
 const wrong="0".repeat(64);assert.ok(!rawDigests.includes(wrong));
 assert.throws(()=>checkDigests([wrong,...rawDigests.slice(1)]),/historical set drift/);
});
const lifecycle=new URL("../../supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql",import.meta.url);
test("new lifecycle uses the same manifest and digest-set pins",()=>{
 assert.ok(existsSync(lifecycle),"combined candidate requires the lifecycle migration");
 const sql=readFileSync(lifecycle,"utf8");assert.ok(sql.includes(expectedManifest));assert.ok(sql.includes(setSha));
 assert.match(sql,/exclusion_record_count\s*=\s*716/);
});
const manifestPath=process.env.MARKETPASS_HISTORICAL_MANIFEST;
test("actual private manifest byte and digest-set proof",{skip:!manifestPath?"private manifest not mounted in CI":false},()=>{
 const bytes=readFileSync(manifestPath);assert.equal(hash(bytes),expectedManifest);
 const doc=JSON.parse(bytes.toString("utf8"));assert.equal(doc.record_count,716);
 checkDigests(doc.records.map(r=>r.sha256));
});
