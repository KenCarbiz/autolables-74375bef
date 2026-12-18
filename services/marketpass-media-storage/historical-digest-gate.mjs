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

// A parentless record is a clean root only with its own server-side attestation, never by an empty parent list:
// a provider generation carries a provider receipt digest that the server's receipts bind to this very node; an
// owner-supplied reference carries its registry id and a registry digest equal to the node itself and pinned in the
// registry. trust = {registry: Set|array of digests, receipts: Map receipt -> result digest} comes from the server;
// without it nothing is attested.
// Same rule as lineage.py _root_attested.
const has=(set,d)=>set instanceof Set?set.has(d):Array.isArray(set)&&set.includes(d);
const boundTo=(receipts,r)=>receipts instanceof Map?receipts.get(r):undefined;
export function rootAttested(record,digest,trust){
 if(!record||typeof record!=="object"||!trust||typeof trust!=="object")return false;
 if(record.origin==="original-provider-generation")return sha(record.providerReceiptSha256)&&boundTo(trust.receipts,record.providerReceiptSha256)===digest;
 if(record.origin==="owner-supplied-reference")return typeof record.registryId==="string"&&record.registryId.length>0&&record.registrySha256===digest&&has(trust.registry,digest);
 return false;
}

// Transitive exclusion: an artifact is refused when any ancestor, at any depth, is historical.
// parentsOf(digest) returns the digests it was derived from, or null when the record is unknown.
// An unknown record, a malformed digest, a cycle, a chain deeper than maxDepth or a parentless node without a root
// attestation (opts.rootAttested(digest) === true) is refused, never assumed clean.
export function lineageReachesHistorical(gate,roots,parentsOf,opts={}){
 const refuse=reason=>Object.freeze({clean:false,reason});
 const {maxDepth=64,rootAttested:attested=null}=typeof opts==="number"?{maxDepth:opts}:(opts??{});
 if(!gate||gate.ok!==true||typeof gate.isHistorical!=="function")return refuse("historical-gate");
 if(!Array.isArray(roots)||roots.length===0||typeof parentsOf!=="function")return refuse("lineage-input");
 const seen=new Set();
 const walk=(d,depth,path)=>{
  if(!sha(d))return "malformed-digest";
  if(gate.isHistorical(d))return "lineage-reaches-historical-artwork";
  if(path.has(d))return "lineage-cycle";
  if(seen.has(d))return null;
  if(depth>maxDepth)return "lineage-too-deep";
  const ps=parentsOf(d);
  if(!Array.isArray(ps))return "lineage-record-missing";
  if(ps.length===0&&!(typeof attested==="function"&&attested(d)===true))return "lineage-not-recorded";
  seen.add(d);
  path.add(d);
  for(const p of ps){const r=walk(p,depth+1,path);if(r)return r}
  path.delete(d);
  return null;
 };
 for(const r of roots){const why=walk(r,0,new Set());if(why)return refuse(why)}
 return Object.freeze({clean:true});
}

// Builds a parent lookup from the server's ancestry rows (mp_generation_lineage_ancestry: child_sha, parent_sha).
// A digest with no edge has no recorded parents ([]); it is clean only with a root attestation from `records`.
export const ANCESTRY_SQL="SELECT child_sha,parent_sha FROM public.mp_generation_lineage_ancestry($1::text[])";
export function lineageFromAncestry(rows,records={},trust=null){
 const parents=new Map();
 for(const r of Array.isArray(rows)?rows:[]){
  if(!sha(r?.child_sha)||!sha(r?.parent_sha))continue;
  if(!parents.has(r.child_sha))parents.set(r.child_sha,[]);
  parents.get(r.child_sha).push(r.parent_sha);
 }
 return Object.freeze({parentsOf:d=>parents.get(d)??(Object.hasOwn(records,d)?[]:null),
  rootAttested:d=>Object.hasOwn(records,d)&&rootAttested(records[d],d,trust)});
}

// Builds the worker's lineage gate from the server: the verified historical gate, the ancestry rows read with
// ANCESTRY_SQL, the root records and the trusted registry digests and provider receipts.
export function buildLineageGate({gate,ancestryRows,records,registry,receipts}){
 if(!gate||gate.ok!==true)throw Error("historical gate");
 if(!(registry instanceof Set||Array.isArray(registry))||!(receipts instanceof Map))throw Error("registry and receipts are required");
 const l=lineageFromAncestry(ancestryRows,records??{},{registry,receipts});
 return Object.freeze({gate,parentsOf:l.parentsOf,rootAttested:l.rootAttested});
}

// The lineage gate a server worker is built with. It holds no ancestry of its own: its parentsOf knows no digest, so
// it refuses everything unattested. Before each dispatch the worker calls refresh(roots, read), which reads that job's
// ancestry with ANCESTRY_SQL through the worker's own service-role executor and returns a new, immutable lookup
// {parentsOf, rootAttested} built from those rows alone; the worker checks the job against the returned lookup, so
// concurrent jobs never see each other's ancestry. The roots go as a PostgreSQL array literal, which a bound text[]
// parameter accepts from any driver.
export function createServerLineageGate({gate,records,registry,receipts}){
 const empty=buildLineageGate({gate,ancestryRows:[],records,registry,receipts});
 return Object.freeze({gate,ancestry:"server",parentsOf:empty.parentsOf,rootAttested:empty.rootAttested,
  async refresh(roots,read){
   if(!Array.isArray(roots)||!roots.length||!roots.every(sha)||typeof read!=="function")throw Error("ancestry roots and a reader are required");
   const rows=await read(ANCESTRY_SQL,["{"+roots.join(",")+"}"]);
   if(!Array.isArray(rows))throw Error("ancestry read returned no rows array");
   const l=buildLineageGate({gate,ancestryRows:rows,records,registry,receipts});
   return Object.freeze({parentsOf:l.parentsOf,rootAttested:l.rootAttested,rows:rows.length});
  }});
}
