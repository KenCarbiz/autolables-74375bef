import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {deflateSync} from "node:zlib";
import {createHash} from "node:crypto";
import {auditProofs,inspectProofPng,crc32,PROOF_DIR} from "./autospy-artwork-intake.mjs";
const manifest=()=>({"schemaVersion":1,"oem":"Chevrolet","identity":{"year":2026,"model":"Silverado 1500","trim":"LT","color":"Silver (OEM paint code pending verification)"},"proofs":[{"purpose":"inventory","profileId":"inventory-front-right-v1","file":"artwork/autospy/calibration/chevrolet-v1/inventory.png","status":"missing"},{"purpose":"morning","profileId":"morning-front-left-v1","file":"artwork/autospy/calibration/chevrolet-v1/morning.png","status":"missing"},{"purpose":"vin","profileId":"vin-head-on-v1","file":"artwork/autospy/calibration/chevrolet-v1/vin.png","status":"missing"}]});
const chunk=(name,data)=>{
 const type=Buffer.from(name),out=Buffer.alloc(12+data.length);
 out.writeUInt32BE(data.length);type.copy(out,4);data.copy(out,8);
 out.writeUInt32BE(crc32(Buffer.concat([type,data])),8+data.length);return out;
};
function png(w,h,color=0){
 const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=2;
 const row=Buffer.alloc(w*3+1,color);row[0]=0;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",hdr),chunk("IDAT",deflateSync(Buffer.concat(Array.from({length:h},()=>row)))),chunk("IEND",Buffer.alloc(0))]);
}
function workspace(t){const root=mkdtempSync(join(tmpdir(),"autospy-proof-"));mkdirSync(join(root,PROOF_DIR),{recursive:true});t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
function add(root,m,i,bytes){const row=m.proofs[i];writeFileSync(join(root,row.file),bytes);row.status="candidate";row.sha256=createHash("sha256").update(bytes).digest("hex");return row;}
test("missing proofs remain an explicit release hold",t=>{const root=workspace(t);const result=auditProofs(root,manifest());assert.equal(result.reviewed,0);assert.equal(result.releaseEligible,false);});
test("candidate bytes, dimensions and checksum are checked without automatic approval",t=>{const root=workspace(t),m=manifest();add(root,m,0,png(1200,900));add(root,m,1,png(1200,600,5));add(root,m,2,png(1200,900,10));const r=auditProofs(root,m);assert.equal(r.results.length,3);assert.equal(r.reviewed,0);assert.equal(r.releaseEligible,false);m.proofs[0].sha256="wrong";assert.throws(()=>auditProofs(root,m),/checksum/);});
test("reject wrong dimensions, truncated or corrupt bytes and duplicate camera proofs",t=>{const root=workspace(t),m=manifest();assert.throws(()=>inspectProofPng(png(1200,600),"4:3"),/aspect/);const broken=png(1200,900);broken[broken.length-1]^=1;assert.throws(()=>inspectProofPng(broken,"4:3"),/CRC/);const same=png(1200,900);add(root,m,0,same);add(root,m,2,same);assert.throws(()=>auditProofs(root,m),/identical bytes/);});
test("review must bind exact proof bytes, identity, paint and rights evidence",t=>{const root=workspace(t),m=manifest();const row=add(root,m,0,png(1200,900));row.status="reviewed";assert.throws(()=>auditProofs(root,m),/review evidence/);row.review={sha256:row.sha256,profileId:row.profileId,reviewer:"Synthetic test reviewer",reviewedAt:"2026-12-13T00:00:00Z",identityEvidence:"Synthetic test only",rightsBasis:"Synthetic test only",oemPaintCode:"test",geometryConfirmed:true,configurationConfirmed:true,rightsCleared:true,noMirroringConfirmed:true};assert.equal(auditProofs(root,m).reviewed,1);row.review.sha256="other";assert.throws(()=>auditProofs(root,m),/review evidence/);});
test("unregistered files, symlinks and unrecognized paths rejected",t=>{const root=workspace(t),m=manifest();const row=m.proofs[0];writeFileSync(join(root,row.file),png(1200,900));assert.throws(()=>auditProofs(root,m),/unregistered bytes/);row.file="../escape.png";assert.throws(()=>auditProofs(root,m),/unexpected/);row.file=PROOF_DIR+"/inventory.png";rmSync(join(root,row.file));const target=join(root,"outside.png");writeFileSync(target,png(1200,900));symlinkSync(target,join(root,row.file));row.status="candidate";row.sha256=createHash("sha256").update(png(1200,900)).digest("hex");assert.throws(()=>auditProofs(root,m),/symlink/);});
