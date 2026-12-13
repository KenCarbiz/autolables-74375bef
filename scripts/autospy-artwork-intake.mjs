import {readFileSync,lstatSync,realpathSync,existsSync} from "node:fs";
import {resolve,join,relative,sep} from "node:path";
import {createHash} from "node:crypto";
import {inflateSync} from "node:zlib";
import {pathToFileURL} from "node:url";
import {CAMERA_PROFILES} from "../src/lib/autospyDealer/cameraProfiles.ts";

export const PROOF_DIR="artwork/autospy/calibration/chevrolet-v1";
const purposes=Object.keys(CAMERA_PROFILES);
const MAX_BYTES=24*1024*1024;
const MAX_SIDE=4096;
const MIN_WIDTH=1200;
const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
const nonempty=s=>typeof s==="string"&&s.trim().length>0;
const digest=buf=>createHash("sha256").update(buf).digest("hex");
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
export function crc32(bytes){
 let crc=0xffffffff;
 for(const byte of bytes){crc^=byte;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
// Intentionally narrow intake format: single-frame, noninterlaced RGB/RGBA
// PNG. Byte integrity and dimensions do not prove vehicle or camera fidelity.
export function inspectProofPng(bytes,ratio){
 check(bytes.length>=45&&bytes.length<=MAX_BYTES,"PNG file size outside intake bounds");
 check(bytes.subarray(0,8).equals(signature),"PNG signature required");
 let width=0,height=0,channels=0,offset=8,ended=false;
 const idat=[];
 while(offset<bytes.length){
  check(offset+12<=bytes.length,"truncated PNG chunk");
  const len=bytes.readUInt32BE(offset);
  check(len<=MAX_BYTES&&offset+12+len<=bytes.length,"truncated PNG data");
  const type=bytes.toString("ascii",offset+4,offset+8);
  const data=bytes.subarray(offset+8,offset+8+len);
  check(crc32(bytes.subarray(offset+4,offset+8+len))===bytes.readUInt32BE(offset+8+len),"PNG CRC mismatch");
  if(offset===8)check(type==="IHDR","IHDR must be first");
  if(type==="IHDR"){
   check(offset===8&&len===13,"invalid IHDR");
   width=data.readUInt32BE(0);height=data.readUInt32BE(4);
   const [rw,rh]=ratio.split(":").map(Number);
   check(width>=MIN_WIDTH&&width<=MAX_SIDE&&height>0&&height<=MAX_SIDE&&width*rh===height*rw,"wrong proof size or aspect ratio");
   check(data[8]===8&&(data[9]===2||data[9]===6)&&data[10]===0&&data[11]===0&&data[12]===0,"use 8-bit noninterlaced RGB/RGBA PNG");
   channels=data[9]===2?3:4;
  }else if(type==="IDAT"){check(channels>0,"missing IHDR");idat.push(data);}
  else if(type==="IEND"){check(len===0&&offset+12===bytes.length,"invalid PNG end");ended=true;break;}
  else {check(!["acTL","fcTL","fdAT"].includes(type),"animated proofs are not allowed");check(type==="PLTE"||/^[a-z]/.test(type),"unsupported critical PNG chunk");}
  offset+=len+12;
 }
 check(ended&&idat.length>0,"missing PNG image data or end");
 const stride=width*channels+1,expected=stride*height;
 const raw=inflateSync(Buffer.concat(idat),{maxOutputLength:expected});
 check(raw.length===expected,"invalid PNG scanline length");
 for(let y=0;y<height;y++)check(raw[y*stride]<=4,"invalid PNG row filter");
 return {width,height,sha256:digest(bytes)};
}
function safeFile(root,rel){
 const canonical=realpathSync(root);
 const path=resolve(canonical,rel);
 check(relative(canonical,path).split(sep).every(p=>p!==".."&&p!=="."),"unsafe path");
 // Refuse symlinks on every component, even if they point inside the repo.
 let current=canonical;
 for(const part of rel.split("/")){current=join(current,part);check(!lstatSync(current).isSymbolicLink(),"symlink rejected: "+rel);}
 check(lstatSync(path).isFile(),"not a file: "+rel);
 return path;
}
export function auditProofs(root,manifest){
 check(manifest?.schemaVersion===1&&manifest?.oem==="Chevrolet","unknown calibration manifest");
 check(manifest.identity?.year===2026&&manifest.identity?.model==="Silverado 1500"&&manifest.identity?.trim==="LT"&&nonempty(manifest.identity?.color),"unexpected reference identity");
 check(Array.isArray(manifest.proofs)&&manifest.proofs.length===purposes.length,"one proof required per camera purpose");
 const seen=new Set(),hashes=new Set(),results=[];
 for(const purpose of purposes){
  const profile=CAMERA_PROFILES[purpose];
  const rows=manifest.proofs.filter(r=>r.purpose===purpose);
  check(rows.length===1,"duplicate or missing purpose: "+purpose);
  const row=rows[0];
  check(row.profileId===profile.id&&["missing","candidate","reviewed"].includes(row.status),"invalid proof profile or status");
  const file=PROOF_DIR+"/"+purpose+".png";
  check(row.file===file&&!seen.has(file),"unexpected or duplicate proof file");
  seen.add(file);
  if(row.status==="missing"){
   check(!existsSync(resolve(root,file))&&!row.sha256&&!row.review,"unregistered bytes or review: "+purpose);
   results.push({purpose,status:"missing"});continue;
  }
  const path=safeFile(root,file);
  check(lstatSync(path).size<=MAX_BYTES,"proof too large");
  const measured=inspectProofPng(readFileSync(path),profile.canvasRatio);
  check(row.sha256===measured.sha256,"checksum mismatch: "+purpose);
  check(!hashes.has(measured.sha256),"identical bytes reused across camera profiles");hashes.add(measured.sha256);
  if(row.status==="reviewed"){
   const q=row.review;
   check(q&&q.sha256===measured.sha256&&q.profileId===profile.id&&nonempty(q.reviewer)&&nonempty(q.reviewedAt)&&Number.isFinite(Date.parse(q.reviewedAt))&&nonempty(q.identityEvidence)&&nonempty(q.rightsBasis)&&nonempty(q.oemPaintCode)&&q.geometryConfirmed===true&&q.configurationConfirmed===true&&q.rightsCleared===true&&q.noMirroringConfirmed===true,"review evidence incomplete: "+purpose);
  }else check(!row.review,"candidate cannot carry approval");
  results.push({purpose,status:row.status,...measured});
 }
 return {results,reviewed:results.filter(x=>x.status==="reviewed").length,total:purposes.length,releaseEligible:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const root=process.cwd();
  const manifest=JSON.parse(readFileSync(safeFile(root,PROOF_DIR+"/manifest.json"),"utf8"));
  const result=auditProofs(root,manifest);
  console.log(JSON.stringify(result,null,2));
  if(process.argv.includes("--require-reviewed")&&result.reviewed!==result.total)process.exitCode=1;
 }catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=1;}
}
