import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { formatCents } from "@/lib/autospy/money";
import type { PricePosition, StaffCapabilities } from "@/lib/autospy/contracts";
import { useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyIcon } from "./NativeAsset";
import { GapChip, STATE_LABEL, TIER_LABEL, evidenceText, fmtDateTime, shortVin } from "./ui";

interface EvidenceRow {
  id: string;
  vin: string;
  observed_at: string | null;
  fetched_at: string;
  source_url: string | null;
  price: { advertisedCents: number | null; comparableTotalCents: number | null; mandatoryChargesOutsideHeadlineCents: number | null; conditionalDiscountsEmbeddedCents: number | null; basis: string; reasons: string[] };
  stock: string | null;
  autospy_directory?: { name?: string; domain?: string } | null;
}

// D04/D05: one own vehicle's comparison, staff only. Focus moves in on open and
// back to the row that opened it on close; Escape closes only this drawer.
export function PositionDrawer({ caps, listingId, title, onClose }: { caps: StaffCapabilities; listingId: string; title: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === "Tab" && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),[tabindex='0']");
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (prior && document.contains(prior)) prior.focus();
    };
  }, []);

  return (
    <>
      <div className="fixed inset-0 z-40 bg-[#0D213A]/30" aria-hidden="true" onClick={onClose} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={`Price comparison, ${title}`} tabIndex={-1}
        className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-[480px] flex-col overflow-y-auto bg-adm-surface shadow-[0_8px_40px_rgba(13,33,58,0.18)] outline-none">
        <div className="flex items-start justify-between gap-3 border-b border-adm-border px-5 py-4">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-adm-muted">Price comparison · staff only</p>
            <h2 className="text-[20px] font-bold leading-[28px]">{title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close comparison" className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-adm-workspace">
            <SpyIcon name="close" size={20} />
          </button>
        </div>
        <PositionBody caps={caps} listingId={listingId} />
      </div>
    </>
  );
}

