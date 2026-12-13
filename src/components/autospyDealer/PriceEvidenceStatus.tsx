// Offline prototype: no fabricated score, listing or source link.
export function PriceEvidenceStatus({compact=false}:{compact?:boolean}){
 return <div className="space-y-2 text-xs" aria-label="Price evidence status">
 <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-[#102438]">Price evidence</strong><span className="rounded border border-amber-200 bg-amber-50 px-2 py-1 font-semibold text-[#925400]">Not yet verified</span></div>
 <p className="text-slate-600">Illustrative prices only. Live sources and independent accuracy audits are not connected.</p>
 {!compact&&<details className="rounded border border-slate-200 bg-white p-2"><summary className="cursor-pointer font-semibold">How AutoSpy validates a price</summary><dl className="mt-2 space-y-2">{[{label:"Source listing & observation time",value:"Unavailable"},{label:"VIN and factory equipment match",value:"Not verified"},{label:"Advertised price & offer conditions",value:"Not verified"},{label:"Current availability and comparison coverage",value:"Unavailable"},{label:"Independent price accuracy audit",value:"Not measured"}].map(x=><div key={x.label} className="flex flex-wrap justify-between gap-1 border-b border-slate-100 pb-1"><dt>{x.label}</dt><dd className="font-semibold text-slate-600">{x.value}</dd></div>)}</dl><p className="mt-2 text-slate-600">A headline price is not a verified comparable cash offer. No live rank or price recommendation is certified by this sample.</p></details>}
 </div>;
}
