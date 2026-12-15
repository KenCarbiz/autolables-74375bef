// Narrow display projection of Claude's v1 Super Admin RPC. No authorization
// decisions depend on this parser. Unvalidated fields are not exposed.
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const text=(x:unknown):x is string=>typeof x==="string"&&x.length>0&&x.length<=2048;
const count=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
const states=["queued","leased","dispatched","succeeded","failed","cancelled"] as const;
export function parseGenerationEvidence(raw:unknown){
 if(!obj(raw)||raw.schema!=="mp-admin-generation-projection-v1"||raw.version!=="v1"||raw.readOnly!==true||!text(raw.generatedAt)||!Number.isFinite(Date.parse(raw.generatedAt)))return null;
 const {control,cameras,oemCoverage,backgroundMasters,library,jobs,spend,missingArtwork,releaseBlockers}=raw;
 if(!obj(control)||!text(control.mode)||typeof control.emergencyStop!=="boolean"||typeof control.exclusionsImported!=="boolean"||typeof control.realProviderLocked!=="boolean")return null;
 if(!Array.isArray(cameras)||!Array.isArray(oemCoverage)||!Array.isArray(backgroundMasters)||!Array.isArray(library)||!obj(jobs)||!obj(jobs.byState)||!Array.isArray(jobs.recent)||!obj(spend)||!Array.isArray(spend.budgets)||!Array.isArray(spend.authorizations)||!Array.isArray(spend.reconciledCharges)||!Array.isArray(missingArtwork)||!Array.isArray(releaseBlockers))return null;
 if(!cameras.every(x=>obj(x)&&text(x.profile)&&typeof x.ready==="boolean")||!oemCoverage.every(x=>obj(x)&&text(x.oem)&&Array.isArray(x.catalogs)&&x.catalogs.every((c:unknown)=>obj(c)&&(c.status==="pinned"||c.status==="revoked"))&&Array.isArray(x.configurations)))return null;
 if(!backgroundMasters.every(x=>obj(x)&&["pending","approved","withdrawn"].includes(String(x.status)))||!library.every(x=>obj(x)&&text(x.id)&&["registered","verified","approved","retired"].includes(String(x.state))&&typeof x.usable==="boolean"))return null;
 if(!Object.entries(jobs.byState).every(([k,n])=>(states as readonly string[]).includes(k)&&count(n)))return null;
 if(!spend.budgets.every(x=>obj(x)&&text(x.periodStart)&&count(x.reservedCents)&&count(x.settledCents)&&count(x.capCents)&&typeof x.frozen==="boolean"))return null;
 if(!missingArtwork.every(x=>obj(x)&&text(x.oem)&&text(x.model)&&count(x.modelYear)&&count(x.missingSlots))||!releaseBlockers.every(x=>obj(x)&&text(x.id)&&typeof x.detail==="string"&&x.detail.length<=2048))return null;
 return {asOf:raw.generatedAt,mode:control.mode,emergencyStop:control.emergencyStop,providerLocked:control.realProviderLocked,exclusionsImported:control.exclusionsImported,
  cameras:cameras.map(x=>({profile:x.profile as string,ready:x.ready as boolean})),
  oems:oemCoverage.map(x=>({oem:x.oem as string,pinnedCatalogs:x.catalogs.filter((c:{status:string})=>c.status==="pinned").length,configurations:x.configurations.length})),
  backgrounds:backgroundMasters.filter(x=>x.status==="approved").length,libraryRecords:library.length,usableLibraryRecords:library.filter(x=>x.usable===true).length,
  jobs:states.map(state=>({state,count:(jobs.byState as Record<string,number>)[state]??0})),
  budgets:spend.budgets.map(x=>({period:x.periodStart as string,cap:x.capCents as number,reserved:x.reservedCents as number,settled:x.settledCents as number,frozen:x.frozen as boolean})),
  missing:missingArtwork.map(x=>({oem:x.oem as string,model:x.model as string,year:x.modelYear as number,slots:x.missingSlots as number})),
  blockers:releaseBlockers.map(x=>({id:x.id as string,detail:x.detail as string}))};
}
export type GenerationEvidence=NonNullable<ReturnType<typeof parseGenerationEvidence>>;