export function PositionBody({ caps, listingId, showFileLink = true }: { caps: StaffCapabilities; listingId: string; showFileLink?: boolean }) {
  const q = useAutospyQuery<{ position: PricePosition; evidence: EvidenceRow[]; dealerNames?: Record<string, string> }>("position_detail", { listingId });
  const review = useAutospyMutation<{ note: string }>("review_request");
  const p = q.data?.position;
  const dealerNames = q.data?.dealerNames;
  return (
    <>
      {q.isPending ? (
          <p className="p-5 text-[15px] text-adm-muted">Loading comparison...</p>
        ) : q.isError || !p ? (
          <p className="p-5 text-[15px] text-adm-ink">This comparison could not be loaded. Nothing was changed.</p>
        ) : (
          <div className="flex flex-col gap-5 p-5">
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-adm-border p-3"><dt className="text-[13px] text-adm-muted">{p.basis === "verified_comparable_total" ? "Our verified comparable price" : "Our advertised price"}</dt><dd className="text-[22px] font-bold tabular-nums">{formatCents(p.ownComparableCents)}</dd></div>
              <div className="rounded-lg border border-adm-border p-3"><dt className="text-[13px] text-adm-muted">{p.basis === "verified_comparable_total" ? "Lowest verified comparable" : "Lowest advertised comparable"}</dt><dd className="text-[22px] font-bold tabular-nums">{formatCents(p.lowestCompetitorComparableCents)}</dd></div>
              <div className="rounded-lg border border-adm-border p-3"><dt className="text-[13px] text-adm-muted">Gap</dt><dd className="mt-1"><GapChip cents={p.gapCents} /></dd></div>
              <div className="rounded-lg border border-adm-border p-3"><dt className="text-[13px] text-adm-muted">Verified price rank</dt><dd className="text-[22px] font-bold tabular-nums">{p.basis === "verified_comparable_total" && p.rank ? `${p.rank.position} of ${p.rank.denominatorIncludesSubject}` : "Not verified"}</dd></div>
              <div className="rounded-lg border border-adm-border p-3"><dt className="text-[13px] text-adm-muted">Dealer position</dt><dd className="text-[22px] font-bold tabular-nums">{p.basis === "verified_comparable_total" && p.dealerRank ? `${p.dealerRank.position} of ${p.dealerRank.denominatorIncludesSubjectDealer}` : "Not verified"}</dd></div>
              <div className="rounded-lg border border-adm-border p-3"><dt className="text-[13px] text-adm-muted">Evidence quality</dt><dd className="text-[15px] font-semibold">{evidenceText(p)}</dd></div>
            </dl>
            {p.basis === "verified_comparable_total" && (p.rank?.tiedCount ?? 0) > 0 && <p className="text-[13px] text-adm-muted">{p.rank!.tiedCount} comparable VIN{p.rank!.tiedCount === 1 ? " is" : "s are"} tied at your price; a tie shares the better position.</p>}
            {p.basis !== "verified_comparable_total" && <p role="status" className="rounded-lg border border-amber-600 p-3 text-[13px]">Advertised price differences are informational. Required fees and offer conditions are not fully verified; no verified ranking is shown.</p>}
            <ul className="flex flex-col gap-2 text-[14px] leading-[20px]">
              <li><span className="font-semibold">Status:</span> {STATE_LABEL[p.state]}</li>
              <li><span className="font-semibold">Match:</span> {TIER_LABEL[p.matchTier]}</li>
              <li><span className="font-semibold">Basis:</span> {p.basis === "verified_comparable_total" ? "Advertised price plus required dealer fees, offer conditions checked" : "Advertised headline price only; fees not verified on every side"}</li>
              <li><span className="font-semibold">Scope:</span> {p.freshDealerCount} of {p.selectedDealerCount} selected dealers fresh · {p.eligibleCompetitorVinCount} comparable VINs. Not the whole market.</li>
              {(p.excludedFromRankCount ?? 0) > 0 && <li><span className="font-semibold">Not ranked:</span> {p.excludedFromRankCount} exact-match VIN{p.excludedFromRankCount === 1 ? "" : "s"} with older data, conditional or unsupported offers. Still shown as evidence.</li>}
              <li><span className="font-semibold">Observations:</span> {fmtDateTime(p.sourceWindow.from)} to {fmtDateTime(p.sourceWindow.to)}</li>
            </ul>
            {(p.broaderComparisons ?? []).length > 0 && (
              <section aria-label="Broader comparisons">
                <h3 className="text-[16px] font-bold">Broader comparisons</h3>
                <p className="mb-2 text-[13px] text-adm-muted">Same year and model with a different build. Shown for context; never counted in the rank or gap.</p>
                <ul className="flex flex-col divide-y divide-adm-border rounded-lg border border-adm-border">
                  {p.broaderComparisons!.map((b) => (
                    <li key={b.evidenceId} className="flex items-center justify-between gap-2 p-3 text-[14px]">
                      <span><span className="font-semibold">{dealerNames?.[b.rooftopId] ?? "Selected dealer"}</span> · {b.difference}</span>
                      <span className="font-bold tabular-nums">{formatCents(b.cents)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-label="Source evidence">
              <h3 className="mb-2 text-[16px] font-bold">Source evidence</h3>
              {(q.data?.evidence ?? []).length === 0 ? (
                <p className="text-[14px] text-adm-muted">No unexpired source evidence is stored for this comparison.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-adm-border rounded-lg border border-adm-border">
                  {q.data!.evidence.map((e) => (
                    <li key={e.id} className="flex flex-col gap-1 p-3 text-[14px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{e.autospy_directory?.name ?? "Selected dealer"}</span>
                        <span className="font-bold tabular-nums">{formatCents(e.price.comparableTotalCents ?? e.price.advertisedCents)}</span>
                      </div>
                      <span className="text-adm-muted">VIN {shortVin(e.vin)}{e.stock ? ` · Stock ${e.stock}` : ""} · Observed {fmtDateTime(e.observed_at)} · Retrieved {fmtDateTime(e.fetched_at)}</span>
                      {(e.price.mandatoryChargesOutsideHeadlineCents ?? 0) > 0 && <span>Includes {formatCents(e.price.mandatoryChargesOutsideHeadlineCents)} required dealer fees outside the headline.</span>}
                      {(e.price.conditionalDiscountsEmbeddedCents ?? 0) > 0 && <span>Headline embeds {formatCents(e.price.conditionalDiscountsEmbeddedCents)} in conditional offers.</span>}
                      {e.source_url && (
                        <a href={e.source_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-adm-primary hover:underline">
                          <SpyIcon name="external" size={16} /> Open source listing
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <div className="flex flex-wrap gap-2">
              {showFileLink && <Link to={`/vehicle-file/${listingId}?tab=autospy`} className="inline-flex min-h-[44px] items-center rounded-lg border border-adm-primary px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected">Open vehicle file</Link>}
              {caps.canRequestReview && (
                <button type="button" disabled={review.isPending || review.isSuccess}
                  onClick={() => review.mutate({ listingId })}
                  className="inline-flex min-h-[44px] items-center rounded-lg bg-adm-primary px-4 text-[15px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-60">
                  {review.isSuccess ? "Review requested" : "Request price review"}
                </button>
              )}
            </div>
            <p className="text-[13px] leading-[18px] text-adm-muted">A review request asks a manager to look. It never changes a price.</p>
          </div>
        )}
    </>
  );
}
