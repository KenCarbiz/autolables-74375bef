// Synthetic lineage gate for tests only: a pinned one-record historical manifest, every lineage digest a parentless
// root and every root attested. Nothing here is evidence.
import {createHash} from "node:crypto";
import {loadHistoricalDigests} from "./historical-digest-gate.mjs";

const sh=b=>createHash("sha256").update(b).digest("hex");
export function syntheticHistoricalGate(digests=[sh("synthetic-historical-record")]){
 const bytes=new TextEncoder().encode(JSON.stringify({record_count:digests.length,records:digests.map(d=>({sha256:d}))}));
 return loadHistoricalDigests(bytes,{schema:"mp-artwork-repository-pin-v1",manifest_sha256:sh(bytes),expected_records:digests.length});
}
export function syntheticLineageGate({digests,parentsOf=()=>[],rootAttested=()=>true}={}){
 return Object.freeze({gate:syntheticHistoricalGate(digests),parentsOf,rootAttested});
}
