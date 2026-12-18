import {sampleRank,SILVERADO_SAMPLE_LADDER} from "./sampleRankMoves";
import type {LeadershipVehicle,LeadershipPolicy} from "./marketLeadership";
// Offline fixture: only the Silverado has a complete explicitly synthetic
// price ladder. A single illustrative comparison is never treated as rank #1.
export function sampleLeadershipInventory(vehicles:readonly {stock:string;model:string;trim:string;price:number;low:number;daysInInventory?:number}[]):LeadershipVehicle[]{
 return vehicles.map(v=>{
  const rank=v.stock==="SN7412"&&v.model==="Silverado 1500"&&v.trim==="LT"&&v.price===49995&&v.low===48900?sampleRank(Math.round(v.price*100),SILVERADO_SAMPLE_LADDER):null;
  return {id:v.stock,model:v.model,trim:v.trim,daysInInventory:v.daysInInventory,evidence:rank===null?"unknown":rank.rank===1?(rank.tied?"tie":"win"):"other",...(rank?{rank:{position:rank.rank,total:rank.total,tiedCount:1+SILVERADO_SAMPLE_LADDER.filter(n=>n===Math.round(v.price*100)).length}}:{})};
 });
}
export const defaultSampleLeadershipTargets=():LeadershipPolicy[]=>[{scope:{kind:"inventory"},percent:25,minimum:null}];
