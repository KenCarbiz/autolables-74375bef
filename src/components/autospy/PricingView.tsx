import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { formatCents } from "@/lib/autospy/money";
import type { PricePosition, StaffCapabilities } from "@/lib/autospy/contracts";
import { useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyArtwork, SpyIcon } from "./NativeAsset";
import { PositionDrawer } from "./PositionDrawer";
import { EvidenceCell, GapChip, SpyStat, VehicleThumb, bucketOf, fmtDateTime, shortVin, type PositionBucket } from "./ui";

export interface PricingListing {
  id: string;
  vin: string | null;
  ymm: string | null;
  trim: string | null;
  stockNumber: string | null;
  priceCents: number | null;
  heroImageUrl: string | null;
}

interface PositionsResponse {
  positions: PricePosition[];
  listings: PricingListing[];
  dealerNames: Record<string, string>;
}

interface OverviewLite {
  oem: string;
  watchlist: { status: string } | null;
  dealers: Array<{ dealer_id: string; state: string; autospy_directory?: { name?: string } | null }>;
}

type Filter = "all" | PositionBucket;

// AL01: the paid pricing view of New inventory. New vehicles only, the server
// decides which rows are eligible; nothing here edits a price.
export function PricingView({ caps }: { caps: StaffCapabilities }) {
  const q = useAutospyQuery<PositionsResponse>("positions");
  const ov = useAutospyQuery<OverviewLite>("overview");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [scopeOpen, setScopeOpen] = useState(false);
  const [open, setOpen] = useState<PricingListing | null>(null);

  const rows = useMemo(() => {
    const byId = new Map((q.data?.positions ?? []).map((p) => [p.subject.listingInstanceId, p]));
    return (q.data?.listings ?? []).map((l) => ({ l, p: byId.get(l.id), bucket: bucketOf(byId.get(l.id)) }));
  }, [q.data]);
  const counts = useMemo(() => ({
    total: rows.length,
    competitive: rows.filter((r) => r.bucket === "competitive").length,
    review: rows.filter((r) => r.bucket === "review").length,
    evidence: rows.filter((r) => r.bucket === "evidence").length,
  }), [rows]);
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((r) => (filter === "all" || r.bucket === filter) && (!needle || [r.l.ymm, r.l.trim, r.l.stockNumber, r.l.vin].some((v) => v?.toLowerCase().includes(needle))));
  const active = (ov.data?.dealers ?? []).filter((d) => d.state === "active" || d.state === "pending");
  const names = active.map((d) => d.autospy_directory?.name).filter(Boolean) as string[];
  const headlineOnly = rows.some((r) => r.p?.basis === "advertised_headline");
  const lastCalc = rows.map((r) => r.p?.calculatedAt).filter(Boolean).sort().pop();

  if (caps.setupRequired || ov.data?.watchlist?.status !== "active") {
    if (ov.isPending) return <p className="py-6 text-[15px] text-adm-muted">Loading auto(SPY) pricing...</p>;
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-adm-border bg-adm-surface px-6 py-10 text-center">
        <SpyArtwork name="baseline" />
        <h2 className="text-[20px] font-bold">Choose competitors to start pricing comparisons</h2>
        <p className="max-w-[560px] text-[15px] text-adm-muted">auto(SPY) compares your new vehicles with the dealerships you select. Nothing is compared until monitoring starts.</p>
        {caps.canManageCompetitors && <Link to="/autospy/setup" className="inline-flex min-h-[44px] items-center rounded-lg bg-adm-primary px-5 text-[15px] font-semibold text-white hover:bg-adm-primary-hover">Set up competitors</Link>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="autospy-pricing-view">
      <div className="rounded-xl border border-adm-border bg-adm-surface">
        <button type="button" onClick={() => setScopeOpen((v) => !v)} aria-expanded={scopeOpen}
          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2 text-left text-[15px] font-medium text-adm-ink">
          <SpyIcon name="info" size={20} />
          <span className="min-w-0 flex-1 truncate">{ov.data?.oem} · {active.length} selected competitor{active.length === 1 ? "" : "s"} · Exact match: year + model + trim + drivetrain</span>
          <SpyIcon name={scopeOpen ? "up" : "down"} size={20} />
        </button>
        {scopeOpen && (
          <div className="border-t border-adm-border px-4 py-3 text-[14px] leading-[20px] text-adm-muted">
            <p>Compared with: {names.length ? names.join(", ") : "no active dealers"}. Rank counts only these dealers, not the whole market.</p>
            <p className="mt-1">Prices compare advertised price plus required dealer fees, with offer conditions checked. Government fees are excluded on every side.{headlineOnly ? " Some rows compare advertised headline prices only, because fees could not be verified on every side." : ""}</p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SpyStat label="New vehicles" value={q.isPending ? null : counts.total} tone="info" />
        <SpyStat label="Competitive" value={q.isPending ? null : counts.competitive} tone="success" />
        <SpyStat label="Review price" value={q.isPending ? null : counts.review} tone="warning" />
        <SpyStat label="Needs evidence" value={q.isPending ? null : counts.evidence} tone="neutral" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-[240px] flex-1 sm:max-w-[420px]">
          <span className="sr-only">Search inventory</span>
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"><SpyIcon name="search" size={20} /></span>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search inventory (model, stock, VIN)..."
            className="h-11 w-full rounded-lg border border-adm-border bg-adm-surface pl-10 pr-3 text-[15px]" />
        </label>
        <div role="group" aria-label="Filter by position" className="flex flex-wrap gap-2">
          {([["all", "All"], ["review", "Above competition"], ["competitive", "Competitive"], ["evidence", "Needs evidence"]] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
              className={cn("min-h-[40px] rounded-full border px-4 text-[15px] font-medium",
                filter === k ? "border-[#9DB7F2] bg-[#DCE7FC] text-adm-primary" : k === "competitive" ? "border-adm-border bg-[#EAF6EE] text-[#15803D]" : "border-adm-border bg-adm-surface text-adm-ink hover:bg-adm-workspace")}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {q.isError ? (
        <p className="rounded-xl border border-adm-border bg-adm-surface p-5 text-[15px]">Pricing comparisons could not be loaded. Your inventory is unchanged.</p>
      ) : q.isPending ? (
        <p className="py-6 text-[15px] text-adm-muted">Loading comparisons...</p>
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-adm-border bg-adm-surface px-6 py-10 text-center">
          <SpyArtwork name="no-matches" />
          <p className="text-[16px] font-semibold">{rows.length === 0 ? "No eligible new vehicles in this store yet." : "No vehicles match this filter."}</p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-adm-border bg-adm-surface md:block">
            <table className="w-full min-w-[1040px] border-collapse text-left">
              <caption className="sr-only">New vehicles with competitor price position</caption>
              <thead className="bg-[#F5F7FA] text-[15px] font-semibold text-adm-ink">
                <tr className="border-b border-adm-border">
                  <th scope="col" className="px-4 py-3">Vehicle + stock/VIN</th>
                  <th scope="col" className="px-4 py-3">Our advertised price</th>
                  <th scope="col" className="px-4 py-3">Comparable low</th>
                  <th scope="col" className="px-4 py-3">Gap / dealer position</th>
                  <th scope="col" className="px-4 py-3">VIN rank / evidence</th>
                  <th scope="col" className="px-4 py-3">Next action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ l, p, bucket }) => {
                  const title = [l.ymm, l.trim].filter(Boolean).join(" ") || "Vehicle";
                  return (
                    <tr key={l.id} className="border-b border-adm-border last:border-b-0">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <VehicleThumb src={l.heroImageUrl} alt={title} />
                          <div className="min-w-0">
                            <Link to={`/vehicle-file/${l.id}`} className="block truncate text-[16px] font-bold uppercase leading-[22px] text-adm-ink hover:underline">{title}</Link>
                            <span className="text-[14px] text-adm-muted">{l.stockNumber ?? "No stock #"} / {shortVin(l.vin)}</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-[19px] font-bold tabular-nums">{formatCents(l.priceCents)}</td>
                      <td className="px-4 py-2.5">
                        <span className="block text-[18px] font-bold tabular-nums">{formatCents(p?.lowestCompetitorComparableCents ?? null)}</span>
                        <span className="text-[14px] text-adm-muted">{p?.lowestCompetitorRooftopId ? q.data!.dealerNames[p.lowestCompetitorRooftopId] ?? "Selected dealer" : "Unknown"}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <button type="button" onClick={() => setOpen(l)} aria-label={`Open comparison for ${title}`}
                          className="flex min-h-[44px] flex-col items-start rounded-lg px-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary">
                          <GapChip cents={p?.rank ? p.gapCents : null} />
                          {p?.dealerRank && <span className="mt-0.5 text-[13px] text-adm-muted">Dealer: {p.dealerRank.position} of {p.dealerRank.denominatorIncludesSubjectDealer}</span>}
                        </button>
                      </td>
                      <td className="px-4 py-2.5"><EvidenceCell p={p} /></td>
                      <td className="px-4 py-2.5">
                        {bucket === "review" ? (
                          <button type="button" onClick={() => setOpen(l)} className="inline-flex min-h-[40px] min-w-[170px] items-center justify-center rounded-lg bg-adm-primary px-4 text-[15px] font-semibold text-white hover:bg-adm-primary-hover">Review pricing</button>
                        ) : (
                          <button type="button" onClick={() => setOpen(l)} className="inline-flex min-h-[40px] min-w-[170px] items-center justify-center rounded-lg border border-adm-primary bg-adm-surface px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected">
                            {bucket === "competitive" ? "View comparisons" : p?.state === "ambiguous_price" ? "Review offer" : "View evidence"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden" aria-label="New vehicles with competitor price position">
            {shown.map(({ l, p }) => {
              const title = [l.ymm, l.trim].filter(Boolean).join(" ") || "Vehicle";
              return (
                <li key={l.id} className="rounded-xl border border-adm-border bg-adm-surface p-4">
                  <div className="flex items-center gap-3">
                    <VehicleThumb src={l.heroImageUrl} alt={title} />
                    <div className="min-w-0">
                      <Link to={`/vehicle-file/${l.id}`} className="block text-[15px] font-bold uppercase leading-[20px]">{title}</Link>
                      <span className="text-[13px] text-adm-muted">{l.stockNumber ?? "No stock #"} / {shortVin(l.vin)}</span>
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-[14px]">
                    <div><dt className="text-adm-muted">Our price</dt><dd className="text-[17px] font-bold tabular-nums">{formatCents(l.priceCents)}</dd></div>
                    <div><dt className="text-adm-muted">Comparable low</dt><dd className="text-[17px] font-bold tabular-nums">{formatCents(p?.lowestCompetitorComparableCents ?? null)}</dd></div>
                    <div><dt className="text-adm-muted">Gap / dealer position</dt><dd><GapChip cents={p?.rank ? p.gapCents : null} />{p?.dealerRank && <span className="block text-[13px] text-adm-muted">Dealer: {p.dealerRank.position} of {p.dealerRank.denominatorIncludesSubjectDealer}</span>}</dd></div>
                    <div><dt className="text-adm-muted">VIN rank / evidence</dt><dd><EvidenceCell p={p} /></dd></div>
                  </dl>
                  <button type="button" onClick={() => setOpen(l)} className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-adm-primary text-[15px] font-semibold text-adm-primary">View comparison</button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {shown.length > 0 && <p className="rounded-xl border border-[#D6E2FB] bg-[#EEF3FE] px-5 py-3 text-[15px]">VIN rank, dealer position and evidence quality are separate measures. Broader comparisons (other trims or drivetrains) are listed in each vehicle's comparison and never ranked.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[14px] text-adm-muted">
        <span>Source observations: {names.length ? names.join(", ") : "none yet"} · Staff only</span>
        <span>Comparisons calculated: {fmtDateTime(lastCalc ?? null)}</span>
      </div>
      {open && <PositionDrawer caps={caps} listingId={open.id} title={[open.ymm, open.trim].filter(Boolean).join(" ") || "Vehicle"} onClose={() => setOpen(null)} />}
    </div>
  );
}
