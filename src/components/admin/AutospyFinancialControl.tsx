import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAutospyCall } from "@/hooks/useAutospyCapabilities";
import { buildFinancialReport, type BudgetRow, type LedgerRow } from "@/lib/autospy/financialReportV2";

const currentMonth=()=>new Date().toISOString().slice(0,7);
const usd=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:6}).format(n/1_000_000);
type Snapshot={monthStart:string;evidence:"reserved_not_reconciled";budgets:BudgetRow[];ledger:LedgerRow[]};

export default function AutospyFinancialControl(){
 const call=useAutospyCall();
 const [month,setMonth]=useState(currentMonth);
 const query=useQuery({queryKey:["autospy","operator_financial_snapshot",month],queryFn:async()=>{
  const result=await call<{snapshot:Snapshot}>("operator_financial_snapshot",{monthStart:month+"-01"});
  const s=result.snapshot;
  if(s?.evidence!=="reserved_not_reconciled"||s.monthStart!==month+"-01")throw Error("invalid_snapshot");
  return buildFinancialReport({monthStart:s.monthStart,budgets:s.budgets,ledger:s.ledger,assumptions:[]});
 },enabled:/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&month<=currentMonth(),retry:false});
 const rows=query.data?.rows??[];
 return <section className="rounded-xl border border-adm-border bg-adm-surface p-5" aria-label="AutoSpy financial control center">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-[18px] font-bold">Financial Control Center</h2><p className="text-[13px] text-adm-muted">Recorded reservations, not vendor-confirmed expenses. Reporting month uses UTC.</p></div>
   <label className="flex items-center gap-2 text-sm">Month <input aria-label="Financial reporting month" type="month" max={currentMonth()} value={month} onChange={e=>setMonth(e.target.value)} className="rounded-lg border border-adm-border bg-adm-surface p-2"/></label>
  </div>
  {query.isLoading&&<p role="status" className="mt-4 text-adm-muted">Loading financial records…</p>}
  {query.isError&&<div role="alert" className="mt-4 rounded-lg border border-adm-border p-3">Financial records unavailable. No estimate has been substituted. <button className="underline" onClick={()=>query.refetch()}>Retry</button></div>}
  {query.data&&<>
   <div className="mt-4 grid gap-3 md:grid-cols-3">
    {[["Configured rooftop budgets",String(rows.length)],["Recorded reservations",usd(rows.reduce((n,r)=>n+r.ledgerReservedMicrousd,0))],["Accounting discrepancies",String(rows.filter(r=>!r.ledgerMatchesBudget).length)]].map(([label,value])=><div key={label} className="rounded-lg border border-adm-border p-4"><p className="text-sm text-adm-muted">{label}</p><p className="mt-1 text-xl font-bold">{value}</p></div>)}
   </div>
   {query.data.hasDiscrepancies&&<p role="alert" className="mt-3 rounded-lg border border-amber-600 p-3 text-sm">Budget and ledger balances disagree. Review before using these records for financial decisions.</p>}
   <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="border-b border-adm-border text-adm-muted"><tr>{["Tenant / rooftop","Budget","Reserved ledger","Inventory","Decode","Listing","Status"].map(h=><th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-adm-border">{rows.map(r=><tr key={JSON.stringify([r.tenantId,r.rooftopId])}><td className="p-2"><b>{r.rooftopId}</b><span className="block text-xs text-adm-muted">{r.tenantId}</span></td><td className="p-2">{usd(r.budgetMicrousd)}</td><td className="p-2">{usd(r.ledgerReservedMicrousd)}</td><td className="p-2">{usd(r.breakdown.inventory_page.reservedMicrousd)}</td><td className="p-2">{usd(r.breakdown.enhanced_decode.reservedMicrousd)}</td><td className="p-2">{usd(r.breakdown.listing_check.reservedMicrousd)}</td><td className="p-2 font-semibold">{r.budgetState.replace(/_/g," ")}</td></tr>)}
    {rows.length===0&&<tr><td colSpan={7} className="p-4 text-adm-muted">No configured budgets for this month.</td></tr>}</tbody></table></div>
   <p className="mt-3 text-xs text-adm-muted">Revenue and contribution margins are not reported until authoritative billing and expense evidence is available. The expense planner below is a separate estimate.</p>
  </>}
 </section>;
}
