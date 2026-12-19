import { useState } from "react";
import { useTenant } from "@/contexts/TenantContext";
import { AutospyError, useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import NotFound from "@/pages/NotFound";
import { ArrowRight } from "lucide-react";
import { SpyArtwork, SpyIcon, SpyWordmark } from "@/components/autospy/NativeAsset";
import { Banner, SpyPage, fmtDateTime } from "@/components/autospy/ui";

// Plan choice for a store AutoLabels has made an offer to. The server answers
// 404 unless the caller holds a subscription role and an unexpired offer
// exists for this store, so every other dealer gets the ordinary not-found
// page and no AutoSpy appears anywhere. Choosing a plan sends a request; it
// takes no payment and grants nothing. Amounts are the operator's own words.

interface Offer {
  oem: string;
  standardNote: string | null;
  premiumNote: string | null;
  premiumOffered: boolean;
  expiresAt: string;
  standardEligibility: "eligible" | "review_required";
  openRequest: { plan: string; status: string; created_at: string } | null;
}

const FEATURES = [
  "Select same-brand competitors using radius search.",
  "Daily price-change monitoring.",
  "Morning report and in-app alerts.",
  "VIN comparisons in AutoLabels and AutoFilm.",
];
const PREMIUM = [
  "All AutoSpy features.",
  "Exclusive AutoSpy access for your OEM in an agreed territory.",
  "Territory boundaries and term confirmed before activation.",
];

function Check({ children }: { children: string }) {
  return (
    <li className="flex items-start gap-3 text-[17px] leading-[25px]">
      <SpyIcon name="check" size={24} className="mt-0.5" />
      <span>{children}</span>
    </li>
  );
}

export default function AutospyPlans() {
  const { currentStore, tenant } = useTenant();
  const storeName = currentStore?.name ?? tenant?.name ?? "This store";
  const q = useAutospyQuery<{ offers: Offer[]; checkout?: { available: boolean }; listPrices?: { standalone: number; addon: number; exclusive: number } }>("offer_get");
  const send = useAutospyMutation<{ plan: string; duplicate: boolean }>("activation_request", ["offer_get"]);
  const pay = useAutospyMutation<{ checkoutUrl: string }>("checkout_start");
  const startCheckout = (offerKind: "standalone" | "addon") =>
    pay.mutate({ offer: offerKind }, { onSuccess: (d) => { if (d?.checkoutUrl) window.location.assign(d.checkoutUrl); } });
  const payErr = pay.error instanceof AutospyError ? pay.error.code : null;
  const [oem, setOem] = useState<string | null>(null);
  if (q.isLoading) return null;
  if (q.error instanceof AutospyError || !q.data?.offers?.length) return <NotFound />;
  const offer = q.data.offers.find((o) => o.oem === oem) ?? q.data.offers[0];
  const pending = offer.openRequest;
  const planName = (p: string) => (p === "autospy_premium" ? "AutoSpy Exclusive" : "AutoSpy");
  const canPay = q.data.checkout?.available === true;
  const lp = q.data.listPrices;
  const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  return (
    <SpyPage className="max-w-[1400px]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-adm-border bg-adm-surface px-4 text-[16px]"><SpyIcon name="dealership" size={24} /><span className="text-adm-muted">Dealership</span><b>{storeName}</b></span>
        <label className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-adm-border bg-adm-surface px-4 text-[16px]">
          <SpyIcon name="car" size={24} /><span className="text-adm-muted">Brand</span>
          {q.data.offers.length > 1 ? (
            <select aria-label="Brand" value={offer.oem} onChange={(e) => setOem(e.target.value)} className="bg-transparent font-bold outline-none">{q.data.offers.map((o) => <option key={o.oem}>{o.oem}</option>)}</select>
          ) : <b>{offer.oem}</b>}
        </label>
        <span className="text-[14px] text-adm-muted">Offer open until {fmtDateTime(offer.expiresAt)}</span>
      </div>
      <header>
        <SpyWordmark />
        <h1 className="mt-2 text-[36px] font-bold leading-[44px] tracking-[-0.01em] sm:text-[44px] sm:leading-[52px]">Choose how you watch your market</h1>
        <p className="mt-1 text-[20px] leading-[28px] text-adm-muted">New-vehicle intelligence for your dealership.</p>
      </header>

      {pending && <Banner icon="clock">{planName(pending.plan)} requested {fmtDateTime(pending.created_at)}. AutoLabels confirms terms and billing with you before anything is activated.</Banner>}
      {send.isError && <Banner tone="warning">The request was not sent. Try again.</Banner>}
      {payErr === "autofilm_required" && <Banner tone="warning">The add-on price needs an active, paid AutoFilm subscription at this rooftop. Choose AutoSpy Standalone, or start AutoFilm first.</Banner>}
      {payErr === "already_subscribed" && <Banner tone="warning">This rooftop already has an AutoSpy subscription. Manage it from the subscription page.</Banner>}
      {pay.isError && payErr !== "autofilm_required" && payErr !== "already_subscribed" && <Banner tone="warning">Checkout could not be opened. Nothing was charged. Try again.</Banner>}

      <div className={`grid gap-5 ${offer.premiumOffered ? "lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]" : "max-w-[640px]"}`}>
        <section className="flex flex-col rounded-2xl border border-adm-border bg-adm-surface p-6">
          <div className="flex items-center gap-4">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-xl bg-[#EEF3FD]"><SpyIcon name="radar" size={48} /></span>
            <div><h2 className="text-[30px] font-bold leading-[36px]">AutoSpy</h2><p className="text-[18px] text-adm-muted">Competitive intelligence</p></div>
          </div>
          <ul className="mt-6 flex flex-col gap-4">{FEATURES.map((f) => <Check key={f}>{f}</Check>)}</ul>
          <div className="mt-auto pt-6">
            {!(canPay && lp && offer.standardEligibility === "eligible") && <p className="rounded-lg bg-adm-workspace px-4 py-3 text-center text-[18px] font-semibold">{offer.standardNote ?? "Monthly pricing to be confirmed"}</p>}
            {offer.standardEligibility === "eligible" && canPay && lp ? (
              <div className="mt-3 grid gap-3">
                <button type="button" disabled={pay.isPending} onClick={() => startCheckout("standalone")}
                  className="inline-flex min-h-[56px] w-full items-center justify-between gap-2 rounded-xl bg-adm-primary px-5 text-[18px] font-bold text-white hover:bg-adm-primary-hover disabled:opacity-60">
                  <span>AutoSpy Standalone</span><span className="tabular-nums">{money(lp.standalone)} / month</span>
                </button>
                <button type="button" disabled={pay.isPending} onClick={() => startCheckout("addon")}
                  className="inline-flex min-h-[56px] w-full items-center justify-between gap-2 rounded-xl border-2 border-adm-primary px-5 text-[18px] font-bold text-adm-primary hover:bg-adm-selected disabled:opacity-60">
                  <span>AutoSpy Add-on for AutoFilm</span><span className="tabular-nums">{money(lp.addon)} / month</span>
                </button>
                <p className="text-[15px] leading-[22px] text-adm-muted">Per rooftop, covering {offer.oem}{q.data.offers.length > 1 ? " and the other brands offered here" : ""}. The add-on needs this rooftop's own active, paid AutoFilm subscription. Access starts when payment is confirmed. Secure checkout by Stripe.</p>
              </div>
            ) : offer.standardEligibility === "eligible" ? (
              <button type="button" disabled={!!pending || send.isPending} onClick={() => send.mutate({ oem: offer.oem, plan: "autospy" })}
                className="mt-3 inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-adm-primary px-5 text-[20px] font-bold text-white hover:bg-adm-primary-hover disabled:opacity-60">
                Request AutoSpy <ArrowRight aria-hidden="true" className="h-6 w-6" strokeWidth={2.25} />
              </button>
            ) : (
              <div className="mt-3 rounded-xl border border-[#F5C77E] bg-[#FEF3DC] px-4 py-3 text-[16px] leading-[24px] text-[#5B3A00]">
                <b className="block text-[17px]">Requires eligibility review</b>
                Your store may be inside an agreed {offer.oem} territory. AutoLabels reviews eligibility before offering this plan.
              </div>
            )}
          </div>
        </section>

        {offer.premiumOffered && (
          <section className="relative flex flex-col rounded-2xl border-2 border-adm-primary bg-adm-surface p-6">
            <span className="absolute right-5 top-5 rounded-md bg-adm-primary px-3 py-1.5 text-[16px] font-bold text-white">Exclusive territory</span>
            <div className="flex items-center gap-4 pr-48 max-sm:pr-0 max-sm:pt-10">
              <span className="inline-flex h-16 w-16 items-center justify-center rounded-xl bg-[#EEF3FD]"><SpyIcon name="layers" size={48} /></span>
              <div><h2 className="text-[30px] font-bold leading-[36px]">AutoSpy Exclusive</h2><p className="text-[18px] text-adm-muted">All AutoSpy features, plus:</p></div>
            </div>
            <div className="mt-6 grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <ul className="flex flex-col gap-4">{PREMIUM.map((f) => <Check key={f}>{f}</Check>)}</ul>
              <SpyArtwork name="territory" />
            </div>
            <div className="mt-auto pt-6">
              <p className="rounded-lg bg-[#EEF3FD] px-4 py-3 text-center text-[18px] font-semibold text-adm-primary">{lp ? `${money(lp.exclusive)} / month proposed, standalone only` : offer.premiumNote ?? "Quote required"}</p>
              <p className="mt-2 text-center text-[15px] text-adm-muted">Not yet available to buy online. Request a territory review; the first approved request for this territory reserves it.</p>
              <button type="button" disabled={!!pending || send.isPending} onClick={() => send.mutate({ oem: offer.oem, plan: "autospy_premium" })}
                className="mt-3 inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-adm-primary px-5 text-[20px] font-bold text-white hover:bg-adm-primary-hover disabled:opacity-60">
                Request Exclusive and territory review <ArrowRight aria-hidden="true" className="h-6 w-6" strokeWidth={2.25} />
              </button>
            </div>
          </section>
        )}
      </div>

      <div className="flex items-start gap-4 rounded-2xl border border-[#C9D8F6] bg-[#EEF3FD] px-5 py-4">
        <SpyIcon name="info" size={32} />
        <p className="border-l border-[#C9D8F6] pl-4 text-[17px] leading-[26px] text-[#0D213A]">
          {offer.premiumOffered ? "Exclusive reserves AutoSpy subscription access for one OEM franchise in a defined territory. Other brands may subscribe. Monitoring radius and exclusive territory are separate. " : ""}
          A request is not a purchase: nothing is charged or activated until terms are confirmed and billing reports payment.
        </p>
      </div>
    </SpyPage>
  );
}
