import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Check } from "lucide-react";
import type { PricePosition, StaffCapabilities } from "@/lib/autospy/contracts";
import { formatCents } from "@/lib/autospy/money";
import { useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyArtwork, SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, DropChip, GapChip, SpyCard, SpyHeader, SpyPage, VehicleThumb, fmtDateTime, shortVin } from "@/components/autospy/ui";
import type { Build } from "./AutospyReports";

interface EventRow {
  id: string;
  dealer_id: string;
  vin: string;
  classification: "price_decrease" | "price_increase" | "changed_offer";
  metric: "advertised" | "verified_comparable_total";
  old_cents: number;
  new_cents: number;
  window_from: string;
  window_to: string;
  basis_version: string;
  new_observation_id: string;
  autospy_directory?: { name?: string; domain?: string } | null;
}
type ReviewState = "new" | "acknowledged" | "assigned" | "done";
interface Review { event_id?: string; state: ReviewState; assigned_to: string | null; version: number }

const REVIEW_LABEL: Record<ReviewState, string> = { new: "New", acknowledged: "Seen", assigned: "Assigned", done: "Reviewed" };
const changeOf = (e: EventRow) => e.new_cents - e.old_cents;

export function ChangesList({ caps }: { caps: StaffCapabilities }) {
  const [days, setDays] = useState(7);
  const [dealer, setDealer] = useState("");
  const from = useMemo(() => new Date(Date.now() - days * 86_400_000).toISOString(), [days]);
  const q = useAutospyQuery<{ events: EventRow[]; reviews: Review[]; builds: Record<string, Build> }>("changes_list", { from, ...(dealer ? { dealerId: dealer } : {}) });
  const reviews = new Map((q.data?.reviews ?? []).map((r) => [r.event_id, r]));
  const dealers = new Map((q.data?.events ?? []).map((e) => [e.dealer_id, e.autospy_directory?.name ?? "Selected dealer"]));
  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Price changes" title="Price changes" description="New-vehicle price changes at your selected competitors, between two fresh observations. The exact edit time is not known." />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[15px] font-medium">
          Window
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-11 rounded-lg border border-adm-border bg-adm-surface px-3">
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-[15px] font-medium">
          Dealership
          <select value={dealer} onChange={(e) => setDealer(e.target.value)} className="h-11 rounded-lg border border-adm-border bg-adm-surface px-3">
            <option value="">All selected competitors</option>
            {[...dealers].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      </div>
      {q.isPending ? (
        <p className="text-[15px] text-adm-muted">Loading price changes...</p>
      ) : q.isError ? (
        <Banner tone="warning">Price changes could not be loaded.</Banner>
      ) : (q.data?.events.length ?? 0) === 0 ? (
        <SpyCard className="flex flex-col items-center gap-3 py-10 text-center">
          <SpyArtwork name="no-changes" />
          <p className="text-[18px] font-bold">No price changes in this window</p>
          <p className="max-w-[560px] text-[15px] text-adm-muted">This counts only changes between fresh observations. A competitor with older data is shown in the morning report.</p>
        </SpyCard>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-adm-border bg-adm-surface">
          <table className="w-full min-w-[960px] border-collapse text-left">
            <caption className="sr-only">Competitor price changes</caption>
            <thead className="bg-[#F5F7FA] text-[15px] font-semibold">
              <tr className="border-b border-adm-border">
                <th scope="col" className="px-4 py-3">Competitor</th>
                <th scope="col" className="px-4 py-3">Vehicle</th>
                <th scope="col" className="px-4 py-3">Previous price</th>
                <th scope="col" className="px-4 py-3">Current price</th>
                <th scope="col" className="px-4 py-3">Change</th>
                <th scope="col" className="px-4 py-3">Observed between</th>
                <th scope="col" className="px-4 py-3">Review</th>
              </tr>
            </thead>
            <tbody>
              {q.data!.events.map((e) => {
                const b = q.data!.builds[e.new_observation_id];
                return (
                  <tr key={e.id} className="border-b border-adm-border last:border-b-0">
                    <td className="px-4 py-3"><span className="block text-[16px] font-bold">{e.autospy_directory?.name ?? "Selected dealer"}</span><span className="text-[14px] text-adm-muted">VIN {shortVin(e.vin)}</span></td>
                    <td className="px-4 py-3 text-[15px] font-semibold uppercase">{[b?.year, b?.model, b?.trim].filter(Boolean).join(" ") || "Vehicle"}</td>
                    <td className="px-4 py-3 text-[17px] font-bold tabular-nums">{formatCents(e.old_cents)}</td>
                    <td className="px-4 py-3 text-[17px] font-bold tabular-nums">{formatCents(e.new_cents)}</td>
                    <td className="px-4 py-3">{e.classification === "price_decrease" ? <DropChip cents={changeOf(e)} /> : <span className="font-semibold">{e.classification === "price_increase" ? `Up ${formatCents(changeOf(e))}` : "Changed offer"}</span>}</td>
                    <td className="px-4 py-3 text-[14px] text-adm-muted">{fmtDateTime(e.window_from)} to {fmtDateTime(e.window_to)}</td>
                    <td className="px-4 py-3">
                      <Link to={`/autospy/changes/${encodeURIComponent(e.id)}`} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-adm-primary px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected">
                        {REVIEW_LABEL[reviews.get(e.id)?.state ?? "new"]} · Open
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[14px] text-adm-muted">{caps.canRequestReview ? "Reviewing a change never edits your price." : "View only."}</p>
    </SpyPage>
  );
}

interface Observation { id: string; observed_at: string | null; fetched_at: string; price: { advertisedCents: number | null; comparableTotalCents: number | null; basis: string; reasons: string[]; mandatoryChargesOutsideHeadlineCents: number | null; conditionalDiscountsEmbeddedCents: number | null }; build: Build & { drivetrain?: string | null }; stock: string | null; source_url: string | null }
interface DetailResponse {
  event: EventRow;
  observations: Observation[];
  ownImpacts: Array<{ id: string; vin: string | null; ymm: string | null; trim: string | null; stockNumber: string | null; heroImageUrl: string | null; priceCents: number | null; position: PricePosition | null }>;
  ownImpactsNoLongerEligible: number | null;
  ownImpactCount: number;
  ownExcluded?: Array<{ id: string; label: string; stockNumber: string | null; difference: string }>;
  review: Review | null;
}

export function ChangeDetail({ caps }: { caps: StaffCapabilities }) {
  const { eventId = "" } = useParams<{ eventId: string }>();
  const id = decodeURIComponent(eventId);
  const q = useAutospyQuery<DetailResponse>("change_detail", { eventId: id });
  const review = useAutospyMutation<{ review: Review }>("event_review", ["change_detail", "changes_list"]);
  if (q.isPending) return <SpyPage><p className="text-[15px] text-adm-muted">Loading change...</p></SpyPage>;
  if (q.isError || !q.data) return <SpyPage><SpyHeader caps={caps} title="Price change" tabs={false} /><Banner tone="warning">This change could not be loaded or is no longer in your selected competitors.</Banner></SpyPage>;
  const { event: e, observations, ownImpacts } = q.data;
  const oldObs = observations.find((o) => o.id !== e.new_observation_id);
  const newObs = observations.find((o) => o.id === e.new_observation_id);
  const b = newObs?.build;
  const change = changeOf(e);
  const rv = q.data.review;
  const dealerName = e.autospy_directory?.name ?? "Selected dealer";
  const headline = e.classification === "price_decrease" ? `A competitor lowered this VIN by ${formatCents(-change)}` : e.classification === "price_increase" ? `A competitor raised this VIN by ${formatCents(change)}` : "A competitor changed this VIN's offer";
  const setReview = (state: ReviewState) => review.mutate({ eventId: id, state, expectedVersion: rv?.version ?? 0 });
  const basisVerified = newObs?.price.basis === "verified";
  const feesVerified = basisVerified && !!newObs?.source_url;
  const conditional = newObs?.price.conditionalDiscountsEmbeddedCents ?? null;

  return (
    <SpyPage>
      <nav aria-label="Breadcrumb" className="text-[17px]">
        <ol className="flex flex-wrap items-center gap-2">
          <li><Link to="/autospy" className="font-medium text-adm-primary hover:underline">auto(SPY)</Link></li>
          <li aria-hidden="true" className="text-adm-muted">/</li>
          <li><Link to="/autospy/changes" className="font-medium text-adm-primary hover:underline">Price changes</Link></li>
          <li aria-hidden="true" className="text-adm-muted">/</li>
          <li aria-current="page" className="font-semibold uppercase">{[b?.model, b?.trim].filter(Boolean).join(" ") || "Vehicle"}</li>
        </ol>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[30px] font-bold leading-[38px] sm:text-[40px] sm:leading-[48px]">{headline}</h1>
          <p className="mt-1 text-[18px] text-adm-muted">{dealerName} · VIN ending <span className="font-semibold text-adm-ink">{e.vin.slice(-6)}</span></p>
        </div>
        {caps.canRequestReview && (
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={review.isPending} onClick={() => setReview("assigned")} className="inline-flex min-h-[52px] items-center gap-2 rounded-xl border border-adm-primary bg-adm-surface px-5 text-[17px] font-semibold text-adm-primary hover:bg-adm-selected disabled:opacity-60">
              <SpyIcon name="calendar" size={20} /> {rv?.state === "assigned" ? "Review assigned" : "Assign review"}
            </button>
            <button type="button" disabled={review.isPending || rv?.state === "done"} onClick={() => setReview("done")} className="inline-flex min-h-[52px] items-center gap-2 rounded-xl bg-adm-primary px-5 text-[17px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-60">
              <Check className="h-5 w-5" aria-hidden="true" /> {rv?.state === "done" ? "Reviewed" : "Mark reviewed"}
            </button>
          </div>
        )}
      </div>
      {review.isError && <Banner tone="warning">Someone else updated this review. Reload to see the latest state.</Banner>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              { label: "Previous", value: formatCents(e.old_cents), bar: "bg-adm-primary", cls: "" },
              { label: "Current", value: formatCents(e.new_cents), bar: "bg-[#15803D]", cls: "" },
              { label: "Change", value: change < 0 ? `\u2212${formatCents(-change)}` : formatCents(change, { signed: true }), bar: "bg-[#D97706]", cls: change < 0 ? "text-[#15803D]" : "text-[#B45309]" },
            ].map((s) => (
              <div key={s.label} className="relative rounded-xl border border-adm-border bg-adm-surface py-4 pl-8 pr-4">
                <span aria-hidden="true" className={`absolute bottom-4 left-3.5 top-4 w-1 rounded-full ${s.bar}`} />
                <p className="text-[18px] text-adm-muted">{s.label}</p>
                <p className={`text-[36px] font-bold leading-[44px] tabular-nums ${s.cls}`}>{s.value}</p>
              </div>
            ))}
          </div>

          <SpyCard title="Price observations">
            <div className="relative mx-auto grid max-w-[640px] grid-cols-2 gap-6 pt-6">
              <span aria-hidden="true" className="absolute left-[25%] right-[25%] top-[9px] h-[3px] bg-adm-primary" />
              {[oldObs, newObs].map((o, i) => (
                <div key={i} className="relative flex flex-col items-center">
                  <span aria-hidden="true" className="absolute -top-6 h-6 w-6 rounded-full border-[3px] border-adm-primary bg-adm-surface" />
                  <div className="mt-4 rounded-lg bg-[#F1F4F8] px-6 py-3 text-center">
                    <p className="text-[16px]">Observed</p>
                    <p className="text-[18px] font-bold">{fmtDateTime(o?.observed_at ?? (i === 0 ? e.window_from : e.window_to))}</p>
                    <p className="text-[20px] font-bold tabular-nums">{formatCents(i === 0 ? e.old_cents : e.new_cents)}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-5 flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} /> Change detected between observations; exact edit time unknown.</p>
          </SpyCard>

          <SpyCard title="Impact on exact-match inventory">
            {q.data.ownImpactCount === 0 ? (
              <p className="text-[15px] text-adm-muted">No vehicle on your lot matches this offer. The change is still reported because it is at a selected competitor.</p>
            ) : !caps.canViewComparisons ? (
              <p className="text-[15px] text-adm-muted">{q.data.ownImpactCount} of your vehicles match. Your role does not include price comparisons.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left">
                  <thead className="bg-[#F5F7FA] text-[15px] font-semibold">
                    <tr className="border-y border-adm-border"><th scope="col" className="px-3 py-2">Vehicle</th><th scope="col" className="px-3 py-2">Stock</th><th scope="col" className="px-3 py-2">Your price</th><th scope="col" className="px-3 py-2">Comp. price</th><th scope="col" className="px-3 py-2">Your gap</th><th scope="col" className="px-3 py-2"><span className="sr-only">Action</span></th></tr>
                  </thead>
                  <tbody>
                    {ownImpacts.map((o) => (
                      <tr key={o.id} className="border-b border-adm-border">
                        <td className="px-3 py-2"><div className="flex items-center gap-3"><VehicleThumb src={o.heroImageUrl} alt={o.ymm ?? "Vehicle"} /><span className="text-[15px] font-bold uppercase">{[o.trim ? o.ymm?.split(" ").slice(2).join(" ") : o.ymm, o.trim].filter(Boolean).join(" ")}</span></div></td>
                        <td className="px-3 py-2 text-[15px]">{o.stockNumber ?? "—"}</td>
                        <td className="px-3 py-2 text-[17px] font-bold tabular-nums">{formatCents(o.priceCents)}</td>
                        <td className="px-3 py-2 text-[17px] font-bold tabular-nums">{formatCents(o.position?.lowestCompetitorComparableCents ?? null)}</td>
                        <td className="px-3 py-2"><GapChip cents={o.position?.state === "ready" ? o.position.gapCents : null} /></td>
                        <td className="px-3 py-2"><Link to={`/vehicle-file/${o.id}?tab=autospy`} className="inline-flex min-h-[40px] items-center rounded-lg bg-adm-primary px-4 text-[15px] font-semibold text-white hover:bg-adm-primary-hover">Review vehicle</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(q.data.ownImpactsNoLongerEligible ?? 0) > 0 && <p className="mt-2 text-[14px] text-adm-muted">{q.data.ownImpactsNoLongerEligible} matched vehicle(s) are no longer eligible new inventory and are not shown.</p>}
              </div>
            )}
            {caps.canViewComparisons && (q.data.ownExcluded ?? []).length > 0 && (
              <div className="mt-4 border-t border-adm-border pt-3">
                <p className="text-[15px] font-semibold">Broader comparisons, not counted</p>
                <ul className="mt-1 flex flex-col gap-1 text-[15px] text-adm-muted">
                  {q.data.ownExcluded!.map((x) => (
                    <li key={x.id}><span className="uppercase">{x.label}</span>{x.stockNumber ? ` · Stock ${x.stockNumber}` : ""} excluded: {x.difference}.</li>
                  ))}
                </ul>
              </div>
            )}
          </SpyCard>
        </div>

        <SpyCard title="Evidence" className="self-start">
          <ul className="flex flex-col divide-y divide-adm-border">
            <li className="flex items-start gap-3 py-3">
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#F1F4F8]"><SpyIcon name="car" size={24} /></span>
              <div><p className="text-[17px] font-bold">Reported build</p><p className="text-[15px] uppercase text-adm-muted">{[b?.year, b?.make, b?.model, b?.trim, b?.drivetrain].filter(Boolean).join(" ") || "Build details not reported"}</p></div>
            </li>
            <li className="flex items-start gap-3 py-3">
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#F1F4F8]"><SpyIcon name="shield" size={24} /></span>
              <div>
                <p className="text-[17px] font-bold">{feesVerified ? "Required fees verified" : "Required fees not verified"}</p>
                <p className="text-[15px] text-adm-muted">{feesVerified ? "Supported by recorded source evidence." : basisVerified ? "No source link is on record to support the fee basis." : "Compared on the dealer's advertised price only."}</p>
              </div>
            </li>
            <li className="flex items-start gap-3 py-3">
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#F1F4F8]"><SpyIcon name="info" size={24} /></span>
              <div>
                <p className="text-[17px] font-bold">Offer conditions</p>
                {conditional == null ? (
                  <>
                    <span className="mt-1 inline-flex rounded-full bg-[#FEF3C7] px-3 py-0.5 text-[13px] font-medium text-[#92400E]">Not confirmed</span>
                    <p className="mt-1 text-[15px] text-adm-muted">Missing conditions do not prove eligibility. Verify before using an actionable rank.</p>
                  </>
                ) : conditional > 0 ? (
                  <>
                    <span className="mt-1 inline-flex rounded-full bg-[#FEF3C7] px-3 py-0.5 text-[13px] font-medium text-[#92400E]">Conditional</span>
                    <p className="mt-1 text-[15px] text-adm-muted">The price includes {formatCents(conditional)} in conditional discounts, so it is not used in the current rank.</p>
                  </>
                ) : (
                  <p className="text-[15px] text-adm-muted">The source reported no conditional discounts in this price.</p>
                )}
              </div>
            </li>
          </ul>
          <dl className="mt-2 flex flex-col gap-2 border-t border-adm-border pt-3 text-[15px]">
            <div className="flex items-center justify-between gap-2"><dt className="flex items-center gap-2"><SpyIcon name="clock" size={20} /> Source observation</dt><dd>{fmtDateTime(newObs?.observed_at ?? e.window_to)}</dd></div>
            <div className="flex items-center justify-between gap-2"><dt className="flex items-center gap-2"><SpyIcon name="down" size={20} /> Retrieved</dt><dd>{fmtDateTime(newObs?.fetched_at)}</dd></div>
          </dl>
          {newObs?.source_url ? (
            <a href={newObs.source_url} target="_blank" rel="noopener noreferrer nofollow" className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-adm-primary text-[17px] font-semibold text-adm-primary hover:bg-adm-selected">
              <SpyIcon name="external" size={20} /> Review source evidence
            </a>
          ) : (
            <p className="mt-4 text-[14px] text-adm-muted">The source link has expired or was not provided.</p>
          )}
        </SpyCard>
      </div>
    </SpyPage>
  );
}
