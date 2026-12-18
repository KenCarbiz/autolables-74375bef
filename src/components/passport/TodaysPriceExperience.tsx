import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Phone, MessageSquare, Mail, Lock, ShieldCheck, CheckCircle2,
  Send, User, PenLine, Car, ChevronLeft, Info,
} from "lucide-react";
import { AutoLabelsSpecIcon, type AutoLabelsSpecIconKey } from "@/components/icons/AutoLabelsSpecIcons";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { type VehicleListing } from "@/hooks/useVehicleListing";
import { formatPhone } from "@/components/addendum/CustomerInfoSection";
import { trackLeadSubmitted, trackCustomerEngagement } from "@/lib/engagement/customerEngagement";
import { readPaymentPrefs, savePaymentPrefs } from "@/lib/passport/paymentPrefs";
import {
  CUSTOMER_UNAVAILABLE_MESSAGE, chargeTreatment, formatApr, formatPayment, resolveEstimate, type AvailableEstimate,
} from "@/lib/payment/estimator";
import { fmt$, type PassportData } from "@/lib/passportV2Data";
import { priceAvailabilityFromAmount, canEstimatePayment, PAYMENT_UNAVAILABLE_MESSAGE } from "@/lib/passport/priceAvailability";
import { resolvePassportBack, passportForwardPath } from "@/lib/passportReturn";
import { readBuildSheet } from "@/lib/buildSheet";
import { listingGallery, listingHero } from "@/lib/photos";
import { resolveTodaysPrice } from "@/lib/todaysPrice";
import { recordPassportSmsConsent } from "@/lib/consentCapture";
import {
  creditImpactCopy, estimateDueAtSigning, contactConsentCopy, smsConsentNoteMarker,
  PAYMENT_CALC_VERSION, type PaymentCalculationSnapshot,
} from "@/lib/payment/disclosure";
import LegalNotice from "@/components/legal/LegalNotice";

// This calculator performs NO credit-bureau inquiry. The "no credit impact"
// assertion is gated on this flag so the copy stays truthful if a soft pull
// is ever added.
const performsCreditInquiry = false;

// ──────────────────────────────────────────────────────────────
// Today's Price & Payment Options — the premium payment experience on the
// passport action-page system. Left: vehicle summary, price transparency,
// what-happens-next (with the custom clipboard illustration). Right: payment
// builder with live breakdown + the dealer-reviewed request form. All copy
// resolves through the dealer's configured Today's Price mode so the
// compliance guardrails from that setting still apply here.
// ──────────────────────────────────────────────────────────────

const CARD = "rounded-2xl border border-[#DDE5EE] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_10px_28px_-18px_rgba(16,24,40,0.14)]";
const field = "w-full h-12 border rounded-xl px-4 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";
// Terms, APRs and the suggested down payment come only from the store's
// configured estimator rule for this vehicle (src/lib/payment/estimator.ts).
// The former hardcoded 48–84 month list, 7.25% default and credit-profile APR
// presets were removed: they were rates no store had approved.
const ASSUMED_APR_NOTE = "The dealership's assumed rate for this estimate. It is not a credit decision, a guaranteed APR or a lender offer; your actual rate depends on lender approval.";

const track = (listing: VehicleListing, event: string, extra: Record<string, unknown> = {}) =>
  trackCustomerEngagement({
    tenantId: listing.tenant_id, storeId: listing.store_id, vehicleId: listing.id, vin: listing.vin,
    source: "passport", surface: "lead_form",
    eventType: event.endsWith("_viewed") ? "lead_form_opened" : event.endsWith("_clicked") ? "cta_clicked" : "engagement_ping",
    metadata: { event, ...extra },
  });

