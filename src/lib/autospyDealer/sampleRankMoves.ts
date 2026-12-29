// Local prototype only. Integer cents; no provider admission, persistence or price writes.
export type SampleRankGuardrails={minimumCents:number;maximumReductionCents:number};
export type RankIntent="first"|"next";
const valid=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=1_000_000_000;
export function sampleRank(price:number,competitors:readonly number[]){
 if(!valid(price)||!competitors.length||competitors.length>10||!competitors.every(valid))return null;
 return {rank:1+competitors.filter(n=>n<price).length,total:competitors.length+1,tied:competitors.some(n=>n===price)};
}
export function sampleGuardrailAllows(original:number,proposed:number,policy:SampleRankGuardrails){
 return valid(original)&&valid(proposed)&&valid(policy.minimumCents)&&Number.isSafeInteger(policy.maximumReductionCents)&&policy.maximumReductionCents>=0&&proposed>=policy.minimumCents&&original-proposed<=policy.maximumReductionCents;
}
export function proposeSampleRankMove(input:{originalCents:number;proposedCents:number;competitorCents:readonly number[];advantageCents:number;policy:SampleRankGuardrails;intent:RankIntent}){
 const {originalCents,proposedCents,competitorCents,advantageCents,policy,intent}=input;
 const current=sampleRank(proposedCents,competitorCents);
 if(!current||!valid(originalCents)||!valid(advantageCents)||!["first","next"].includes(intent))return {state:"unavailable" as const};
 const lower=competitorCents.filter(n=>n<proposedCents);
 const threshold=intent==="first"?Math.min(...competitorCents):lower.length?Math.max(...lower):null;
 if(threshold===null||(intent==="first"&&current.rank===1&&!current.tied))return {state:"already-there" as const};
 // A tied rung may represent multiple competitors. Show the real projected
 // rank rather than pretending every click changes exactly one rank number.
 // Never raise the price or make a recommendation above the original price.
 const candidate=Math.min(originalCents,threshold-advantageCents);
 if(!valid(candidate)||candidate>=proposedCents)return {state:"unavailable" as const};
 const projected=sampleRank(candidate,competitorCents);
 if(!projected||(intent==="first"&&(projected.rank!==1||projected.tied))||(intent==="next"&&projected.rank>=current.rank))return {state:"unavailable" as const};
 if(!sampleGuardrailAllows(originalCents,candidate,policy))return {state:"blocked" as const,candidateCents:candidate};
 return {state:"ready" as const,priceCents:candidate,reductionCents:originalCents-candidate,projected};
}
// Deliberately synthetic ladder from the owner's Silverado design mockup.
// No competitor VINs, actual dealerships or observation times are asserted.
// All other sample vehicles lack a sufficiently specified ladder.
export const SILVERADO_SAMPLE_LADDER=Object.freeze([4_890_000,4_945_000,5_049_000,5_099_500,5_190_000]);
export const SILVERADO_SAMPLE_GUARDRAILS=Object.freeze({minimumCents:4_799_500,maximumReductionCents:150_000});
