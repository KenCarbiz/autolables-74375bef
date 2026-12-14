// Server-only. Builds the set of historical artwork digests that may never be
// delivered, bound or used as a fallback. The manifest is trusted only when its
// bytes hash to the pinned SHA-256 and its record count matches the pin, so a
// truncated or substituted manifest cannot shrink the refusal set.
import {createHash} from "node:crypto";

const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);

export function loadHistoricalDigests(manifestBytes,pin){
 const refuse=reason=>Object.freeze({ok:false,reason});
 if(!(manifestBytes instanceof Uint8Array))return refuse("manifest-bytes");
 if(!pin||pin.schema!=="mp-artwork-repository-pin-v1"||!sha(pin.manifest_sha256)||!Number.isSafeInteger(pin.expected_records)||pin.expected_records<1)return refuse("pin");
 if(createHash("sha256").update(manifestBytes).digest("hex")!==pin.manifest_sha256)return refuse("manifest-digest");
 let m;
 try{m=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(manifestBytes))}catch{return refuse("manifest-parse")}
 if(!m||!Array.isArray(m.records)||m.records.length!==pin.expected_records||m.record_count!==pin.expected_records)return refuse("record-count");
 const set=new Set();
 for(const r of m.records){
  if(!r||!sha(r.sha256)||set.has(r.sha256))return refuse("record");
  set.add(r.sha256);
 }
 return Object.freeze({ok:true,size:set.size,manifestSha256:pin.manifest_sha256,isHistorical:d=>set.has(d)});
}
