import {parseGenerationEvidence} from "./generationEvidence";

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const kinds=["oem-background-master","vehicle-master","vehicle-layer","native-composition","delivery-rendition"] as const;
type Kind=typeof kinds[number];

/** Display only. Library usability is not proof of VIN delivery, rooftop permission or approval to release. */
export function parseInfinitiGenerationReview(raw:unknown){
 if(!parseGenerationEvidence(raw)||!object(raw)||!Array.isArray(raw.library)||!Array.isArray(raw.oemCoverage))return null;
 const seen=new Set<string>();
 const byKind=kinds.map(kind=>({kind,reported:0,approvedUsable:0}));
 for(const item of raw.library){
  if(!object(item)||typeof item.id!=="string"||!item.id||seen.has(item.id))return null;
  seen.add(item.id);
  if(typeof item.oem!=="string"||!item.oem||typeof item.destination!=="string"||!item.destination)return null;
  if(item.oem!=="infiniti"||item.destination!=="marketpass")continue;
  const entry=byKind.find(row=>row.kind===item.kind);
  if(!entry)return null;
  entry.reported++;
  if(item.state==="approved"&&item.usable===true)entry.approvedUsable++;
 }
 const oems=raw.oemCoverage.filter(item=>object(item)&&item.oem==="infiniti");
 if(oems.length!==1)return null;
 const oem=oems[0];
 if(!object(oem)||!Array.isArray(oem.catalogs)||!Array.isArray(oem.configurations))return null;
 return {byKind,allDestinationConfigurationCount:oem.configurations.length,
  allDestinationPinnedCatalogCount:oem.catalogs.filter(c=>object(c)&&c.status==="pinned").length,
  deliveryCoverage:null,standing:"reported-library-observation-only" as const};
}
export type InfinitiGenerationReview=NonNullable<ReturnType<typeof parseInfinitiGenerationReview>>;
