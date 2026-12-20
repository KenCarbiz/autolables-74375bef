import {describe,it,expect} from "vitest";
import {summarizeExpenses} from "./expensesV2";
const baseline={reservations:[{requestId:"a",operation:"listing_check" as const,reservedMicrousd:2000},{requestId:"b",operation:"enhanced_decode" as const,reservedMicrousd:80000}],budgetMicrousd:200000000,subscriptionAllocationMicrousd:29960000,infrastructureMicrousd:15000000,revenueMicrousd:995000000};
describe("V2 expense reporting",()=>{
 it("preserves fractional cents and distinguishes reservations from settled charges",()=>{
  const r=summarizeExpenses(baseline);
  expect(r.reservedMicrousd).toBe(82000);
  expect(r.modeledDirectExpenseMicrousd).toBe(45042000);
  expect(r.evidence).toBe("reserved_not_reconciled");
  expect(r.breakdown.listing_check.count).toBe(1);
 });
 it("rejects duplicate requests and invalid costs",()=>{
  expect(()=>summarizeExpenses({...baseline,reservations:[baseline.reservations[0],baseline.reservations[0]]})).toThrow();
  expect(()=>summarizeExpenses({...baseline,budgetMicrousd:-1})).toThrow();
  expect(()=>summarizeExpenses({...baseline,reservations:[{...baseline.reservations[0],reservedMicrousd:0}]})).toThrow();
 });
 it("warns at 80 percent and never returns negative remaining budget",()=>{
  expect(summarizeExpenses({...baseline,budgetMicrousd:100000}).budgetState).toBe("warning");
  const r=summarizeExpenses({...baseline,budgetMicrousd:1000});
  expect(r.budgetState).toBe("exhausted");expect(r.remainingMicrousd).toBe(0);
 });
 it("does not invent margin for zero revenue",()=>{
  expect(summarizeExpenses({...baseline,revenueMicrousd:0}).modeledMargin).toBeNull();
 });
});
