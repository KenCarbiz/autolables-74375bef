import {summarizeExpenses,type Operation,type Reservation} from "./expensesV2.ts";
export type RooftopScope={tenantId:string;rooftopId:string};
export type BudgetRow=RooftopScope & {monthStart:string;limitMicrousd:number;reservedMicrousd:number;enabled:boolean};
export type LedgerRow=RooftopScope & Reservation & {monthStart:string;source:"individual"|"shared"};
export type FinancialAssumption=RooftopScope & {revenueMicrousd:number;subscriptionAllocationMicrousd:number;infrastructureMicrousd:number};
const key=(s:RooftopScope)=>JSON.stringify([s.tenantId,s.rooftopId]);
// Candidate operator projection. Server must authorize platform operators
// before obtaining inputs. No staff-facing data or vendor-confirmed charges.
export function buildFinancialReport(input:{monthStart:string;budgets:readonly BudgetRow[];ledger:readonly LedgerRow[];assumptions:readonly FinancialAssumption[]}){
 if(!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(input.monthStart))throw Error("invalid_month");
 const budgets=new Map<string,BudgetRow>(), assumptions=new Map<string,FinancialAssumption>(), ledger=new Map<string,LedgerRow[]>();
 for(const b of input.budgets){
  if(b.monthStart!==input.monthStart||!b.tenantId.trim()||!b.rooftopId.trim()||budgets.has(key(b))||![b.limitMicrousd,b.reservedMicrousd].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error("invalid_budget");
  budgets.set(key(b),b);
 }
 for(const a of input.assumptions){
  if(!budgets.has(key(a))||assumptions.has(key(a)))throw Error("invalid_assumption_scope");
  assumptions.set(key(a),a);
 }
 for(const l of input.ledger){
  if(l.monthStart!==input.monthStart||!budgets.has(key(l))||!["individual","shared"].includes(l.source))throw Error("invalid_ledger_scope");
  const rows=ledger.get(key(l))??[];rows.push(l);ledger.set(key(l),rows);
 }
 const rows=[...budgets.entries()].map(([k,b])=>{
  const a=assumptions.get(k), entries=ledger.get(k)??[];
  const summary=summarizeExpenses({reservations:entries,budgetMicrousd:b.limitMicrousd,revenueMicrousd:a?.revenueMicrousd??0,subscriptionAllocationMicrousd:a?.subscriptionAllocationMicrousd??0,infrastructureMicrousd:a?.infrastructureMicrousd??0});
  const ledgerMatchesBudget=summary.reservedMicrousd===b.reservedMicrousd;
  return {tenantId:b.tenantId,rooftopId:b.rooftopId,budgetEnabled:b.enabled,budgetMicrousd:b.limitMicrousd,budgetReservedMicrousd:b.reservedMicrousd,ledgerReservedMicrousd:summary.reservedMicrousd,ledgerMatchesBudget,breakdown:summary.breakdown,budgetState:!b.enabled?"disabled":!ledgerMatchesBudget?"discrepancy":summary.budgetState,modeledContributionMicrousd:a&&ledgerMatchesBudget?summary.modeledContributionMicrousd:null,modeledMargin:a&&ledgerMatchesBudget?summary.modeledMargin:null,evidence:"reserved_not_reconciled" as const};
 });
 return {monthStart:input.monthStart,rows,hasDiscrepancies:rows.some(r=>!r.ledgerMatchesBudget)};
}
