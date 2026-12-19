import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTenant } from "@/contexts/TenantContext";
import { useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { SpyArtwork, SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, SpyCard, SpyHeader, SpyPage, fmtDateTime, fmtDateYear } from "@/components/autospy/ui";
import { FileSearch, CarFront } from "lucide-react";

// Premium exclusive territory. A preview reserves nothing and never names
// another subscriber; requesting a review only queues an operator review.
// Boundaries are exact ZIP lists, shown as a list: there is no map, because a
// drawn boundary would claim more precision than the agreement has.

export interface TerritoryRow {
  territoryId: string;
  oem: string;
  name: string;
  boundaryVersion: string;
  status: "preview" | "review_requested" | "hold" | "active" | "expired" | "conflict" | "unavailable";
  effectiveAt: string | null;
  expiresAt: string | null;
  holdExpiresAt: string | null;
  coveredRooftopIds: string[];
  zips: string[];
  containsHome: boolean | null;
  quoteNote: string | null;
  termNote: string | null;
}
interface TerritoryResponse { oem: string; homeZip: string | null; standardBlocked: boolean | null; territories: TerritoryRow[] }

const STATUS: Record<TerritoryRow["status"], { label: string; cls: string }> = {
  preview: { label: "Available to review", cls: "bg-[#EEF3FD] text-[#1D4ED8]" },
  review_requested: { label: "Review requested", cls: "bg-[#EEF3FD] text-[#1D4ED8]" },
  hold: { label: "On hold for you", cls: "bg-[#EEF3FD] text-[#1D4ED8]" },
  active: { label: "Active agreement", cls: "bg-[#E7F6EC] text-[#166534]" },
  expired: { label: "Expired", cls: "bg-adm-workspace text-adm-muted" },
  conflict: { label: "Unavailable", cls: "bg-[#FEF3DC] text-[#7A3E00]" },
  unavailable: { label: "Unavailable", cls: "bg-[#FEF3DC] text-[#7A3E00]" },
};

function ZipDrawer({ t, homeZip, onClose }: { t: TerritoryRow; homeZip: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); prior?.focus(); };
  }, [onClose]);
  const list = t.zips.filter((z) => z.startsWith(q.trim()));
  return (
    <>
      <div className="fixed inset-0 z-40 bg-[#0D213A]/30" aria-hidden="true" onClick={onClose} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Covered ZIP codes" className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-[440px] flex-col bg-adm-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-adm-border px-5 py-4">
          <div>
            <h2 className="text-[20px] font-bold">Covered ZIP codes</h2>
            <p className="text-[14px] text-adm-muted">{t.name} · boundary version {t.boundaryVersion} · {t.zips.length} ZIP codes</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-adm-workspace"><SpyIcon name="close" size={20} /></button>
        </div>
        <div className="border-b border-adm-border px-5 py-3">
          <label className="flex min-h-[44px] items-center gap-2 rounded-lg border border-adm-border px-3">
            <SpyIcon name="search" size={20} />
            <span className="sr-only">Find a ZIP code</span>
            <input value={q} onChange={(e) => setQ(e.target.value.replace(/\D/g, "").slice(0, 5))} inputMode="numeric" placeholder="Find a ZIP code" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
          </label>
        </div>
        <ul className="grid flex-1 auto-rows-min grid-cols-3 gap-2 overflow-y-auto p-5">
          {list.map((z) => (
            <li key={z} className={`rounded-lg border px-3 py-2 text-center text-[15px] font-semibold tabular-nums ${z === homeZip ? "border-adm-primary bg-[#EEF3FD] text-adm-primary" : "border-adm-border"}`}>
              {z}{z === homeZip && <span className="block text-[12px] font-medium">Your store</span>}
            </li>
          ))}
          {list.length === 0 && <li className="col-span-3 text-[15px] text-adm-muted">No covered ZIP code starts with {q}.</li>}
        </ul>
        <p className="border-t border-adm-border px-5 py-3 text-[14px] leading-[20px] text-adm-muted">Membership is exact: a ZIP code is in the territory only if it is on this list.</p>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-3 py-2 max-sm:grid-cols-1 max-sm:gap-1">
      <span className="text-[16px] text-adm-muted">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const SELECT = "min-h-[48px] w-full rounded-lg border border-adm-border bg-adm-surface px-3 text-[17px] font-semibold text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary";

export default function AutospyTerritory({ caps }: { caps: StaffCapabilities }) {
  const { currentStore, tenant } = useTenant();
  const storeName = currentStore?.name ?? tenant?.name ?? "This store";
  const [oem, setOem] = useState(caps.oems[0] ?? "");
  const q = useAutospyQuery<TerritoryResponse>("territory_get", { oem });
  const request = useAutospyMutation<{ status: string; duplicate: boolean }>("territory_request_review", ["territory_get"]);
  const [pick, setPick] = useState<string | null>(null);
  const [zips, setZips] = useState(false);
  const list = useMemo(() => q.data?.territories ?? [], [q.data]);
  const current = list.find((t) => t.territoryId === pick) ?? list.find((t) => t.status !== "unavailable" && t.containsHome) ?? list[0];

  if (q.isLoading) return <SpyPage><SpyHeader caps={caps} eyebrow="Premium" title="Review your exclusive territory" /></SpyPage>;
  const data = q.data;
  const unavailable = current && (current.status === "unavailable" || current.status === "conflict");
  const managed = current && ["review_requested", "hold", "active"].includes(current.status);

  return (
    <SpyPage>
      <SpyHeader
        caps={caps}
        eyebrow="Premium"
        title={unavailable ? "Territory availability" : managed ? "Your exclusive territory" : "Review your exclusive territory"}
        description={unavailable ? undefined : managed ? "Status of your exclusive AutoSpy territory for this store." : "Evaluate the proposed exclusive territory for AutoSpy and request a review."}
        actions={!managed && !unavailable && current ? (
          <span className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-[#C9D8F6] bg-[#EEF3FD] px-4 text-[16px] font-semibold text-[#0D213A]">
            <SpyIcon name="info" size={24} />Availability preview · Not reserved
          </span>
        ) : undefined}
      />

      {q.isError && <Banner tone="warning">Territory availability could not be loaded. Nothing was reserved or changed.</Banner>}
      {data && list.length === 0 && (
        <SpyCard>
          <div className="flex flex-wrap items-center gap-6">
            <SpyArtwork name="territory" />
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] font-bold">No {data.oem} territory is offered yet</h2>
              <p className="mt-1 max-w-[620px] text-[16px] leading-[24px] text-adm-muted">Territories are defined by AutoLabels as exact ZIP code lists. When one is published for {data.oem}, it will appear here for review. Your AutoSpy monitoring is not affected.</p>
            </div>
          </div>
        </SpyCard>
      )}

      {data && current && unavailable && (
        <div role="status" className="flex items-start gap-4 rounded-xl border border-[#F5C77E] bg-[#FEF3DC] px-5 py-4">
          <SpyIcon name="alert" size={48} />
          <div>
            <p className="text-[24px] font-bold leading-[32px] text-[#0D213A]">This territory is unavailable for {data.oem}</p>
            <p className="text-[17px] leading-[24px] text-[#5B3A00]">You can still use AutoSpy competitive intelligence.</p>
          </div>
        </div>
      )}

      {data && current && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(420px,560px)]">
          <SpyCard className="flex flex-col gap-5">
            <div className="flex flex-wrap items-start gap-5">
              <SpyArtwork name="territory" />
              <div className="min-w-0 flex-1 basis-[260px]">
                <p className="text-[14px] font-semibold uppercase tracking-[0.04em] text-adm-muted">Exact ZIP membership</p>
                <h2 className="mt-1 text-[24px] font-bold leading-[32px]">{current.name}</h2>
                <p className="mt-1 text-[16px] leading-[24px] text-adm-muted">{data.oem} · boundary version {current.boundaryVersion} · {current.zips.length} ZIP codes</p>
                <p className="mt-3 inline-flex items-center gap-2 text-[16px] font-semibold">
                  <SpyIcon name="dealership" size={24} />
                  {current.containsHome == null ? `${storeName}: store ZIP code not on file` : current.containsHome ? `${storeName} (${data.homeZip}) is inside this territory` : `${storeName} (${data.homeZip}) is outside this territory`}
                </p>
              </div>
            </div>
            <div>
              <ul aria-label="Covered ZIP codes" className={`grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8 ${unavailable ? "opacity-70" : ""}`}>
                {current.zips.slice(0, 24).map((z) => (
                  <li key={z} className={`rounded-lg border px-2 py-2 text-center text-[15px] font-semibold tabular-nums ${z === data.homeZip ? "border-adm-primary bg-[#EEF3FD] text-adm-primary" : "border-adm-border bg-adm-surface"}`}>{z}</li>
                ))}
              </ul>
              <button type="button" onClick={() => setZips(true)} className="mt-3 inline-flex min-h-[44px] items-center gap-2 text-[16px] font-semibold text-adm-primary underline-offset-4 hover:underline">
                Review all {current.zips.length} covered ZIP codes <SpyIcon name="chevron-right" size={20} />
              </button>
            </div>
            <p className="flex items-center gap-2 border-t border-adm-border pt-4 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} />Availability must be rechecked when an agreement is accepted. No reservation is created by viewing this screen.</p>
          </SpyCard>

          <div className="flex flex-col gap-5">
            <SpyCard>
              {unavailable ? (
                <div className="divide-y divide-adm-border">
                  <Row label="Selected OEM"><span className="text-[18px] font-bold">{data.oem}</span></Row>
                  <Row label="Requested territory"><span className="text-[17px]">{current.name}</span></Row>
                  <Row label="Status"><span className={`inline-flex rounded-lg px-3 py-1 text-[17px] font-bold ${STATUS[current.status].cls}`}>{STATUS[current.status].label}</span></Row>
                </div>
              ) : (
                <div className="divide-y divide-adm-border">
                  <Row label="OEM">
                    {caps.oems.length > 1 ? (
                      <select aria-label="OEM" value={oem} onChange={(e) => { setOem(e.target.value); setPick(null); }} className={SELECT}>{caps.oems.map((o) => <option key={o}>{o}</option>)}</select>
                    ) : <span className="text-[18px] font-bold">{data.oem}</span>}
                  </Row>
                  <Row label="Home dealership"><span className="text-[18px] font-bold">{storeName}</span></Row>
                  <Row label="Territory">
                    <select aria-label="Territory" value={current.territoryId} onChange={(e) => setPick(e.target.value)} className={SELECT}>
                      {list.map((t) => <option key={t.territoryId} value={t.territoryId}>{t.name}{t.status === "unavailable" ? " · unavailable" : ""}</option>)}
                    </select>
                  </Row>
                  <Row label="Proposed term"><span className="text-[17px] font-semibold">{current.termNote ?? "Set by the agreement"}</span></Row>
                  <Row label="Pricing"><span className="inline-flex min-h-[44px] w-full items-center rounded-lg bg-[#EEF3FD] px-4 text-[18px] font-bold text-adm-primary">{current.quoteNote ?? "Quote required"}</span></Row>
                  <Row label="Status"><span className={`inline-flex rounded-lg px-3 py-1 text-[16px] font-bold ${STATUS[current.status].cls}`}>{STATUS[current.status].label}</span></Row>
                  {current.status === "hold" && <Row label="Hold ends"><span className="text-[16px]">{fmtDateTime(current.holdExpiresAt)}</span></Row>}
                  {current.status === "active" && (
                    <>
                      <Row label="Effective"><span className="text-[16px]">{fmtDateYear(current.effectiveAt)}</span></Row>
                      <Row label="Ends"><span className="text-[16px]">{fmtDateYear(current.expiresAt)}</span></Row>
                    </>
                  )}
                </div>
              )}
              {unavailable && (
                <div className="mt-4 flex flex-col gap-3">
                  {list.some((t) => t.territoryId !== current.territoryId) && (
                    <select aria-label="Review another territory" value="" onChange={(e) => setPick(e.target.value)} className={`${SELECT} border-adm-primary text-adm-primary`}>
                      <option value="" disabled>Review another territory</option>
                      {list.filter((t) => t.territoryId !== current.territoryId).map((t) => <option key={t.territoryId} value={t.territoryId}>{t.name}</option>)}
                    </select>
                  )}
                  <p className="flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="lock" size={20} />Subscriber identities and agreements are private.</p>
                </div>
              )}
            </SpyCard>

            {!unavailable && (
              <SpyCard>
                <h2 className="flex items-center gap-3 text-[22px] font-bold"><SpyIcon name="info" size={32} />What exclusivity covers</h2>
                <p className="mt-3 rounded-lg bg-[#EEF3FD] px-4 py-3 text-[19px] font-bold leading-[28px] text-adm-primary">No other {data.oem} franchise may activate AutoSpy within the agreed territory during your term.</p>
                <p className="mt-3 text-[16px] leading-[24px] text-adm-muted">Other OEMs remain eligible. Competitors outside the territory may subscribe. Existing subscriptions must be reviewed before approval. Terms and pricing are set only in a signed agreement.</p>
              </SpyCard>
            )}

            {current.status === "preview" && (
              <button
                type="button"
                disabled={request.isPending}
                onClick={() => request.mutate({ territoryId: current.territoryId })}
                className="inline-flex min-h-[64px] items-center justify-center gap-3 rounded-xl bg-adm-primary px-6 text-[22px] font-bold text-white hover:bg-adm-primary-hover disabled:opacity-60"
              >
                <FileSearch aria-hidden="true" className="h-8 w-8" strokeWidth={2} />{request.isPending ? "Requesting review" : "Request territory review"}
              </button>
            )}
            {request.isError && <Banner tone="warning">The review request was not sent. Try again.</Banner>}
            {current.status === "review_requested" && <Banner>Review requested. AutoLabels checks availability and existing subscriptions, then contacts you. Nothing is reserved until a hold is placed.</Banner>}
            {current.status === "hold" && <Banner>This territory is on hold for you until {fmtDateTime(current.holdExpiresAt)}. It becomes yours only when an agreement is accepted and your Premium plan is paid.</Banner>}
          </div>
        </div>
      )}

      {data && current && unavailable && (
        <SpyCard className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="flex items-start gap-4">
            <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#EEF3FD]"><SpyIcon name="layers" size={32} /></span>
            <div>
              <h2 className="text-[24px] font-bold leading-[32px]">Your monitoring is separate</h2>
              <p className="mt-1 text-[16px] leading-[24px] text-adm-muted">A territory restriction affects where exclusive subscriptions are sold, not which licensed public competitor listings you may monitor.</p>
              <p className="mt-1 text-[15px] italic text-adm-muted">Standard eligibility is checked against active territory agreements.</p>
            </div>
          </div>
          <div className="flex flex-col gap-2 lg:min-w-[360px] lg:border-l lg:border-adm-border lg:pl-6">
            {data.standardBlocked === false ? (
              <>
                <p className="text-[17px] font-semibold">Standard access: eligible</p>
                <Link to="/autospy" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-adm-primary px-5 text-[18px] font-bold text-white hover:bg-adm-primary-hover"><CarFront aria-hidden="true" className="h-6 w-6" strokeWidth={2} />Continue with AutoSpy</Link>
              </>
            ) : (
              <>
                <p className="text-[17px] font-semibold">Standard access: requires eligibility review</p>
                <p className="text-[15px] text-adm-muted">{data.standardBlocked == null ? "Your store ZIP code is not on file, so eligibility cannot be checked here." : "Your store is inside an agreed territory for this OEM. AutoLabels reviews eligibility before any change."}</p>
              </>
            )}
          </div>
        </SpyCard>
      )}

      {zips && current && data && <ZipDrawer t={current} homeZip={data.homeZip} onClose={() => setZips(false)} />}
    </SpyPage>
  );
}
