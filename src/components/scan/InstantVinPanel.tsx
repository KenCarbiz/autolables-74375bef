import type { InstantVinView } from "@/lib/instantVin";

const InstantVinPanel = ({ view, storeName = null }: { view: InstantVinView; storeName?: string | null }) => (
  <section className="border-b border-border px-5 py-4 space-y-3" aria-label={view.label} data-instant-vin={view.completeness}>
    <div>
      <p className="text-sm font-semibold text-foreground">Not in your inventory</p>
      <p className="text-xs text-muted-foreground mt-0.5">{view.note}</p>
    </div>
    <div>
      <p className="text-base font-bold font-display text-foreground">{view.title}</p>
      <p className="text-xs text-muted-foreground mt-0.5">MarketCheck NeoVIN decode{storeName ? `, for ${storeName}` : ""}</p>
    </div>
    {view.priceRows.length > 0 && (
      <dl className="rounded-lg border border-border divide-y divide-border">
        {view.priceRows.map((row) => (
          <div key={row.key} className="flex items-center justify-between px-3 py-2 text-sm">
            <dt className="font-medium text-foreground">{row.label}</dt>
            <dd className="font-bold text-foreground tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    )}
    <p className="text-xs text-muted-foreground" data-instant="pricing">{view.pricingNote}</p>
    <p className="text-xs text-muted-foreground" data-instant="epa">{view.epaLine}</p>
    <p className="text-xs text-muted-foreground" data-instant="nhtsa">{view.safetyLine}</p>
    {view.imageSrc && (
      <figure>
        <img
          src={view.imageSrc}
          alt={`${view.label} for VIN ${view.vin}`}
          className="block w-full h-auto rounded-lg border border-border bg-white"
        />
        <figcaption className="mt-1.5 text-xs text-muted-foreground">{view.label}</figcaption>
      </figure>
    )}
    {view.disclosure && <p className="text-xs text-muted-foreground" data-instant="disclosure">{view.disclosure}</p>}
  </section>
);

export default InstantVinPanel;
