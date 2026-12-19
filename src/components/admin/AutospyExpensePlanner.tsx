import { useState } from "react";
import { estimateUsageCents } from "@/lib/autospy/intelligenceV2";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const integer = (value: string, max: number) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= max ? Number(value) : null;

// Platform-only planning component. It performs no requests and never
// represents assumptions as usage, revenue, reconciled charges or saved budgets.
export default function AutospyExpensePlanner() {
  const [fields, setFields] = useState({ pages: "60", decodes: "900", checks: "3000", subscribers: "25", subscription: "749", infra: "15", price: "995" });
  const specs = [
    ["pages", "Monthly inventory page requests per rooftop", 1000000],
    ["decodes", "Monthly enhanced VIN decodes per rooftop", 1000000],
    ["checks", "Monthly listing checks per rooftop", 10000000],
    ["subscribers", "Subscribing rooftops", 100000],
    ["subscription", "Platform API subscription (USD/month)", 1000000],
    ["infra", "Infrastructure allowance per rooftop (USD/month)", 1000000],
    ["price", "Modeled rooftop subscription revenue (USD/month)", 1000000],
  ] as const;
  const values = specs.map(([key,,max]) => integer(fields[key],max));
  const valid = values.every(v => v !== null) && Number(fields.subscribers) > 0;
  const api = valid ? estimateUsageCents({inventoryPages:Number(fields.pages),enhancedDecodes:Number(fields.decodes),listingChecks:Number(fields.checks)}) / 100 : null;
  const direct = api === null ? null : api + Number(fields.subscription)/Number(fields.subscribers) + Number(fields.infra);
  const contribution = direct === null ? null : Number(fields.price)-direct;
  return <section className="rounded-xl border border-adm-border bg-adm-surface p-5" aria-label="AutoSpy expense planning">
    <h2 className="text-lg font-bold">MarketCheck expense planning</h2>
    <p className="mt-1 text-sm text-adm-muted">Illustrative planning assumptions only. No live usage, vendor invoices, saved budgets or actual revenue are loaded. Rates require contractual confirmation.</p>
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {specs.map(([key,label,max]) => <label key={key} className="flex flex-col gap-1 text-sm font-medium">{label}
        <input type="number" min={key==="subscribers"?1:0} max={max} step="1" value={fields[key]} onChange={e=>setFields(s=>({...s,[key]:e.target.value}))} className="min-h-[44px] rounded-lg border border-adm-border px-3 bg-adm-surface" />
      </label>)}
    </div>
    {!valid ? <p role="status" className="mt-4 text-sm">Enter valid nonnegative whole numbers and at least one subscriber.</p> :
      <dl className="mt-4 grid gap-3 sm:grid-cols-3" aria-live="polite">
        {[[ "Modeled API usage",api!],["Modeled direct expense",direct!],["Modeled contribution",contribution!]].map(([label,value])=><div key={String(label)} className="rounded-lg border border-adm-border p-4"><dt className="text-sm text-adm-muted">{label}</dt><dd className="text-xl font-bold tabular-nums">{money(Number(value))}</dd></div>)}
      </dl>}
    <p className="mt-3 text-xs text-adm-muted">Model uses $1 per inventory page, $0.08 per enhanced decode and $0.002 per listing check. Excludes support, payment processing, taxes and negotiated licensing.</p>
  </section>;
}
