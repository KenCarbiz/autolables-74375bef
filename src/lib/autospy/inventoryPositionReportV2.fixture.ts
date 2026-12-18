import type {InventoryPositionInput} from "./inventoryPositionReportV2";
import type {ObservationPrice} from "./contracts";
import type {BuildEvidence} from "./intelligenceV2";
const asOf="2026-12-13T12:00:00Z", observedAt="2026-12-13T09:00:00Z",expiresAt="2026-12-14T12:00:00Z";
export const vin=(i:number)=>"5N1AL0MM0FC"+String(i).padStart(6,"0");
const build={year:2027,make:"INFINITI",model:"QX60",trim:"LUXE",drivetrain:"AWD",powertrain:"gas",body:"SUV",options:["P1"]};
export const price=(cents:number):ObservationPrice=>({currency:"USD",advertisedCents:cents,comparableTotalCents:cents,scenario:"cash",mandatoryChargesOutsideHeadlineCents:0,conditionalDiscountsEmbeddedCents:0,basis:"verified",basisVersion:"fixture",reasons:[],governmentFeesIncluded:false});
export const factory=(v:string):BuildEvidence=>({vin:v,version:"v1",buildCode:"lux-awd",optionCodes:["P1"],optionsComplete:true,verified:true});
export function fixture(n=5):InventoryPositionInput{
 const subject=(i:number,cents:number)=>({subject:{tenantId:"t1",rooftopId:"own",oem:"INFINITI",listingInstanceId:"own-"+i,vin:vin(i),build:{...build},price:price(cents)},stockNumber:"S"+i,priceObservedAt:observedAt,factory:factory(vin(i)),msrpCents:6000000});
 const selectedDealers=Array.from({length:n},(_,i)=>({rooftopId:"dealer-"+i,oem:"INFINITI",status:"fresh" as const}));
 const competitors=selectedDealers.map((d,i)=>({evidence:{evidenceId:"e-"+i,rooftopId:d.rooftopId,listingInstanceId:"r-"+i,vin:vin(100+i),build:{...build},price:price(5000000+i*100000),observedAt},factory:factory(vin(100+i)),msrpCents:6000000,availability:"active" as const,expiresAt}));
 return {tenantId:"t1",rooftopId:"own",oem:"INFINITI",asOf,maxObservationAgeMs:86400000,selectedDealers,competitors,subjects:[subject(1,5200000),subject(2,5000000),subject(3,4900000)]};
}
