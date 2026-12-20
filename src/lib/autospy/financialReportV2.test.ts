import {describe,it,expect} from "vitest";
import {buildFinancialReport,type BudgetRow,type LedgerRow,type FinancialAssumption} from "./financialReportV2";
const monthStart="2026-12-01";
const scope={tenantId:"tenant-a",rooftopId:"store-1"};
const other={tenantId:"tenant-b",rooftopId:"store-1"};
const budgets:BudgetRow[]=[{...scope,monthStart,limitMicrousd:1000000,reservedMicrousd:800000,enabled:true},{...other,monthStart,limitMicrousd:1000000,reservedMicrousd:200000,enabled:true}];
const ledger:LedgerRow[]=[{...scope,monthStart,requestId:"shared-1",operation:"inventory_page",reservedMicrousd:500000,source:"shared"},{...scope,monthStart,requestId:"decode-1",operation:"enhanced_decode",reservedMicrousd:300000,source:"individual"},{...other,monthStart,requestId:"shared-1",operation:"inventory_page",reservedMicrousd:200000,source:"shared"}];
const assumptions:FinancialAssumption[]=[{...scope,revenueMicrousd:599000000,subscriptionAllocationMicrousd:30000000,infrastructureMicrousd:15000000}];
describe("operator financial projection",()=>{
 it("separates identical rooftop identifiers across tenants and permits shared request IDs across scopes",()=>{
  const report=buildFinancialReport({monthStart,budgets,ledger,assumptions});
  expect(report.hasDiscrepancies).toBe(false);
  expect(report.rows.map(r=>r.ledgerReservedMicrousd)).toEqual([800000,200000]);
  expect(report.rows[0].budgetState).toBe("warning");
  expect(report.rows[0].modeledContributionMicrousd).toBe(553200000);
  expect(report.rows[1].modeledMargin).toBeNull();
  expect(report.rows[0].evidence).toBe("reserved_not_reconciled");
 });
 it("suppresses contribution when the ledger and budget disagree",()=>{
  const report=buildFinancialReport({monthStart,budgets,ledger:ledger.slice(1),assumptions});
  expect(report.hasDiscrepancies).toBe(true);
  expect(report.rows[0].budgetState).toBe("discrepancy");
  expect(report.rows[0].modeledMargin).toBeNull();
  expect(report.rows[0].modeledContributionMicrousd).toBeNull();
 });
 it("rejects unknown scope, wrong month and duplicate ledger entries",()=>{
  for(const rows of [[...ledger,{...ledger[0],tenantId:"unknown"}],[...ledger,{...ledger[0],monthStart:"2026-11-01"}],[...ledger,ledger[0]]]) expect(()=>buildFinancialReport({monthStart,budgets,ledger:rows,assumptions})).toThrow();
  expect(()=>buildFinancialReport({monthStart,budgets:[...budgets,budgets[0]],ledger,assumptions})).toThrow();
  expect(()=>buildFinancialReport({monthStart,budgets,ledger,assumptions:[...assumptions,assumptions[0]]})).toThrow();
 });
 it("marks disabled budgets and rejects non-calendar month starts",()=>{
  const report=buildFinancialReport({monthStart,budgets:[{...budgets[0],enabled:false},budgets[1]],ledger,assumptions});
  expect(report.rows[0].budgetState).toBe("disabled");
  expect(()=>buildFinancialReport({monthStart:"2026-12-02",budgets,ledger,assumptions})).toThrow();
 });
});