// Custom SaaS clipboard illustration — dimensional, friendly, and reusable.
// Deliberately NOT an icon-library clipboard: rotated body, depth line,
// paper rows, circular check badge, faint background sheet + person outline.
export function PaymentClipboardIllustration({ className }: { className?: string }) {
  const c = { stroke: "#2F6FEA", strokeSoft: "#9DBDF8", fill: "#FFFFFF", fillSoft: "#EEF6FF", shadow: "rgba(47, 111, 234, 0.14)", checkBg: "#FFFFFF", checkStroke: "#0B6FEA" };
  return (
    <svg viewBox="0 0 220 180" className={className} role="img" aria-label="Dealer-reviewed payment request illustration" fill="none">
      {/* faint background sheet + person outline */}
      <rect x="18" y="30" width="74" height="96" rx="8" stroke={c.strokeSoft} strokeWidth="2" opacity="0.45" />
      <circle cx="44" cy="58" r="9" stroke={c.strokeSoft} strokeWidth="2" opacity="0.45" />
      <path d="M30 84c2.5-8 8-12 14-12s11.5 4 14 12" stroke={c.strokeSoft} strokeWidth="2" opacity="0.45" strokeLinecap="round" />
      <path d="M28 98h38M28 108h28" stroke={c.strokeSoft} strokeWidth="2" opacity="0.4" strokeLinecap="round" />

      {/* soft ground shadow */}
      <ellipse cx="130" cy="160" rx="62" ry="9" fill={c.shadow} />

      {/* rotated clipboard group */}
      <g transform="rotate(6 130 88)">
        {/* depth line */}
        <rect x="86" y="26" width="92" height="126" rx="12" fill={c.fillSoft} transform="translate(6 6)" />
        {/* clipboard body */}
        <rect x="86" y="26" width="92" height="126" rx="12" fill={c.fill} stroke={c.stroke} strokeWidth="3" />
        {/* paper */}
        <rect x="96" y="44" width="72" height="98" rx="6" fill={c.fillSoft} opacity="0.55" />
        {/* clip tab */}
        <rect x="118" y="16" width="28" height="18" rx="6" fill={c.fillSoft} stroke={c.stroke} strokeWidth="3" />
        <circle cx="132" cy="25" r="3" fill={c.stroke} />
        {/* paper lines */}
        <path d="M102 58h60M102 72h60M102 86h44M102 100h52M102 114h34" stroke={c.strokeSoft} strokeWidth="3.5" strokeLinecap="round" />
      </g>

      {/* circular check badge, lower-right of clipboard */}
      <circle cx="172" cy="132" r="21" fill={c.checkBg} stroke={c.checkStroke} strokeWidth="3.5" />
      <path d="m163 132.5 6 6 12-13" stroke={c.checkStroke} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const TrustStrip = ({ dealerPhone }: { dealerPhone: string | null }) => (
  <div className={`${CARD} px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap`}>
    <div className="flex items-center gap-x-5 gap-y-1.5 flex-wrap text-[12px] font-semibold text-[#10202B]">
      <span className="inline-flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 text-[#0B6FEA]" /> Secure &amp; Private</span>
      <span className="inline-flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 text-[#0B6FEA]" /> Secure &amp; Private</span>
      <span className="inline-flex items-center gap-1.5" title="A dealership representative will review your request and follow up with confirmed details."><ShieldCheck className="w-3.5 h-3.5 text-[#0B6FEA]" /> Dealer will review</span>
      <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-[#0B6FEA]" /> No Obligation</span>
    </div>
    {dealerPhone && <a href={`tel:${dealerPhone.replace(/[^\d+]/g, "")}`} className="text-[12px] font-semibold text-[#0B6FEA] inline-flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" /> Questions? Call {formatPhone(dealerPhone)}</a>}
  </div>
);

const VehicleSummaryCard = ({ listing, d }: { listing: VehicleListing; d: PassportData }) => {
  const gallery = listingGallery(listing);
  const hero = listingHero(listing);
  const mc = (listing.mc_attributes || {}) as Record<string, unknown>;
  const stockNo = mc.stock_no ? String(mc.stock_no) : null;
  const spec = (label: string) => d.keySpecs.find(([k]) => k === label)?.[1] ?? null;
  // Each vehicle fact carries its own AutoLabels spec icon — mileage reads as
  // an odometer, 4WD as a drivetrain, never four identical gauges.
  const facts = [
    listing.mileage != null ? { icon: "odometer" as AutoLabelsSpecIconKey, label: `${listing.mileage.toLocaleString()} miles` } : null,
    spec("Drivetrain") ? { icon: "drivetrain" as AutoLabelsSpecIconKey, label: spec("Drivetrain") as string } : null,
    spec("Engine") ? { icon: "engine" as AutoLabelsSpecIconKey, label: spec("Engine") as string } : null,
    spec("Transmission") ? { icon: "shifter" as AutoLabelsSpecIconKey, label: spec("Transmission") as string } : null,
  ].filter(Boolean) as { icon: AutoLabelsSpecIconKey; label: string }[];
  const details: [string, AutoLabelsSpecIconKey, React.ReactNode][] = [
    ...(stockNo ? [["Stock #", "price-tag", stockNo] as [string, AutoLabelsSpecIconKey, React.ReactNode]] : []),
    ...(listing.vin ? [["VIN", "vin-barcode", (
      <span key="vin" className="inline-flex items-center gap-1.5 min-w-0"><span className="font-mono text-[11.5px] truncate">{listing.vin}</span>
        <button onClick={async () => { try { await navigator.clipboard.writeText(listing.vin); toast.success("VIN copied"); } catch { /* unavailable */ } }} aria-label="Copy VIN" className="text-[#64748B] hover:text-[#10202B] shrink-0"><AutoLabelsSpecIcon name="copy" className="w-3.5 h-3.5" accent="currentColor" /></button>
      </span>
    )] as [string, AutoLabelsSpecIconKey, React.ReactNode]] : []),
    ...(spec("Exterior Color") ? [["Exterior", "paint", spec("Exterior Color")] as [string, AutoLabelsSpecIconKey, React.ReactNode]] : []),
    ...(spec("Interior Color") ? [["Interior", "seat", spec("Interior Color")] as [string, AutoLabelsSpecIconKey, React.ReactNode]] : []),
  ];
  return (
    <div className={`${CARD} overflow-hidden`}>
      <div className="relative aspect-[16/10] bg-muted flex items-center justify-center">
        {hero ? <img src={hero} alt={listing.ymm ?? "Vehicle"} className="w-full h-full object-cover" /> : <Car className="w-10 h-10 text-slate-300" />}
        {gallery.length > 1 && <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 text-[11px] font-bold text-white bg-black/55 rounded-lg px-2 py-1"><AutoLabelsSpecIcon name="camera" className="w-3.5 h-3.5" accent="#FFFFFF" /> {gallery.length} Photos</span>}
      </div>
      <div className="p-5">
        <p className="text-[17px] font-extrabold leading-tight text-[#0D1B2A]">{listing.ymm}{listing.trim ? ` ${listing.trim}` : ""}</p>
        {d.price != null && <p className="mt-1"><span className="text-[24px] font-extrabold tracking-tight text-[#0D1B2A]">{fmt$(d.price)}</span><span className="text-[12px] font-semibold text-[#64748B] ml-2">{d.priceLabel}</span></p>}
        {facts.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-[12.5px] text-[#334155]">
            {facts.map((f) => (
              <span key={f.label} className="inline-flex items-center gap-1.5">
                <AutoLabelsSpecIcon name={f.icon} className="w-4 h-4 text-[#3D5876] shrink-0" /> {f.label}
              </span>
            ))}
          </div>
        )}
        {details.length > 0 && (
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 mt-4 pt-4 border-t border-[#F1F5F9]">
            {details.map(([k, icon, v]) => (
              <div key={k} className="min-w-0 flex items-start gap-2">
                <AutoLabelsSpecIcon name={icon} className="w-4 h-4 text-[#3D5876] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-[#94A3B8]">{k}</p>
                  <p className="text-[12.5px] font-semibold text-[#10202B] truncate mt-0.5">{v}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const PriceTransparencyCard = ({ listing, d }: { listing: VehicleListing; d: PassportData }) => {
  const optionsValue = readBuildSheet(listing)?.estValue ?? null;
  const includedCoverage = d.dealerCoverage.find((c) => c.mode === "included" && c.title) ?? null;
  const recap: string[] = [
    ...(d.belowMarket && d.belowMarket > 0 ? [`${fmt$(d.belowMarket)} est. below market`] : []),
    ...(optionsValue ? [`${fmt$(optionsValue)} in factory options`] : []),
    ...(includedCoverage ? [`${includedCoverage.title} included`] : []),
  ].slice(0, 3);
  return (
    <div className={`${CARD} p-5`}>
      <p className="text-[15px] font-bold text-[#0D1B2A]">Price Transparency</p>
      {d.price != null && <p className="mt-2"><span className="text-[22px] font-extrabold tracking-tight text-[#0D1B2A]">{fmt$(d.price)}</span><span className="text-[12px] font-semibold text-[#64748B] ml-2">{d.priceLabel}</span></p>}
      <p className="text-[12.5px] text-[#64748B] leading-relaxed mt-2">Excludes tax, title, registration, and fees.</p>
      {recap.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {recap.map((label) => (
            <span key={label} className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-[12px] font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" /> {label}
            </span>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 mt-4 pt-4 border-t border-[#F1F5F9]">
        {[["Up-Front Pricing", CheckCircle2], ["Secure & Private", Lock], ["Dealer will review", ShieldCheck], ["Vehicle-Specific", Car]].map(([label, Icon]) => (
          <span key={label as string} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#334155]">
            {(() => { const I = Icon as React.ElementType; return <I className="w-3.5 h-3.5 text-[#0B6FEA] shrink-0" />; })()} {label as string}
          </span>
        ))}
      </div>
    </div>
  );
};

const WHAT_NEXT: [string, string][] = [
  ["Submit your payment request", "Tell us a little about yourself and your preferences."],
  ["Our team reviews your request", "A dealership representative will review and confirm details."],
  ["Receive your payment options", "We'll share available terms tailored to this vehicle."],
  ["Choose what works best for you", "Reserve, schedule a test drive, or finalize when ready."],
];

const WhatHappensNextCard = () => (
  <div className={`${CARD} p-5`}>
    <p className="text-[15px] font-bold text-[#0D1B2A]">What happens next?</p>
    <div className="flex items-start gap-4 mt-3">
      <ol className="space-y-3.5 min-w-0 flex-1">
        {WHAT_NEXT.map(([t, s], i) => (
          <li key={t} className="flex items-start gap-2.5">
            <span className="grid place-items-center w-6 h-6 rounded-full bg-[#EAF4FF] text-[#0B6FEA] text-[11px] font-bold shrink-0 mt-0.5">{i + 1}</span>
            <span className="min-w-0">
              <span className="block text-[12.5px] font-bold text-[#10202B] leading-snug">{t}</span>
              <span className="block text-[11.5px] text-[#64748B] mt-0.5 leading-snug">{s}</span>
            </span>
          </li>
        ))}
      </ol>
      <PaymentClipboardIllustration className="w-[130px] sm:w-[170px] shrink-0" />
    </div>
  </div>
);

const TodaysPriceExperience = ({ listing, d }: { listing: VehicleListing; d: PassportData }) => {
  const navigate = useNavigate();
  const copy = useMemo(() => resolveTodaysPrice(listing as unknown as { todays_price_mode?: unknown; todays_price_custom?: unknown }), [listing]);
  const isPreview = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("preview");
  useEffect(() => { if (!isPreview) track(listing, "todays_price_page_viewed", { mode: copy.mode }); }, [listing, isPreview, copy.mode]);

  // A payment is a claim about what the shopper will owe every month. Without
  // a price there is no amount financed, so there is no honest estimate — and
  // "$0/mo · For 72 months" is the least honest form of one, because the term
  // makes the missing number look deliberate. The hooks below stay
  // unconditional (rules of hooks); only the PRESENTATION abstains.
  const priceAvailability = priceAvailabilityFromAmount(d.price);
  const price = priceAvailability.available ? priceAvailability.amount : 0;
  // The shopper's own adjustments, each null until they touch it so the store
  // rule supplies the rest. Kept in state across ordinary rerenders; reset when
  // the vehicle changes, seeded from this session's saved scenario.
  const vehicleKey = listing.vin || listing.slug || listing.id;
  type Adjust = { down: number | null; term: number | null; apr: number | null };
  const fromPrefs = (): Adjust => { const p = readPaymentPrefs(listing); return p ? { down: p.down, term: p.term, apr: p.apr } : { down: null, term: null, apr: null }; };
  const [adjust, setAdjust] = useState<Adjust>(fromPrefs);
  const [adjustFor, setAdjustFor] = useState(vehicleKey);
  if (adjustFor !== vehicleKey) {
    setAdjustFor(vehicleKey);
    setAdjust(fromPrefs());
  }
  const estimatorOn = d.paymentEstimator != null;
  const estimate = useMemo(
    () => resolveEstimate(d.paymentEstimator, { modelYear: d.modelYear, sellingPrice: d.price }, { downPayment: adjust.down, termMonths: adjust.term, aprPercent: adjust.apr }),
    [d.paymentEstimator, d.modelYear, d.price, adjust.down, adjust.term, adjust.apr],
  );
  const est: AvailableEstimate | null = estimate.status === "available" ? estimate : null;
  // The shared price contract still gates the estimate; the store rule then decides.
  const paymentAvailable = canEstimatePayment(priceAvailability) && est != null;
  const controls = d.paymentEstimator?.shopperControls ?? { downPayment: false, term: false, aprOverride: false };
  const safeDown = est?.downPayment ?? 0;
  const term = est?.termMonths ?? 0;
  const apr = est?.aprPercent ?? 0;
  const monthlyExact = est?.monthlyPayment ?? 0;
  const monthly = Math.round(monthlyExact * 100) / 100;
  const financed = est?.amountFinanced ?? 0;
  const aprLabel = est?.aprOverridden ? "Your assumed APR" : "Assumed APR";
  const charges = useMemo(() => chargeTreatment(d.priceIncludesDoc), [d.priceIncludesDoc]);
  const unavailableCopy = priceAvailability.available ? CUSTOMER_UNAVAILABLE_MESSAGE : PAYMENT_UNAVAILABLE_MESSAGE;
  const dueAtSigning = useMemo(() => estimateDueAtSigning({ downPayment: safeDown, firstMonthPayment: monthly }), [safeDown, monthly]);
  const downMax = Math.max(500, Math.ceil(Math.max(price * 0.5, est?.requestedDownPayment ?? 0) / 500) * 500);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [method, setMethod] = useState<"call" | "text" | "email">("text");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; contact?: string; email?: string }>({});
  const [started, setStarted] = useState(false);
  const markStarted = () => { if (!started) { setStarted(true); if (!isPreview) track(listing, "todays_price_form_started"); } };

  // Once the shopper has actually adjusted the payment (down / term / APR),
  // remember their scenario for this vehicle so the passport estimate reflects
  // it on return. Session-scoped, illustrative only — never an offer.
  useEffect(() => {
    if (!started || !copy.showCalculator || !estimatorOn) return;
    savePaymentPrefs(listing, adjust);
  }, [started, copy.showCalculator, estimatorOn, listing, adjust]);

  const emit = (event: string, extra: Record<string, unknown> = {}) => { if (!isPreview) track(listing, event, extra); };

  const submit = async () => {
    // Duplicate-submit guard: any in-flight or already-sent request is ignored
    // so repeated taps can't produce a second lead row.
    if (sending || sent) return;
    const errs: typeof errors = {};
    if (!name.trim()) errs.name = "Enter your full name.";
    if (!email.trim() && !phone.trim()) errs.contact = "Add a phone number or email so the dealership can reach you.";
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = "That email doesn't look right.";
    setErrors(errs);
    if (Object.keys(errs).length) { emit("lead_validation_failed", { fields: Object.keys(errs) }); return; }
    emit("payment_request_submitted", { mode: copy.mode, term: paymentAvailable ? term : null, apr_bucket: paymentAvailable ? Math.round(apr) : null, monthly_bucket: paymentAvailable ? Math.round(monthly / 25) * 25 : null });
    if (isPreview) { setSent(true); return; }
    setSending(true);
    // Preserve the exact calculation the shopper modeled so the dealer sees it.
    const paymentSnapshot: PaymentCalculationSnapshot | null = est ? {
      vin: listing.vin, vehiclePrice: est.sellingPrice, downPayment: safeDown, termMonths: term,
      exampleAprPercent: apr, aprIsVerifiedOffer: false, estMonthlyPayment: monthly,
      amountFinanced: financed, creditTier: null,
      dueAtSigningKnown: dueAtSigning.known, excludedCharges: [...charges.excluded],
      preferredContact: method, calcVersion: PAYMENT_CALC_VERSION, calculatedAt: new Date().toISOString(),
      storeRule: est.ruleLabel, storeAprPercent: est.storeAprPercent, aprIsShopperAssumption: est.aprOverridden,
    } : null;
    try {
      let src = "website";
      let zip = "";
      try {
        if (sessionStorage.getItem("al_visit_src") === "qr") src = "qr_scan";
        zip = sessionStorage.getItem("al_zip") || "";
      } catch { /* storage unavailable */ }
      const terms = copy.showCalculator && paymentAvailable
        ? `Estimated payment ${formatPayment(monthly)}/mo · ${term} mo · ${aprLabel} ${formatApr(apr)} · ${fmt$(safeDown)} down`
        : "";
      const dueLine = paymentAvailable ? `Due at signing (est.) ${fmt$(dueAtSigning.known)} (excl. tax/title/reg)` : "";
      const extras = [`Mode ${copy.mode}`, terms, method ? `Prefers ${method}` : "", zip ? `ZIP ${zip}` : "", dueLine, "via vehicle_passport_todays_price_page"].filter(Boolean).join(" · ");
      const routing = (listing as unknown as { contact_routing?: Record<string, unknown> }).contact_routing || null;
      const basePayload = {
        store_id: listing.store_id, name: name.trim(), email: email.trim() || "", phone: phone.trim() || "",
        vehicle_interest: `${listing.ymm || "Vehicle"} (Today's Price)`,
        vehicle_vin: listing.vin, source: src, status: "new",
        notes: `[intent=todays_price] Passport V2 — Today's Price · ${extras}${message.trim() ? `: ${message.trim()}` : ""}${paymentSnapshot ? `\n[payment_calculation]${JSON.stringify(paymentSnapshot)}` : ""}${smsConsentNoteMarker(method)}`,
      };
      const routedPayload = {
        ...basePayload, sub_source: "contact",
        routing: routing ? { source: "customer_passport", routingTargetType: routing.routingTargetType ?? null, routingTargetId: routing.routingTargetId ?? null, routingReason: routing.routingReason ?? null, displayMode: routing.displayMode ?? null, afterHours: routing.afterHours ?? false } : null,
      };
      type LeadsTable = { from: (t: string) => { insert: (r: unknown) => Promise<{ error: unknown }> } };
      let insErr = (await (supabase as unknown as LeadsTable).from("leads").insert(routedPayload)).error;
      if (insErr) insErr = (await (supabase as unknown as LeadsTable).from("leads").insert(basePayload)).error;
      if (insErr) throw insErr;
      if (method === "text") void recordPassportSmsConsent({ slug: listing.slug, surface: "passport_todays_price", phone: phone.trim(), consentText: contactConsentCopy(d.dealerName || "", "text"), interaction: "submit" });
      trackLeadSubmitted({ storeId: listing.store_id, vehicleId: listing.id, vin: listing.vin, source: src === "qr_scan" ? "window_sticker_qr" : "passport", metadata: { intent: "todays_price", event: "todays_price_form_submitted", mode: copy.mode, monthly: paymentAvailable ? monthly : null, term: paymentAvailable ? term : null, apr: paymentAvailable ? apr : null, down: paymentAvailable ? safeDown : null, calc_version: PAYMENT_CALC_VERSION } });
      supabase.functions.invoke("lead-alert", {
        body: { slug: listing.slug, vin: listing.vin, intent: "todays_price", name: name.trim(), phone: phone.trim() || null, email: email.trim() || null, source: src, sub_source: "contact" },
      }).catch(() => { /* alert failure never blocks the shopper */ });
      emit("payment_request_succeeded", { mode: copy.mode });
      setSent(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      emit("payment_request_failed");
      toast.error("Couldn't send — please call the dealer directly");
    } finally { setSending(false); }
  };

  const q = isPreview ? "?preview=1" : "";

  if (sent) return (
    <div className="max-w-[640px] mx-auto">
      <div className={`${CARD} p-8 text-center`}>
        <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto mb-3" />
        <h2 className="text-[24px] font-extrabold tracking-tight text-[#0D1B2A]">Sent for dealer review</h2>
        <p className="text-[14px] text-[#64748B] mt-2">{d.dealerName || "The dealership"} received your request and will follow up with available payment details.</p>
        <div className="mt-4 mx-auto max-w-sm rounded-xl border border-[#DDE5EE] bg-[#F5F7FA] p-4 text-left text-[13px] text-[#334155]">
          {copy.showCalculator && estimatorOn && (
            <>
              <p className="font-bold text-[#0D1B2A]">{paymentAvailable ? `Estimated payment ${formatPayment(monthly)}/mo · ${term} months` : unavailableCopy}</p>
              {paymentAvailable && (
                <>
                  <p className="mt-1 text-[12px]">{aprLabel} {formatApr(apr)} · {fmt$(safeDown)} down · Est. due at signing {fmt$(dueAtSigning.known)}</p>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">{charges.summary}</p>
                </>
              )}
            </>
          )}
          <p className="mt-1">{name}{phone ? ` · ${phone}` : ""}{email ? ` · ${email}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2 justify-center mt-6">
          <button onClick={() => navigate(resolvePassportBack(window.location.search, listing.slug, isPreview))} className="h-11 px-5 rounded-xl bg-[#0B6FEA] text-white text-sm font-bold inline-flex items-center gap-2"><ChevronLeft className="w-4 h-4" /> Back to Vehicle Passport</button>
          <button onClick={() => navigate(passportForwardPath(listing.slug, "reserve", window.location.search, isPreview))} className="h-11 px-5 rounded-xl border border-[#DDE5EE] text-sm font-bold text-[#334155]">Request Vehicle Hold</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <TrustStrip dealerPhone={d.dealerPhone} />
      <div>
        <h1 className="text-[24px] sm:text-[27px] font-extrabold tracking-tight leading-tight text-[#0D1B2A]">{copy.headline}</h1>
        <p className="text-[13.5px] text-[#64748B] mt-1">{copy.sub}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-6 items-start">
        {/* Left column — VEHICLE FIRST: shopper confirms exact VIN/price/vehicle
            before entering contact details. Order-1 on mobile so the vehicle
            card and price-transparency block sit ABOVE the calculator/form. */}
        <div className="space-y-5 min-w-0 order-1 lg:order-1">
          <VehicleSummaryCard listing={listing} d={d} />
          <PriceTransparencyCard listing={listing} d={d} />
          <div className="hidden lg:block"><WhatHappensNextCard /></div>
        </div>

        {/* Right column */}
        <div className="space-y-5 min-w-0 order-2 lg:order-2">
          {copy.showCalculator && estimatorOn && (
            <div className={`${CARD} p-5 sm:p-6`} data-module="payment-calculator">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <p className="text-[16px] font-bold text-[#0D1B2A]">Build Your Payment</p>
                  <p className="text-[12px] text-[#64748B] mt-0.5">Customize your estimate. {creditImpactCopy(performsCreditInquiry)}</p>
                </div>
                <div className="text-right" aria-live="polite">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-[#94A3B8]">Estimated Payment</p>
                  {paymentAvailable ? (
                    <>
                      <p className="text-[28px] font-extrabold tracking-tight text-[#0B6FEA] leading-none mt-0.5">{formatPayment(monthly)}<span className="text-[14px] font-semibold text-[#64748B]">/mo</span></p>
                      <p className="text-[11px] text-[#64748B] mt-1">For {term} months at {aprLabel} {formatApr(apr)}</p>
                    </>
                  ) : (
                    <p className="text-[12px] font-semibold text-[#64748B] mt-0.5 max-w-[260px]" data-payment-state="unavailable">{unavailableCopy}</p>
                  )}
                </div>
              </div>

              {/* THE WHOLE ESTIMATE, OR NONE OF IT. With no matching store rule,
                  year or price there is no term, APR, down payment or amount
                  financed to show either. */}
              {paymentAvailable && (
                <>
              {/* Excluded charges shown BEFORE interaction — the estimate is
                  materially incomplete without this context. Which charges are
                  listed follows the price basis, so a fee already inside the
                  selling price is never also listed as excluded. */}
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                <p className="text-[12px] font-bold text-[#7C2D12] inline-flex items-center gap-1.5"><Info className="w-3.5 h-3.5" /> Estimate excludes these charges</p>
                <p className="text-[11.5px] text-[#7C2D12] mt-1 leading-snug">Based on the {charges.basis.charAt(0).toLowerCase()}{charges.basis.slice(1)}. Each excluded charge can materially change your monthly payment.</p>
                <ul className="text-[11px] text-[#92400E] mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 list-disc pl-4">
                  {charges.excluded.map((c) => <li key={c}>{c}</li>)}
                </ul>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_220px] gap-6 mt-5">
                <div className="space-y-4 min-w-0">
                  {copy.showDown && controls.downPayment && (
                    <div>
                      <div className="flex justify-between text-[12px] text-[#64748B] mb-1"><label htmlFor="tp-down">Down Payment</label><span className="font-bold text-[#0D1B2A]">{fmt$(safeDown)}</span></div>
                      <input id="tp-down" type="range" min={0} max={downMax} step={500} value={Math.min(safeDown, downMax)} onChange={(e) => { const prev = safeDown; const next = Math.max(0, Number(e.target.value)); setAdjust((a) => ({ ...a, down: next })); markStarted(); emit("payment_recalculated", { field: "down_payment", from: prev, to: next, calc_version: PAYMENT_CALC_VERSION }); }} onPointerUp={() => emit("payment_slider_changed", { down: safeDown })} className="w-full accent-[#0B6FEA]" />
                      {est?.downClamped && <p className="text-[11px] text-[#92400E] mt-1">The down payment can't be more than the {fmt$(price)} selling price, so it is shown as {fmt$(safeDown)}.</p>}
                    </div>
                  )}
                  {copy.showTerm && controls.term && (est?.terms.length ?? 0) > 1 && (
                    <div>
                      <p id="tp-term-label" className="text-[12px] text-[#64748B] mb-1.5">Term</p>
                      <div role="radiogroup" aria-labelledby="tp-term-label" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(est?.terms.length ?? 1, 4)}, minmax(0, 1fr))` }}>{(est?.terms ?? []).map((t) => (
                        <button key={t.months} role="radio" aria-checked={term === t.months} onClick={() => { const prev = term; setAdjust((a) => ({ ...a, term: t.months })); markStarted(); emit("payment_term_selected", { term: t.months }); emit("payment_recalculated", { field: "term", from: prev, to: t.months, calc_version: PAYMENT_CALC_VERSION }); }} className={`h-11 rounded-xl text-[13px] font-semibold border transition-colors ${term === t.months ? "border-[#0B6FEA] bg-[#EAF4FF] text-[#0B6FEA]" : "border-[#DDE5EE] text-[#64748B] hover:border-border"}`}>{t.months} mo</button>
                      ))}</div>
                      {est?.termAdjusted && <p className="text-[11px] text-[#92400E] mt-1" role="status">The term you chose isn't offered for this vehicle, so the dealership's default of {term} months is shown.</p>}
                    </div>
                  )}
                  <div>
                    <div className="flex justify-between text-[12px] text-[#64748B] mb-1"><span>{aprLabel}</span><span className="font-bold text-[#0D1B2A]">{formatApr(apr)}</span></div>
                    {copy.showApr && controls.aprOverride && (
                      <>
                        <label htmlFor="tp-apr" className="sr-only">Your assumed APR</label>
                        <input id="tp-apr" type="range" min={0} max={Math.max(16, Math.ceil(est?.storeAprPercent ?? 0))} step={0.25} value={apr} onChange={(e) => { const prev = apr; const next = Math.max(0, Number(e.target.value)); setAdjust((a) => ({ ...a, apr: next })); markStarted(); emit("payment_recalculated", { field: "example_apr", from: prev, to: next, calc_version: PAYMENT_CALC_VERSION }); }} onPointerUp={() => emit("example_apr_changed", { apr })} className="w-full accent-[#0B6FEA]" />
                        {est?.aprOverridden && <button type="button" onClick={() => setAdjust((a) => ({ ...a, apr: null }))} className="mt-1 text-[11px] font-semibold text-[#0B6FEA] underline">Use the dealership's assumed APR ({formatApr(est?.storeAprPercent ?? 0)})</button>}
                      </>
                    )}
                    <p className="text-[10.5px] text-[#94A3B8] mt-1 leading-snug">{ASSUMED_APR_NOTE}</p>
                  </div>
                </div>

                {/* Breakdown panel — every assumption behind the number, always. */}
                <div className="rounded-xl border border-[#DDE5EE] bg-[#F5F7FA] p-4 self-start">
                  {([
                    ["Selling Price", fmt$(est?.sellingPrice ?? price)],
                    ["Down Payment", `-${fmt$(safeDown)}`],
                    ["Est. Amount Financed", fmt$(financed)],
                    ["Term", `${term} months`],
                    [aprLabel, formatApr(apr)],
                  ] as [string, string][]).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-3 py-1.5 text-[12.5px]">
                      <span className="text-[#64748B]">{k}</span><span className="font-semibold text-[#10202B] tabular-nums">{v}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 pt-2.5 mt-1.5 border-t border-[#DDE5EE]">
                    <span className="text-[12.5px] font-bold text-[#0D1B2A]">Estimated Payment</span>
                    <span className="text-[16px] font-extrabold text-[#0B6FEA] tabular-nums">{formatPayment(monthly)}<span className="text-[11px] font-semibold text-[#64748B]">/mo</span></span>
                  </div>
                  <div className="mt-3 pt-3 border-t border-[#DDE5EE]">
                    <p className="text-[11px] font-bold text-[#0D1B2A]">Estimated cash due at signing</p>
                    {dueAtSigning.components.map((c) => (
                      <div key={c.label} className="flex items-center justify-between gap-2 py-0.5 text-[11.5px]">
                        <span className="text-[#64748B]">{c.label}</span><span className="font-semibold text-[#10202B] tabular-nums">{fmt$(c.amount)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-dashed border-[#DDE5EE]">
                      <span className="text-[11.5px] font-bold text-[#0D1B2A]">Known subtotal</span>
                      <span className="text-[12.5px] font-extrabold text-[#0D1B2A] tabular-nums">{fmt$(dueAtSigning.known)}</span>
                    </div>
                    <p className="text-[10.5px] text-[#94A3B8] mt-1.5 leading-snug">{dueAtSigning.note}</p>
                  </div>
                  {(adjust.down != null || adjust.term != null || adjust.apr != null) && (
                    <button type="button" onClick={() => setAdjust({ down: null, term: null, apr: null })} className="mt-3 text-[12px] font-semibold text-[#0B6FEA] underline">Reset to dealership defaults</button>
                  )}
                </div>
              </div>

                </>
              )}

              {/* Continue-to-dealer-review transition splits calculation from
                  lead submission so abandonment between the two is measurable. */}
              <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3 pt-4 border-t border-[#F1F5F9]">
                <div className="flex-1 min-w-0">
                  {paymentAvailable && (
                    <>
                      <p className="text-[11px] font-bold uppercase tracking-wide text-[#94A3B8]">Your estimate</p>
                      <p className="text-[13px] font-bold text-[#0D1B2A] mt-0.5 truncate">{`${formatPayment(monthly)}/mo · ${term} mo · ${aprLabel} ${formatApr(apr)} · ${fmt$(safeDown)} down`}</p>
                    </>
                  )}
                </div>
                <a href="#tp-form" onClick={() => emit("continue_to_dealer_review_clicked")} className="h-11 px-5 rounded-xl bg-[#0B6FEA] hover:bg-[#0958bd] text-white text-sm font-bold inline-flex items-center justify-center gap-2">Continue to dealer review</a>
              </div>

              <p className="text-[11px] text-[#94A3B8] mt-4">{copy.disclaimer}</p>
            </div>
          )}

          <div id="tp-form" className={`${CARD} p-5 sm:p-6 scroll-mt-24`}>
            <p className="text-[16px] font-bold text-[#0D1B2A]">Get Dealer-Reviewed Payment Details</p>
            <p className="text-[12px] text-[#64748B] mt-0.5">Send this estimate to the dealership and get available payment options for this exact vehicle.</p>
            <div className="mt-4 space-y-3.5" onInput={markStarted}>
              <div>
                <label htmlFor="tp-name" className="block text-[12px] font-semibold text-[#64748B] mb-1">Your Name *</label>
                <div className="relative">
                  <User className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input id="tp-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Full name" aria-invalid={!!errors.name} className={`${field} pl-10 ${errors.name ? "border-red-300" : "border-[#DDE5EE]"}`} />
                </div>
                {errors.name && <p className="text-[12px] text-red-600 mt-1">{errors.name}</p>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="tp-email" className="block text-[12px] font-semibold text-[#64748B] mb-1">Email</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input id="tp-email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" inputMode="email" placeholder="email@example.com" aria-invalid={!!errors.email} className={`${field} pl-10 ${errors.email ? "border-red-300" : "border-[#DDE5EE]"}`} />
                  </div>
                  {errors.email && <p className="text-[12px] text-red-600 mt-1">{errors.email}</p>}
                </div>
                <div>
                  <label htmlFor="tp-phone" className="block text-[12px] font-semibold text-[#64748B] mb-1">Phone</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input id="tp-phone" value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} type="tel" autoComplete="tel" inputMode="tel" placeholder="(555) 555-5555" aria-invalid={!!errors.contact} className={`${field} pl-10 ${errors.contact ? "border-red-300" : "border-[#DDE5EE]"}`} />
                  </div>
                  {errors.contact && <p className="text-[12px] text-red-600 mt-1">{errors.contact}</p>}
                </div>
              </div>
              <div>
                <p className="text-[12px] font-semibold text-[#64748B] mb-1.5">Preferred Contact Method</p>
                <div className="grid grid-cols-3 gap-2">
                  {([["call", "Call", Phone], ["text", "Text", MessageSquare], ["email", "Email", Mail]] as ["call" | "text" | "email", string, React.ElementType][]).map(([key, label, Icon]) => (
                    <button key={key} type="button" aria-pressed={method === key} onClick={() => { setMethod(key); markStarted(); emit("contact_method_selected", { method: key }); }} className={`h-11 rounded-xl text-[13px] inline-flex items-center justify-center gap-1.5 border transition-colors ${method === key ? "bg-[#0B6FEA] border-[#0B6FEA] text-white font-bold" : "border-[#DDE5EE] text-[#64748B] font-semibold hover:border-border"}`}>
                      <Icon className="w-4 h-4" /> {label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#64748B] mt-2 leading-snug">{contactConsentCopy(d.dealerName || "", method)}</p>
              </div>
              <div>
                <label htmlFor="tp-msg" className="block text-[12px] font-semibold text-[#64748B] mb-1">Anything you'd like the dealer to know? <span className="font-normal text-[#94A3B8]">(Optional)</span></label>
                <div className="relative">
                  <PenLine className="w-4 h-4 text-muted-foreground absolute left-3.5 top-3.5 pointer-events-none" />
                  <textarea id="tp-msg" value={message} onChange={(e) => setMessage(e.target.value.slice(0, 500))} rows={2} maxLength={500} placeholder="Tell us about your trade-in, financing goals, or anything else…" className="w-full border rounded-xl px-4 py-3 pl-10 text-sm border-[#DDE5EE] resize-none focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
            </div>
            <button onClick={submit} disabled={sending} className="w-full h-[52px] mt-4 bg-[#0B6FEA] hover:bg-[#0958bd] disabled:opacity-60 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-colors">
              {sending ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <><Send className="w-4 h-4" /> {copy.cta}</>}
            </button>
            <p className="text-[11px] text-[#94A3B8] text-center mt-2.5">By submitting, you agree to be contacted by the dealership about this vehicle.</p>
            <LegalNotice sms className="text-[11px] text-[#94A3B8] text-center mt-1 leading-snug" />
            <p className="text-[11px] text-[#64748B] text-center mt-1 inline-flex w-full items-center justify-center gap-1.5"><Lock className="w-3 h-3 shrink-0" /> {copy.reassurance}</p>
          </div>

          <div className="lg:hidden"><WhatHappensNextCard /></div>
        </div>
      </div>
    </div>
  );
};

export default TodaysPriceExperience;
