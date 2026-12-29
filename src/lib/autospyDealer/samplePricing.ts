// Pure local worksheet calculations; never publishes or writes a dealer price.
export const MAX_SAMPLE_PRICE=10_000_000;
export function parseSamplePrice(raw:string):number|null{
 const s=raw.trim();
 if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(s))return null;
 const value=Number(s);
 return Number.isFinite(value)&&value>0&&value<=MAX_SAMPLE_PRICE?Math.round(value*100)/100:null;
}
export function samplePricePosition(proposed:number,comparison:number){
 if(!Number.isFinite(proposed)||!Number.isFinite(comparison)||proposed<=0||comparison<=0||proposed>MAX_SAMPLE_PRICE||comparison>MAX_SAMPLE_PRICE)return null;
 const delta=Math.round((proposed-comparison)*100)/100;
 return {delta,label:delta===0?"Tied":delta<0?"Below comparison":"Above comparison"};
}
export function adjustSamplePrice(raw:string,delta:number):string|null{
 const price=parseSamplePrice(raw);
 if(price===null||!Number.isFinite(delta))return null;
 const next=Math.round((price+delta)*100)/100;
 return next>0&&next<=MAX_SAMPLE_PRICE?String(next):null;
}
