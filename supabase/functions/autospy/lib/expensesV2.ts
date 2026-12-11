// GENERATED — do not edit.
// Mirror of src/lib/autospy/expensesV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
// Offline financial projection; amounts are integer micro-USD.
// Reservations are not vendor-confirmed charges. No data access or UI authorization here.
export type Operation = "inventory_page" | "enhanced_decode" | "listing_check";
export type Reservation = {requestId:string; operation:Operation; reservedMicrousd:number};
const operations: readonly Operation[] = ["inventory_page","enhanced_decode","listing_check"];
const nonnegative = (v:number) => Number.isSafeInteger(v) && v>=0;
const add = (a:number,b:number) => { const n=a+b; if(!nonnegative(n)) throw new Error("money_overflow"); return n; };
export function summarizeExpenses(input:{
  reservations: readonly Reservation[];
  budgetMicrousd:number;
  subscriptionAllocationMicrousd:number;
  infrastructureMicrousd:number;
  revenueMicrousd:number;
}) {
  const {reservations,budgetMicrousd,subscriptionAllocationMicrousd,infrastructureMicrousd,revenueMicrousd}=input;
  if(![budgetMicrousd,subscriptionAllocationMicrousd,infrastructureMicrousd,revenueMicrousd].every(nonnegative)) throw new Error("invalid_money");
  const breakdown: Record<Operation,{count:number;reservedMicrousd:number}> = {
    inventory_page:{count:0,reservedMicrousd:0}, enhanced_decode:{count:0,reservedMicrousd:0}, listing_check:{count:0,reservedMicrousd:0}
  };
  const seen=new Set<string>();
  let total=0;
  for(const row of reservations){
    if(!row.requestId.trim() || seen.has(row.requestId) || !operations.includes(row.operation) || !nonnegative(row.reservedMicrousd) || row.reservedMicrousd===0) throw new Error("invalid_reservation");
    seen.add(row.requestId);
    const item=breakdown[row.operation]; item.count++; item.reservedMicrousd=add(item.reservedMicrousd,row.reservedMicrousd);
    total=add(total,row.reservedMicrousd);
  }
  const modeledDirectExpenseMicrousd=add(add(total,subscriptionAllocationMicrousd),infrastructureMicrousd);
  return {breakdown,reservedMicrousd:total,remainingMicrousd:Math.max(0,budgetMicrousd-total),
    budgetState:total>=budgetMicrousd?"exhausted":total>=budgetMicrousd*0.8?"warning":"within_limit",
    modeledDirectExpenseMicrousd,modeledContributionMicrousd:revenueMicrousd-modeledDirectExpenseMicrousd,
    modeledMargin:revenueMicrousd===0?null:(revenueMicrousd-modeledDirectExpenseMicrousd)/revenueMicrousd,
    evidence:"reserved_not_reconciled" as const};
}
