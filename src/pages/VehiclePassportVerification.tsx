import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  ChevronLeft, Download, Printer, Share2, CircleCheck, TriangleAlert, CircleAlert,
  Clock, CircleMinus, LayoutDashboard, Database, ListChecks, ExternalLink, Loader2,
  X, ShieldCheck, ChevronDown, ArrowRight, SearchCheck, BadgeCheck, FileWarning,
  ShieldAlert, MoreVertical, ChevronRight, MessageCircle, CalendarCheck, FileMinus,
} from "lucide-react";
import { toast } from "sonner";
import { Helmet } from "react-helmet-async";
import { type VehicleListing } from "@/hooks/useVehicleListing";
import Logo from "@/components/brand/Logo";
import { derivePassport, type PassportData } from "@/lib/passportV2Data";
import {
  deriveVerificationReport, PROVENANCE_LABEL, VERIFICATION_STATUS_LABEL,
  deriveNextSteps, recallHeadline, verificationCountsLine,
  type VerificationReport, type ReportCheck, type VerificationStatus, type EvidenceProvenance,
  isSettledCheck,
  verificationSnapshotKey,
} from "@/lib/passport/verificationSummary";
import { resolvePassportBack } from "@/lib/passportReturn";
import { subjectIcon, incompleteIcon, rankActionable, resolveFinding } from "@/lib/passport/verificationFindings";
import { SourcesShieldIcon, TraceabilityIcon } from "@/lib/passport/verificationIcons";
import { listingHero } from "@/lib/photos";
import { MOCK_LISTING } from "./VehiclePassportV3";
import { usePublicListing } from "@/hooks/usePublicListing";
import VerificationReportDock from "@/components/passport/VerificationReportDock";
import { CARD } from "@/lib/passportTokens";
import { trackCustomerEngagement, type CustomerEngagementEventType } from "@/lib/engagement/customerEngagement";
import { LEGAL_LINKS } from "@/components/legal/legalLinks";

// ──────────────────────────────────────────────────────────────
// VehiclePassportVerification — /v/:slug/verification
//
// The customer-facing AutoLabels Data-Verified Report. Every section reads
// from ONE canonical VerificationReport (see deriveVerificationReport) so the
// arithmetic can never diverge. Exception-first, no score ring: it leads with
// what needs review, then what checked out. Governance is absolute — a pending
// check is never shown as verified, a source conflict is "needs confirmation"
// (not "issue found"), and no reassuring line renders without supporting data.
//
// This file is a PRESENTATION layer over the frozen canonical model. It never
// re-derives a status, count, or finding — it only lays them out.
// ──────────────────────────────────────────────────────────────

// Preview-only review-state fixture (noindex). Lets the amber "review" layout
// be rendered locally at /v/:slug/verification?preview=1&scenario=review without
// polluting the shared MOCK_LISTING (which is the all-verified happy path).
export const MOCK_REVIEW_LISTING = {
  ...MOCK_LISTING,
  condition: "used",
  mileage: 12480,
  mc_attributes: { ...MOCK_LISTING.mc_attributes, carfax_clean_title: null, title_brand: "", owner_count: 1, accident_count: 0 },
  recall_status: "clear",
  open_recall_count: 1,
  recall_check: {
    checked_at: "2026-07-10T00:00:00Z", has_open: true, do_not_drive: false,
    campaigns: [{ campaignNumber: "25V-118", component: "Rear view camera", summary: "The rearview image may fail to display.", remedy: "Dealers will update the software free of charge." }],
  },
};

const STATUS_UI: Record<VerificationStatus, { label: string; icon: React.ElementType; fg: string; bg: string; ring: string }> = {
  verified:          { label: "Verified",          icon: CircleCheck,   fg: "text-[#16A34A]", bg: "bg-emerald-50", ring: "border-emerald-200" },
  dealer_attested:   { label: "Dealer attested",   icon: ShieldCheck,   fg: "text-[#0F766E]", bg: "bg-teal-50",    ring: "border-teal-200" },
  needs_attention:   { label: "Needs attention",   icon: CircleAlert,   fg: "text-[#DC2626]", bg: "bg-red-50",     ring: "border-red-200" },
  needs_confirmation:{ label: "Needs confirmation", icon: TriangleAlert, fg: "text-[#D97706]", bg: "bg-amber-50",   ring: "border-amber-200" },
  pending:           { label: "Pending",           icon: Clock,         fg: "text-[#64748B]", bg: "bg-slate-100",  ring: "border-slate-200" },
  unavailable:       { label: "Unavailable",       icon: CircleMinus,   fg: "text-[#94A3B8]", bg: "bg-slate-100",  ring: "border-slate-200" },
};

const PROVENANCE_ORDER: EvidenceProvenance[] = ["oem", "government", "independent_history", "live_market", "dealer_provided", "autolabels_derived"];

const NAV = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "attention", label: "Needs attention", icon: TriangleAlert },
  { key: "verified", label: "Verified checks", icon: CircleCheck },
  { key: "sources", label: "Data sources", icon: Database },
  { key: "next", label: "What's next", icon: ListChecks },
] as const;

// Hero tone comes straight from the canonical banner.tone — never re-derived.
const HERO_TONE: Record<string, { bg: string; border: string; icon: React.ElementType; iconCls: string; chip: string; eyebrow: string }> = {
  green:   { bg: "bg-emerald-50", border: "border-emerald-200", icon: CircleCheck,   iconCls: "text-[#16A34A]", chip: "bg-emerald-100 text-[#15803D]", eyebrow: "Verification complete" },
  amber:   { bg: "bg-amber-50",   border: "border-amber-200",   icon: TriangleAlert, iconCls: "text-[#D97706]", chip: "bg-amber-100 text-[#B45309]", eyebrow: "Review before purchase" },
  red:     { bg: "bg-red-50",     border: "border-red-200",     icon: CircleAlert,   iconCls: "text-[#DC2626]", chip: "bg-red-100 text-[#B91C1C]", eyebrow: "Review before purchase" },
  neutral: { bg: "bg-slate-50",   border: "border-slate-200",   icon: ShieldCheck,   iconCls: "text-[#64748B]", chip: "bg-slate-200 text-[#475569]", eyebrow: "Verification status" },
};

const dateLabel = (iso: string | null | undefined): string | null =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;

const ORDER: VerificationStatus[] = ["verified", "dealer_attested", "needs_attention", "needs_confirmation", "pending", "unavailable"];

// The full status arithmetic, EVERY non-zero status included (unavailable too).
// Presentation-only — reads the canonical counts, derives nothing.
const statusSegments = (report: VerificationReport): { status: VerificationStatus; count: number }[] => {
  const counts: Record<VerificationStatus, number> = {
    verified: report.verifiedChecks,
    dealer_attested: report.dealerAttestedChecks ?? 0,
    needs_attention: report.needsAttentionChecks,
    needs_confirmation: report.needsConfirmationChecks,
    pending: report.pendingChecks,
    unavailable: report.unavailableChecks,
  };
  return ORDER.map((status) => ({ status, count: counts[status] })).filter((s) => s.count > 0);
};

const StatusPills = ({ report }: { report: VerificationReport }) => (
  <div className="flex flex-wrap items-center gap-2">
    {statusSegments(report).map(({ status, count }) => {
      const ui = STATUS_UI[status];
      return (
        <span key={status} className={`inline-flex items-center gap-1.5 rounded-full border ${ui.ring} bg-white px-2.5 py-1 text-[12.5px] font-semibold text-[#0F172A]`}>
          <ui.icon className={`w-3.5 h-3.5 ${ui.fg}`} aria-hidden="true" />
          <span className={ui.fg}>{count}</span> {ui.label}
        </span>
      );
    })}
  </div>
);

// One evidence row; a null value is shown as an honest "not available" line,
// never a fabricated value.
const EvidenceRow = ({ label, value }: { label: string; value: string | null }) => (
  <div className="flex items-start justify-between gap-4 py-1.5 text-[12.5px]">
    <span className="text-[#64748B] shrink-0">{label}</span>
    <span className={`text-right ${value ? "text-[#0F172A] font-medium" : "text-[#94A3B8] italic"}`}>{value ?? "Not available from current sources"}</span>
  </div>
);

interface CheckCardProps {
  check: ReportCheck;
  expanded: boolean;
  onToggleEvidence: () => void;
  onAskDealer?: () => void;
}

// Secondary exception (e.g. pending Title & Brand). Deliberately lighter than the
// decision hero so the visual weight steps down: hero → this card → unavailable row.
const ExceptionCard = ({ check, expanded, onToggleEvidence, onAskDealer }: CheckCardProps) => {
  const ui = STATUS_UI[check.status];
  return (
    <div className={`rounded-2xl border ${ui.ring} ${ui.bg} p-4 sm:p-5 print:break-inside-avoid`}>
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shrink-0 border border-black/5"><ui.icon className={`w-5 h-5 ${ui.fg}`} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className={`text-[11px] font-bold uppercase tracking-wide ${ui.fg}`}>{ui.label}</p>
          <h3 className="text-[15.5px] font-bold text-[#0F172A] leading-snug mt-0.5">{exceptionHeadline(check)}</h3>
          {check.finding && <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">{check.finding}</p>}
          {!check.finding && check.status === "pending" && (
            <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">This check has not completed. Pending is not a finding either way: it does not show a problem, and it does not rule one out.</p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-[11.5px] text-[#94A3B8]">
            <span>Source: {sourceLabelFor(check)}</span>
            {check.checkedAt && <span>Last checked <time dateTime={check.checkedAt}>{dateLabel(check.checkedAt)}</time></span>}
          </div>
          <div className="flex flex-wrap gap-2 mt-3 print:hidden">
            <button onClick={onToggleEvidence} aria-expanded={expanded} className="h-9 px-3.5 rounded-lg border border-[#E6E8EC] bg-white text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5 hover:border-[#2563EB]">
              View evidence <ChevronDown className={`w-3.5 h-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
            </button>
            {onAskDealer && (
              <button onClick={onAskDealer} className="h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5">Ask the dealer</button>
            )}
          </div>
          {expanded && (
            <div className="mt-3 rounded-xl border border-black/5 bg-white p-4 divide-y divide-[#F1F5F9]">
              {check.evidence.map((e) => <EvidenceRow key={e.label} label={e.label} value={e.value} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// A verified check in the "What checked out" grid. Closed by default with a
// consistent floor height and a bottom-pinned trigger. When expanded it spans
// the full grid row (md:col-span-2 — the parent grid reorders it to the front)
// and re-lays out as a wide record: the plain-language customer result first,
// then a two-column key/value evidence table, then a provenance strip. Only one
// card is ever expanded (single expandedKey in the parent), so the grid can
// never collapse into a skinny vertical column.
const VerifiedCard = ({ check, expanded, onToggleEvidence }: CheckCardProps) => {
  const ui = STATUS_UI.verified;
  const panelId = `evidence-panel-${check.key}`;
  const triggerId = `evidence-trigger-${check.key}`;
  const checked = check.checkedAt ? dateLabel(check.checkedAt) : null;

  if (expanded) {
    return (
      <article data-status={check.status} data-expanded="true" className={`${CARD} md:col-span-2 flex flex-col p-5`}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0 border border-emerald-100"><ui.icon className={`w-5 h-5 ${ui.fg}`} aria-hidden="true" /></span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-[#15803D]"><ui.icon className="w-3 h-3" aria-hidden="true" />Verified</span>
            <h3 className="text-[16.5px] font-bold text-[#0F172A] truncate">{check.name}</h3>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <ProvenanceTag provenance={check.provenance} />
            {checked && <span className="text-[11.5px] text-[#94A3B8] whitespace-nowrap hidden sm:inline">Checked {checked}</span>}
            <button id={triggerId} type="button" onClick={onToggleEvidence} aria-expanded aria-controls={panelId} className="text-[12.5px] font-semibold text-[#2563EB] inline-flex items-center gap-1 hover:underline print:hidden">
              Hide evidence <ChevronDown className="w-3.5 h-3.5 rotate-180" />
            </button>
          </div>
        </div>
        <div id={panelId} role="region" aria-labelledby={triggerId} className="mt-4">
          {check.finding && (
            <>
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#94A3B8]">Customer result</p>
              <p className="text-[13.5px] text-[#334155] mt-1 leading-relaxed max-w-[70ch]">{check.finding}</p>
            </>
          )}
          {check.evidence.length > 0 && (
            <dl className="mt-4 rounded-xl border border-[#EEF1F4] overflow-hidden divide-y divide-[#F1F5F9]">
              {check.evidence.map((e) => (
                <div key={e.label} className="grid grid-cols-1 sm:grid-cols-[200px_minmax(0,1fr)]">
                  <dt className="bg-[#fafbfc] px-4 py-2.5 text-[12.5px] font-semibold text-[#64748B]">{e.label}</dt>
                  <dd className="px-4 py-2.5 text-[13px] text-[#0F172A] tabular-nums break-words">{e.value ?? <span className="text-[#94A3B8]">Not available from current sources</span>}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50/60 border border-emerald-100 px-3 py-2 text-[12px] text-[#15803D]">
            <ui.icon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Verified against {sourceLabelFor(check)} data{checked ? ` · Checked ${checked}` : ""}.</span>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article data-status={check.status} data-expanded="false" className={`${CARD} p-5 flex flex-col min-h-[196px]`}>
      <div className="flex items-center justify-between gap-3">
        <span className="w-11 h-11 rounded-2xl bg-emerald-50 flex items-center justify-center shrink-0 border border-emerald-100"><ui.icon className={`w-6 h-6 ${ui.fg}`} aria-hidden="true" /></span>
        <ProvenanceTag provenance={check.provenance} />
      </div>
      <h3 className="text-[16.5px] font-bold text-[#0F172A] mt-3 leading-snug">{check.name}</h3>
      {check.finding && <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">{check.finding}</p>}
      <div className="mt-auto pt-4 border-t border-[#EEF1F4] flex items-center justify-between gap-2 text-[11.5px] text-[#94A3B8]">
        <span>{sourceLabelFor(check)}</span>
        {checked && <span>Checked <time dateTime={check.checkedAt!}>{checked}</time></span>}
      </div>
      <button id={triggerId} type="button" onClick={onToggleEvidence} aria-expanded={false} aria-controls={panelId} className="mt-3 self-start text-[12.5px] font-semibold text-[#2563EB] inline-flex items-center gap-1 hover:underline print:hidden">
        View evidence <ChevronDown className="w-3.5 h-3.5" />
      </button>
    </article>
  );
};

const ProvenanceTag = ({ provenance }: { provenance: EvidenceProvenance }) => (
  <span className="text-[10.5px] font-semibold text-[#64748B] bg-slate-100 rounded-md px-2 py-0.5">{PROVENANCE_LABEL[provenance]}</span>
);

// What IS on record for a check that could not be verified: the reported
// mileage, the VIN, or the dealership's general title policy. Shown as the
// dealer's or listing's own data, never as a verified result.
const unavailableNote = (c: ReportCheck): string | null =>
  c.finding ?? (c.key === "title" ? c.evidence.find((e) => e.label === "Dealer policy")?.value ?? null : null);

const exceptionHeadline = (check: ReportCheck): string => {
  switch (check.key) {
    case "recall":
      return recallHeadline(check);
    case "title":
      return check.status === "needs_attention" ? "Title brand on record"
        : check.status === "unavailable" ? "Title record not available"
        : check.status === "dealer_attested" ? "Title reviewed by the dealer"
        : "Title and brand check pending";
    case "vin":
      return check.status === "needs_confirmation" ? "Vehicle identity needs confirmation"
        : check.status === "pending" ? "VIN decode pending" : "VIN on record, identity decode not verified";
    case "odometer":
      return check.status === "needs_attention" ? "Possible odometer rollback reported"
        : check.status === "needs_confirmation" ? "Mileage records require review"
        : "Odometer history not independently verified";
    case "history": return "Reported accident history";
    default: return check.status === "pending" ? `${check.name} pending`
      : check.status === "unavailable" ? `${check.name} not available`
      : check.status === "needs_confirmation" ? `${check.name} needs confirmation` : `${check.name} needs review`;
  }
};

// Names the independent families that actually answered, from the report —
// never a hard-coded list (L02). Dealer statements are named separately.
const independentSourceSentence = (report: VerificationReport): string => {
  const names = report.sources.filter((s) => s.family !== "dealer").map((s) => s.label);
  const count = report.sourceCount;
  const list = names.length ? ` (${names.join(", ")})` : "";
  const dealer = report.dealerSourceUsed ? " The dealer's own statements are shown separately and are not counted as independent sources." : "";
  return `${count} independent source ${count === 1 ? "family" : "families"}${list} returned data for this VIN.${dealer}`;
};

const FAMILY_SHORT: Record<string, string> = {
  oem_vin: "OEM / VIN decode", vehicle_history: "Vehicle history", nhtsa: "NHTSA recalls",
  live_market: "Live market data", oem_warranty: "OEM warranty", dealer: "Dealer-provided",
};
const sourceLabelFor = (check: ReportCheck): string => FAMILY_SHORT[check.family] ?? check.family;

const conditionBadge = (listing: VehicleListing): string | null => {
  const c = String((listing as unknown as { condition?: string }).condition || "").toLowerCase();
  if (!c) return null;
  if (c === "new") return "New";
  if (c.includes("certified") || c === "cpo") return "Certified Pre-Owned";
  if (c === "used") return "Used";
  return c.charAt(0).toUpperCase() + c.slice(1);
};

// ── Loading / error shells ──────────────────────────────────────────────────
const Skeleton = () => (
  <div className="min-h-[100svh] bg-[#F6F7F9] px-5 lg:px-8 py-8" aria-busy="true" aria-label="Loading verification report">
    <div className="h-6 w-48 bg-slate-200 rounded-lg animate-pulse" />
    <div className="mt-6 h-24 w-full max-w-3xl bg-slate-200/70 rounded-2xl animate-pulse" />
    <div className="mt-5 grid gap-4 max-w-3xl">
      {[0, 1, 2].map((i) => <div key={i} className="h-28 bg-slate-200/60 rounded-2xl animate-pulse" />)}
    </div>
  </div>
);

const NeutralState = ({ title, body, onRetry, onBack }: { title: string; body: string; onRetry?: () => void; onBack: () => void }) => (
  <div className="min-h-[100svh] flex items-center justify-center px-6 bg-[#F6F7F9]">
    <div className="text-center max-w-md">
      <span className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto"><ShieldCheck className="w-7 h-7 text-slate-400" /></span>
      <h1 className="text-xl font-bold text-[#0F172A] mt-4">{title}</h1>
      <p className="text-sm text-[#64748B] mt-2 leading-relaxed">{body}</p>
      <div className="flex items-center justify-center gap-3 mt-5">
        {onRetry && <button onClick={onRetry} className="h-10 px-4 rounded-xl bg-[#2563EB] text-white text-[13px] font-bold">Try again</button>}
        <button onClick={onBack} className="h-10 px-4 rounded-xl border border-[#E6E8EC] bg-white text-[13px] font-bold text-[#0F172A]">Back to Vehicle Passport</button>
      </div>
    </div>
  </div>
);

// ── Mobile (compact) presentation ───────────────────────────────────────────
// A phone-first layout for the SAME canonical VerificationReport. It re-lays out
// the frozen model into a long scroll (verdict → problem → proof summary →
// evidence sheets) and reuses every handler the desktop report already owns. It
// derives NO status or count of its own — pending stays pending, unavailable
// stays unavailable, a conflict stays "needs confirmation". Rendered only at
// ≤767px; ≥768px keeps the untouched desktop report.

const useCompactViewport = (): boolean => {
  const query = "(max-width: 767px)";
  const read = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [compact, setCompact] = useState<boolean>(read);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setCompact(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return compact;
};

// Per-check outcome word for the completed rows — precise evidence language, not
// a blanket "Verified". Non-verified checks fall back to the canonical status
// label so a pending/unavailable row can never read as a pass.
const OUTCOME_LABEL: Record<string, string> = {
  vin: "Matched", ownership: "Record found", odometer: "No conflict",
  market: "Estimate available", warranty: "Coverage info", title: "No brand found",
  history: "No accidents", recall: "No recalls",
};
const outcomeLabel = (c: ReportCheck): string =>
  c.status === "verified" ? (OUTCOME_LABEL[c.key] ?? "Verified") : VERIFICATION_STATUS_LABEL[c.status];

const supportingLine = (c: ReportCheck): string =>
  c.status === "pending" ? "Pending · No result returned yet"
  : c.status === "unavailable" ? "Not available · Not independently verified"
  : c.status === "needs_confirmation" ? "Sources disagree · Confirm with dealer"
  : c.status === "needs_attention" ? "Needs your attention"
  : "Checked";

// A calm, phone-sized bottom sheet: slides up, drag handle, focus trapped, closes
// on Escape / backdrop, restores focus to the row that opened it. Honors
// prefers-reduced-motion by dropping the slide transition.
const BottomSheet = ({
  open, title, onClose, children,
}: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<Element | null>(null);
  const [shown, setShown] = useState(false);
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = typeof document !== "undefined" ? document.activeElement : null;
    setShown(false);
    const raf = requestAnimationFrame(() => { setShown(true); panelRef.current?.focus(); });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (returnFocusRef.current instanceof HTMLElement) returnFocusRef.current.focus();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/45" onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative w-full max-w-[520px] bg-white rounded-t-[22px] max-h-[88svh] flex flex-col outline-none shadow-[0_-8px_40px_rgba(15,23,42,0.18)] ${reduced ? "" : "transition-transform duration-200 ease-out"} ${shown || reduced ? "translate-y-0" : "translate-y-full"}`}
      >
        <div className="pt-2.5 pb-1 flex justify-center shrink-0"><span className="h-1.5 w-10 rounded-full bg-slate-300" /></div>
        <div className="px-5 pb-2 flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-[17px] font-bold text-[#0F172A] leading-snug">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[#64748B] hover:bg-slate-100 shrink-0"><X className="w-5 h-5" /></button>
        </div>
        <div className="px-5 pb-[max(20px,env(safe-area-inset-bottom))] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

// Evidence sheet body for a single check — reuses the canonical evidence fields;
// a null value reads "Not available from current sources", never a fabricated one.
const CheckSheetBody = ({ check, onAskDealer }: { check: ReportCheck; onAskDealer?: () => void }) => {
  const ui = STATUS_UI[check.status];
  const meaning = check.finding
    ?? (check.status === "pending"
      ? "This check has not returned a result yet. Pending is not a finding either way: it does not show a problem, and it does not rule one out."
      : check.status === "unavailable"
        ? "Not independently verified — the available records do not establish a result. Unavailable information is neither a positive nor a negative finding."
        : "");
  return (
    <div className="space-y-4 pb-1">
      <span className={`inline-flex items-center gap-1.5 rounded-full border ${ui.ring} ${ui.bg} px-2.5 py-1 text-[12.5px] font-bold ${ui.fg}`}>
        <ui.icon className="w-4 h-4" aria-hidden="true" /> {ui.label}
      </span>
      {meaning && <p className="text-[14px] text-[#334155] leading-relaxed">{meaning}</p>}
      {check.key === "market" && (
        <p className="text-[12.5px] text-[#64748B] leading-relaxed">Market values are estimates based on comparable listings, not an appraisal.</p>
      )}
      {check.key === "warranty" && (
        <p className="text-[12.5px] text-[#64748B] leading-relaxed">Shows factory coverage on record. Any remaining-coverage figure is an estimate — confirm exact terms with the dealer.</p>
      )}
      <div className="rounded-xl border border-[#E6EAF0] bg-[#FAFBFC] divide-y divide-[#F1F5F9] px-4">
        {check.evidence.map((e) => (
          <div key={e.label} className="flex items-start justify-between gap-4 py-2.5 text-[13px]">
            <span className="text-[#64748B] shrink-0">{e.label}</span>
            <span className={`text-right ${e.value ? "text-[#0F172A] font-medium" : "text-[#94A3B8] italic"}`}>{e.value ?? "Not available from current sources"}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#94A3B8]">
        <span>Source: {sourceLabelFor(check)}</span>
        <span>{PROVENANCE_LABEL[check.provenance]}</span>
        {check.checkedAt && <span>Checked <time dateTime={check.checkedAt}>{dateLabel(check.checkedAt)}</time></span>}
      </div>
      {onAskDealer && (
        <button onClick={onAskDealer} className="w-full min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[15px] font-bold inline-flex items-center justify-center gap-2">
          <MessageCircle className="w-5 h-5" /> Ask the dealer
        </button>
      )}
    </div>
  );
};

interface MobileProps {
  report: VerificationReport;
  listing: VehicleListing;
  pdfState: "idle" | "working" | "done" | "error";
  reportGenerated: string;
  reportId: string;
  liveUrl: string;
  onBack: () => void;
  onPrint: () => void;
  onDownloadPdf: () => void;
  onAskRecall: () => void;
  askDealerFor: (check: ReportCheck) => () => void;
  onContact: () => void;
  track: (eventType: CustomerEngagementEventType, meta?: Record<string, unknown>) => void;
}

const MobileVerification = ({
  report, listing, pdfState, reportGenerated, reportId, liveUrl,
  onBack, onPrint, onDownloadPdf, onAskRecall, askDealerFor, onContact, track,
}: MobileProps) => {
  const [sheetKey, setSheetKey] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const recallCheck = report.checks.find((c) => c.key === "recall");
  const recallIsException = !!recallCheck && recallCheck.status !== "verified";
  const attentionCount = report.needsAttentionChecks + report.needsConfirmationChecks;
  // Pending before Unavailable — matches the summary grid order; a potentially
  // temporary state leads.
  const incompleteRows = report.checks
    .filter((c) => (c.status === "pending" || c.status === "unavailable") && c.key !== "recall")
    .sort((a, b) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1));
  const completedRows = report.checks.filter((c) => isSettledCheck(c.status));

  // Highest-priority actionable finding drives the sticky CTA + finding order.
  const rankedActionable = rankActionable(report.checks);
  const topFinding = rankedActionable[0];
  const ctaLabel = topFinding ? `Ask About ${resolveFinding(topFinding).contextLabel}` : "Ask the Dealer";
  const onCtaClick = topFinding ? askDealerFor(topFinding) : onContact;

  const vinTail = listing.vin ? listing.vin.slice(-6) : null;
  const lastChecked = report.lastCheckedAt ? dateLabel(report.lastCheckedAt) : null;
  const recallCheckedLabel = recallCheck?.checkedAt ? dateLabel(recallCheck.checkedAt) : lastChecked;

  const bannerHeading = attentionCount > 0
    ? `${attentionCount} item${attentionCount === 1 ? "" : "s"} need${attentionCount === 1 ? "s" : ""} your attention`
    : report.banner.heading;
  // Green only when the canonical banner is green (every check settled); a
  // report with unavailable or pending checks and nothing to act on is neutral.
  const bannerCalm = report.banner.tone === "green";
  const bannerNeutral = report.banner.tone === "neutral";
  // Verdict breakdown reads the SAME terms and counts as the status grid, so the
  // two can never conflict — completed · attention · pending · unavailable.
  // One status inventory (L02): every non-zero status, dealer attestation
  // included, so the line always adds up to the total number of checks.
  const bannerSupport = verificationCountsLine(report);

  const FAMILY_TAG: Record<string, string> = {
    oem_vin: "OEM", nhtsa: "Government", vehicle_history: "History",
    live_market: "Market", oem_warranty: "Warranty", dealer: "Dealer",
  };
  const sourceFamilies = Array.from(new Set(report.sources.map((s) => FAMILY_TAG[s.family] ?? s.label)));

  const openCheck = (c: ReportCheck) => { setSheetKey(c.key); track("verification_evidence_opened", { check_id: c.key, status: c.status }); };
  const openRecallDetails = () => { if (recallCheck) { setSheetKey("recall"); track("verification_official_source_opened", { check_id: "recall", source: "nhtsa" }); } };
  const openSources = () => { setSourcesOpen(true); track("verification_methodology_opened", {}); };
  const openTrace = () => { setTraceOpen(true); track("verification_traceability_opened", { report_id: reportId }); };
  const verifyLive = () => { track("verification_report_verified", { report_id: reportId }); if (typeof window !== "undefined") window.open(liveUrl, "_blank", "noopener,noreferrer"); };
  const activeSheetCheck = sheetKey ? report.checks.find((c) => c.key === sheetKey) : undefined;

  const STATUS_TILES: { label: string; count: number; icon: React.ElementType; fg: string; bg: string }[] = [
    // "Verified" is independent verification only; a dealer statement is named
    // as such and never folded into this count (L02).
    { label: (report.dealerAttestedChecks ?? 0) > 0 ? `Verified (+${report.dealerAttestedChecks} dealer attested)` : "Verified", count: report.verifiedChecks, icon: CircleCheck, fg: "text-[#16A34A]", bg: "bg-emerald-50" },
    { label: "Attention", count: attentionCount, icon: TriangleAlert, fg: "text-[#D97706]", bg: "bg-amber-50" },
    { label: "Pending", count: report.pendingChecks, icon: Clock, fg: "text-[#2563EB]", bg: "bg-blue-50" },
    { label: "Unavailable", count: report.unavailableChecks, icon: FileMinus, fg: "text-[#64748B]", bg: "bg-slate-100" },
  ];

  return (
    <div className="min-h-[100svh] bg-[#F4F6FA] text-[#0D1B2A] print:hidden" style={{ fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif" }}>
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-[#E6EAF0] h-[56px] flex items-center justify-between px-1.5">
        <button onClick={onBack} className="h-11 pl-1 pr-2 rounded-lg inline-flex items-center gap-1 text-[#0D1B2A] active:bg-slate-100">
          <ChevronLeft className="w-[22px] h-[22px]" strokeWidth={2} />
          <span className="text-[14px] font-semibold">Back to Passport</span>
        </button>
        <div className="shrink-0"><Logo variant="full" size={18} /></div>
        <div className="flex items-center">
          <button onClick={() => setMenuOpen((v) => !v)} aria-label="More actions" aria-expanded={menuOpen} className="w-11 h-11 rounded-lg inline-flex items-center justify-center text-[#0D1B2A] active:bg-slate-100"><MoreVertical className="w-[21px] h-[21px]" strokeWidth={1.9} /></button>
        </div>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
            <div className="absolute right-2 top-[52px] z-50 w-52 rounded-xl border border-[#E6EAF0] bg-white shadow-xl py-1.5">
              {[
                { label: "Print report", icon: Printer, fn: onPrint },
                { label: "Download PDF", icon: Download, fn: onDownloadPdf },
              ].map((it) => (
                <button key={it.label} onClick={() => { setMenuOpen(false); it.fn(); }} className="w-full min-h-[44px] px-4 flex items-center gap-3 text-[14px] font-semibold text-[#0D1B2A] hover:bg-slate-50">
                  <it.icon className="w-[18px] h-[18px] text-[#2563EB]" /> {it.label}
                </button>
              ))}
            </div>
          </>
        )}
      </header>

      <main className="px-4 pt-5 pb-32 space-y-5">
        {/* Vehicle identity */}
        <section>
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#2563EB]">Vehicle data verification</p>
          <h1 className="text-[23px] font-bold leading-tight tracking-[-0.01em] mt-1">{listing.ymm}{listing.trim ? ` ${listing.trim}` : ""}</h1>
          <p className="text-[14px] text-[#64748B] mt-1">
            {vinTail ? `VIN ending ${vinTail}` : "VIN unavailable"}{listing.mileage != null ? ` · ${listing.mileage.toLocaleString()} mi` : ""}
          </p>
          <p className="text-[13px] text-[#64748B] mt-1.5 inline-flex items-center gap-1.5"><CalendarCheck className="w-[18px] h-[18px] text-[#94A3B8]" /> Checked {reportGenerated}</p>
          <p className="text-[12.5px] text-[#94A3B8] mt-1">Report ID {reportId}</p>
        </section>

        {/* Overall-result banner */}
        <section className={`rounded-2xl bg-white border border-[#E6EAF0] ${bannerCalm ? "border-l-4 border-l-[#16A34A]" : bannerNeutral ? "border-l-4 border-l-[#94A3B8]" : "border-l-4 border-l-[#D97706]"} p-4 flex items-center gap-3.5`} aria-live="polite">
          <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${bannerCalm ? "bg-emerald-50" : bannerNeutral ? "bg-slate-100" : "bg-amber-50"}`}>
            {bannerCalm ? <ShieldCheck className="w-6 h-6 text-[#16A34A]" strokeWidth={1.9} /> : bannerNeutral ? <ShieldCheck className="w-6 h-6 text-[#64748B]" strokeWidth={1.9} /> : <ShieldAlert className="w-6 h-6 text-[#D97706]" strokeWidth={1.9} />}
          </span>
          <div className="min-w-0">
            <p className="text-[18px] font-bold leading-snug">{bannerHeading}</p>
            <p className="text-[13.5px] text-[#64748B] mt-0.5">{bannerSupport}</p>
          </div>
        </section>

        {/* 2×2 status summary */}
        <section className="rounded-2xl bg-white border border-[#E6EAF0] grid grid-cols-2">
          {STATUS_TILES.map((t, i) => (
            <div key={t.label} className={`flex items-center gap-3 px-4 py-3.5 min-h-[48px] ${i % 2 === 0 ? "border-r" : ""} ${i < 2 ? "border-b" : ""} border-[#EEF1F4]`}>
              <span className={`w-10 h-10 rounded-full ${t.bg} flex items-center justify-center shrink-0`}><t.icon className={`w-[24px] h-[24px] ${t.fg}`} strokeWidth={2} aria-hidden="true" /></span>
              <div className="leading-tight">
                <p className="text-[18px] font-bold tabular-nums">{t.count}</p>
                <p className="text-[13px] text-[#64748B]">{t.label}</p>
              </div>
            </div>
          ))}
        </section>

        {/* Open-recall card — the only large attention card on the page */}
        {recallIsException && recallCheck && (
          <section className="rounded-2xl bg-[#FFF9EF] border border-amber-200/80 p-4">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-white border border-amber-200 flex items-center justify-center shrink-0"><ShieldAlert className="w-7 h-7 text-[#D97706]" strokeWidth={2} aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-[#B45309]">{recallCheck.status === "needs_confirmation" ? "Needs confirmation" : recallCheck.status === "needs_attention" ? "Needs attention" : "Not verified"}</p>
                <h2 className="text-[19px] font-bold text-[#0F172A] leading-snug mt-0.5">{exceptionHeadline(recallCheck)}</h2>
                {recallCheck.finding && <p className="text-[14px] text-[#475569] mt-1.5 leading-relaxed">{recallCheck.finding}</p>}
                <p className="text-[12px] text-[#94A3B8] mt-2">NHTSA{recallCheckedLabel ? ` · Checked ${recallCheckedLabel}` : ""}</p>
                <p className="text-[12px] text-[#94A3B8]">Official government source</p>
              </div>
            </div>
            <div className="mt-4 space-y-2.5">
              <button onClick={onAskRecall} className="w-full min-h-[52px] rounded-xl bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2">
                <MessageCircle className="w-[21px] h-[21px]" /> Ask About This Recall
              </button>
              <button onClick={openRecallDetails} className="w-full min-h-[50px] rounded-xl border border-[#2563EB] bg-white text-[#2563EB] text-[15px] font-semibold inline-flex items-center justify-center gap-2">View Official Recall Details</button>
            </div>
          </section>
        )}

        {/* Incomplete checks */}
        {incompleteRows.length > 0 && (
          <section>
            <h2 className="text-[17px] font-semibold px-1 mb-2">Incomplete checks</h2>
            <div className="rounded-2xl bg-white border border-[#E6EAF0] divide-y divide-[#EEF1F4] overflow-hidden">
              {incompleteRows.map((c) => {
                const Icon = incompleteIcon(c.status);
                const iconTint = c.status === "pending" ? "bg-blue-50 text-[#2563EB]" : "bg-slate-100 text-[#64748B]";
                const statusFg = c.status === "pending" ? "text-[#2563EB]" : "text-[#64748B]";
                return (
                  <button key={c.key} onClick={() => openCheck(c)} className="w-full min-h-[60px] px-4 py-3 flex items-center gap-3 text-left active:bg-slate-50">
                    <span className={`w-10 h-10 rounded-xl ${iconTint} flex items-center justify-center shrink-0`}><Icon className="w-[25px] h-[25px]" strokeWidth={1.9} aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-[#0F172A] leading-snug">{c.name}</p>
                      <p className="text-[13px] text-[#64748B] mt-0.5">{supportingLine(c)}</p>
                    </div>
                    <span className={`text-[13.5px] font-semibold ${statusFg} shrink-0`}>{c.status === "unavailable" ? "Unavailable" : VERIFICATION_STATUS_LABEL[c.status]}</span>
                    <ChevronRight className="w-[19px] h-[19px] text-[#94A3B8] shrink-0" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Checks completed */}
        {completedRows.length > 0 && (
          <section>
            <h2 className="text-[17px] font-semibold px-1 mb-2">{(report.dealerAttestedChecks ?? 0) > 0 ? "Verified and dealer attested" : "Verified"}</h2>
            <div className="rounded-2xl bg-white border border-[#E6EAF0] divide-y divide-[#EEF1F4] overflow-hidden">
              {completedRows.map((c) => {
                const Icon = subjectIcon(c);
                return (
                  <button key={c.key} onClick={() => openCheck(c)} className="w-full min-h-[58px] px-4 py-3 flex items-center gap-3 text-left active:bg-slate-50">
                    <span className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0"><Icon className="w-[25px] h-[25px] text-[#16A34A]" strokeWidth={1.9} aria-hidden="true" /></span>
                    <p className="text-[15px] font-semibold text-[#0F172A] leading-snug min-w-0 flex-1">{c.name}</p>
                    <span className={`inline-flex items-center gap-1.5 text-[13.5px] font-semibold shrink-0 ${c.status === "dealer_attested" ? "text-[#0F766E]" : "text-[#16A34A]"}`}>{c.status === "dealer_attested" ? <ShieldCheck className="w-[18px] h-[18px]" aria-hidden="true" /> : <CircleCheck className="w-[18px] h-[18px]" aria-hidden="true" />}{outcomeLabel(c)}</span>
                    <ChevronRight className="w-[19px] h-[19px] text-[#94A3B8] shrink-0" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Sources and methodology */}
        <button onClick={openSources} className="w-full rounded-2xl bg-white border border-[#E6EAF0] min-h-[64px] px-4 py-3.5 flex items-center gap-3 text-left active:bg-slate-50">
          <span className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center shrink-0"><SourcesShieldIcon className="w-[25px] h-[25px] text-[#2563EB]" strokeWidth={1.9} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-[#0F172A]">Sources and methodology</p>
            <p className="text-[13px] text-[#64748B] mt-0.5">Checked across {report.sourceCount} independent data source{report.sourceCount === 1 ? "" : "s"}{report.dealerSourceUsed ? " plus dealer statements" : ""}</p>
            {sourceFamilies.length > 0 && <p className="text-[12.5px] text-[#94A3B8] mt-0.5">{sourceFamilies.join(" · ")}</p>}
          </div>
          <ChevronRight className="w-[19px] h-[19px] text-[#94A3B8] shrink-0 self-center" aria-hidden="true" />
        </button>

        {/* Report traceability — whole row tappable */}
        <button onClick={openTrace} className="w-full rounded-2xl bg-white border border-[#E6EAF0] min-h-[64px] px-4 py-3.5 flex items-center gap-3 text-left active:bg-slate-50">
          <span className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center shrink-0"><TraceabilityIcon className="w-[25px] h-[25px] text-[#2563EB]" strokeWidth={1.9} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-[#0F172A]">Report traceability</p>
            <p className="text-[13px] text-[#64748B] mt-0.5">Report {reportId}</p>
            <p className="text-[12.5px] text-[#94A3B8] mt-0.5">Generated {reportGenerated}</p>
            <span className="text-[13px] font-semibold text-[#2563EB] mt-1 inline-block">Verify Live Report</span>
          </div>
          <ChevronRight className="w-[19px] h-[19px] text-[#94A3B8] shrink-0 self-center" aria-hidden="true" />
        </button>

        {/* Report action — single Download PDF (Print in overflow menu) */}
        <div className="pt-1">
          <button onClick={onDownloadPdf} className="w-full min-h-[50px] rounded-xl border border-[#2563EB] bg-white text-[#2563EB] text-[15px] font-semibold inline-flex items-center justify-center gap-2">
            {pdfState === "working" ? <Loader2 className="w-[21px] h-[21px] animate-spin" /> : pdfState === "done" ? <CircleCheck className="w-[21px] h-[21px]" /> : <Download className="w-[21px] h-[21px]" strokeWidth={2} />}
            {pdfState === "working" ? "Preparing PDF…" : pdfState === "done" ? "PDF ready" : "Download PDF"}
          </button>
          {pdfState === "error" && <p className="text-[12.5px] text-[#DC2626] text-center mt-2">We could not generate the PDF. Please try Print instead.</p>}
        </div>

        {/* Disclosure + footer */}
        <div className="space-y-2.5">
          <p className="text-[12.5px] text-[#64748B] text-center leading-relaxed px-2">
            AutoLabels compares available automotive data sources and never displays pending or unavailable checks as completed. This report does not replace a physical inspection, title search or dealer confirmation.
          </p>
          <div className="flex items-center justify-between pt-2.5 border-t border-[#EEF1F4]">
            <Logo variant="full" size={18} />
            <nav aria-label="Legal" className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[13px] font-semibold text-[#2563EB]">
              {LEGAL_LINKS.map((l) => (
                <a key={l.path} href={l.path} className="hover:underline">{l.label}</a>
              ))}
            </nav>
          </div>
        </div>
      </main>

      {/* Sticky action bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-[#E6EAF0] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] flex items-center gap-3">
        <button onClick={onBack} className="basis-2/5 min-h-[50px] rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] text-[14.5px] font-semibold inline-flex items-center justify-center gap-1.5">
          <ChevronLeft className="w-[21px] h-[21px]" /> Back to Passport
        </button>
        <button onClick={recallIsException ? onAskRecall : onCtaClick} className="basis-3/5 min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[14.5px] font-semibold inline-flex items-center justify-center gap-2">
          <MessageCircle className="w-[21px] h-[21px]" /> {recallIsException ? "Ask About Recall" : ctaLabel}
        </button>
      </div>

      {/* Evidence + sources sheets */}
      <BottomSheet open={!!activeSheetCheck} title={activeSheetCheck?.name ?? ""} onClose={() => setSheetKey(null)}>
        {activeSheetCheck && (
          <CheckSheetBody
            check={activeSheetCheck}
            onAskDealer={activeSheetCheck.status !== "verified" ? () => { setSheetKey(null); askDealerFor(activeSheetCheck)(); } : undefined}
          />
        )}
      </BottomSheet>

      <BottomSheet open={sourcesOpen} title="Sources and methodology" onClose={() => setSourcesOpen(false)}>
        <div className="space-y-4 pb-1">
          <p className="text-[14px] text-[#334155] leading-relaxed">
            AutoLabels aggregates records from manufacturer, government, independent history, live market and dealer sources, then compares them for each check. When sources agree, the check is verified with its evidence shown. When they disagree it reads "needs confirmation"; a check with no result stays "pending" — never verified.
          </p>
          <div className="rounded-xl border border-[#E6EAF0] bg-[#FAFBFC] divide-y divide-[#F1F5F9] px-4">
            {report.sources.map((s) => (
              <div key={s.family} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold text-[#0F172A]">{s.label}</span>
                  <span className="text-[10.5px] font-semibold text-[#64748B] bg-slate-100 rounded-md px-2 py-0.5 shrink-0">{PROVENANCE_LABEL[s.provenance]}</span>
                </div>
                <p className="text-[12.5px] text-[#64748B] mt-0.5">{s.type}{s.checkedAt ? ` · Checked ${dateLabel(s.checkedAt)}` : ""}</p>
              </div>
            ))}
          </div>
          <div>
            <h3 className="text-[12px] font-bold uppercase tracking-[0.06em] text-[#64748B] mb-2">What each status means</h3>
            <div className="grid grid-cols-1 gap-1.5">
              {(Object.keys(STATUS_UI) as VerificationStatus[]).map((s) => {
                const ui = STATUS_UI[s];
                return <span key={s} className="inline-flex items-center gap-2 text-[13px] text-[#475569]"><ui.icon className={`w-[18px] h-[18px] ${ui.fg}`} aria-hidden="true" />{ui.label}</span>;
              })}
            </div>
          </div>
          <p className="text-[12px] text-[#94A3B8] leading-relaxed">
            This is a data-verification report. It aggregates records and does not replace a physical inspection, title search or dealer confirmation.
          </p>
        </div>
      </BottomSheet>

      <BottomSheet open={traceOpen} title="Report traceability" onClose={() => setTraceOpen(false)}>
        <div className="space-y-4 pb-1">
          <p className="text-[14px] text-[#334155] leading-relaxed">
            This report was built from the stored source records listed here, not from a live lookup at the moment you opened it. The saved PDF and this page carry the same report version, checks, statuses, sources and dates.
          </p>
          <div className="rounded-xl border border-[#E6EAF0] bg-[#FAFBFC] divide-y divide-[#F1F5F9] px-4">
            {[
              { label: "Report ID", value: reportId },
              { label: "Report version", value: verificationSnapshotKey(report, listing.vin) },
              { label: "Evidence basis", value: "Stored source records" },
              { label: "Generated", value: reportGenerated },
              { label: "Source data through", value: lastChecked },
              { label: "VIN", value: listing.vin || null },
              { label: "Live report", value: "autolabels.io" },
            ].map((r) => (
              <div key={r.label} className="flex items-start justify-between gap-4 py-2.5 text-[13px]">
                <span className="text-[#64748B] shrink-0">{r.label}</span>
                <span className={`text-right break-all ${r.value ? "text-[#0F172A] font-medium" : "text-[#94A3B8] italic"}`} data-report-version={r.label === "Report version" ? r.value ?? undefined : undefined}>{r.value ?? "Not available"}</span>
              </div>
            ))}
          </div>
          <button onClick={verifyLive} className="w-full min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[15px] font-bold inline-flex items-center justify-center gap-2">
            <ExternalLink className="w-5 h-5" /> Open live report
          </button>
        </div>
      </BottomSheet>
    </div>
  );
};

// ── Print / Save-to-PDF document ────────────────────────────────────────────
// A single-column, US-Letter document rendered hidden on screen (`hidden
// print:block`) inside BOTH the desktop and mobile trees, so window.print() /
// Save-as-PDF always yields ONE clean letterhead document regardless of the
// viewport that triggered it. It reads the SAME canonical VerificationReport as
// the screen — it re-lays out, it never re-derives: a pending check stays
// Pending, a do-not-drive recall keeps its red status and wording, a null
// evidence value reads "Not available", nothing is fabricated. All screen chrome
// (nav, sticky bars, action buttons, dock, sheets) is hidden via the sibling
// screen root's `print:hidden`, so only this document reaches the page.

const PrintCheckCard = ({ check }: { check: ReportCheck }) => {
  const ui = STATUS_UI[check.status];
  const explanation = check.finding
    ?? (check.status === "pending"
      ? "This check has not returned a result yet. Pending is not a finding either way."
      : check.status === "unavailable"
        ? "Not independently verified — the available records do not establish a result. Unavailable information is neither a positive nor a negative finding."
        : "");
  const title = check.status === "verified" ? check.name : exceptionHeadline(check);
  return (
    <article className="vp-card border border-neutral-300 rounded-lg p-3 mb-2">
      <div className="flex items-center justify-between gap-3">
        <span className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide ${ui.fg}`}><ui.icon className="w-3.5 h-3.5" aria-hidden="true" />{ui.label}</span>
        <span className="text-[10px] text-neutral-500">{PROVENANCE_LABEL[check.provenance]}</span>
      </div>
      <p className="text-[13px] font-bold text-black mt-1 leading-snug">{title}</p>
      {explanation && <p className="text-[11px] text-neutral-700 mt-0.5 leading-snug">{explanation}</p>}
      {check.evidence.length > 0 && (
        <div className="mt-2 border-t border-neutral-200 pt-1.5">
          {check.evidence.map((e) => (
            <div key={e.label} className="flex items-start justify-between gap-4 text-[11px] py-0.5">
              <span className="text-neutral-500 shrink-0">{e.label}</span>
              <span className={`text-right ${e.value ? "text-black font-medium" : "text-neutral-400 italic"}`}>{e.value ?? "Not available from current sources"}</span>
            </div>
          ))}
        </div>
      )}
      <p className="text-[10px] text-neutral-500 mt-2">Source: {sourceLabelFor(check)}{check.checkedAt ? ` · Checked ${dateLabel(check.checkedAt)}` : ""}</p>
    </article>
  );
};

const VerificationPrintDoc = ({ report, listing, slug }: { report: VerificationReport; listing: VehicleListing; slug: string }) => {
  const now = new Date();
  const reportGenerated = now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const [yyyy, mm] = now.toISOString().slice(0, 10).split("-");
  const reportId = `AL-${(listing.vin || "REPORT").slice(-6)}-${mm}${yyyy}`;
  const lastChecked = report.lastCheckedAt ? dateLabel(report.lastCheckedAt) : null;
  const dealerName = ((listing as unknown as { dealer_snapshot?: { name?: string } }).dealer_snapshot?.name) || null;
  const condition = conditionBadge(listing);

  const exceptions = report.checks
    .filter((c) => !isSettledCheck(c.status))
    .sort((a, b) => exceptionRank(a.status) - exceptionRank(b.status));
  const verified = report.checks.filter((c) => isSettledCheck(c.status));
  const recallIsException = report.checks.some((c) => c.key === "recall" && c.status !== "verified");
  const unavailable = exceptions.filter((c) => c.status === "unavailable");
  const secondary = exceptions.filter((c) => c.status !== "unavailable" && c.key !== "recall");

  // Same shared derivation as the on-screen "What should I do next?" list.
  const nextSteps = deriveNextSteps(report);

  const H2 = ({ children }: { children: React.ReactNode }) => (
    <h2 className="text-[12px] font-bold uppercase tracking-wide text-black border-b border-neutral-300 pb-1 mb-2.5">{children}</h2>
  );

  return (
    <div data-print-doc aria-hidden="true" className="vp-verify-print hidden print:block bg-white text-black text-[12px] leading-normal" style={{ fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif" }}>
      <style>{`
        .vp-verify-print { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .vp-verify-print .vp-card { break-inside: avoid; }
      `}</style>

      {/* Masthead / letterhead */}
      <div className="vp-card flex items-start justify-between gap-6 border-b-2 border-black pb-3 mb-4">
        <div>
          <Logo variant="full" size={22} />
          <p className="text-[14px] font-bold mt-2">AutoLabels Data-Verified Report</p>
          <p className="text-[10.5px] text-neutral-600 mt-0.5">Report generated {reportGenerated}{lastChecked ? ` · Source data last checked ${lastChecked}` : ""}</p>
          <p className="text-[10.5px] text-neutral-500">Report {reportId}</p>
          <p className="text-[9.5px] text-neutral-400" data-report-version={verificationSnapshotKey(report, listing.vin)}>Version {verificationSnapshotKey(report, listing.vin)} · stored source records</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[14px] font-bold">{listing.ymm}{listing.trim ? ` ${listing.trim}` : ""}{condition ? ` · ${condition}` : ""}</p>
          <p className="text-[11px] text-neutral-700 mt-0.5">VIN {listing.vin || "Not available"}</p>
          {listing.mileage != null && <p className="text-[11px] text-neutral-700">{listing.mileage.toLocaleString()} mi</p>}
          {dealerName && <p className="text-[11px] text-neutral-700">{dealerName}</p>}
        </div>
      </div>

      {/* Verdict + status counts */}
      <div className="vp-card border border-neutral-300 rounded-lg p-3 mb-4">
        <p className="text-[13px] font-bold">{report.banner.heading}</p>
        {report.banner.body && <p className="text-[11px] text-neutral-700 mt-1 leading-snug">{report.banner.body}</p>}
        <div className="flex flex-wrap gap-2 mt-2">
          {statusSegments(report).map(({ status, count }) => {
            const ui = STATUS_UI[status];
            return (
              <span key={status} className="inline-flex items-center gap-1.5 border border-neutral-300 rounded-full px-2 py-0.5 text-[10.5px] font-semibold">
                <ui.icon className={`w-3 h-3 ${ui.fg}`} aria-hidden="true" /><span className={ui.fg}>{count}</span> {ui.label}
              </span>
            );
          })}
        </div>
      </div>

      {/* Findings to review */}
      {exceptions.length > 0 && (
        <section className="mb-4">
          <H2>Findings to review</H2>
          {exceptions.map((c) => <PrintCheckCard key={c.key} check={c} />)}
        </section>
      )}

      {/* Verified checks */}
      {verified.length > 0 && (
        <section className="mb-4">
          <H2>{`Verified checks (${report.verifiedChecks})${(report.dealerAttestedChecks ?? 0) > 0 ? ` and dealer attested (${report.dealerAttestedChecks})` : ""}`}</H2>
          {verified.map((c) => <PrintCheckCard key={c.key} check={c} />)}
        </section>
      )}

      {/* Data sources — a fresh page keeps the reference block and next steps together */}
      <section className="mb-4 print:break-before-page">
        <H2>Data sources ({report.sources.length})</H2>
        <div className="grid grid-cols-2 gap-2">
          {report.sources.map((s) => (
            <div key={s.family} className="vp-card border border-neutral-300 rounded-lg p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-bold text-black">{s.label}</span>
                <span className="text-[10px] text-neutral-500 shrink-0">{PROVENANCE_LABEL[s.provenance]}</span>
              </div>
              <p className="text-[11px] text-neutral-700 mt-0.5">{s.type}</p>
              <p className="text-[10px] text-neutral-500 mt-0.5">{s.checkedAt ? `Last checked ${dateLabel(s.checkedAt)}` : "Available"}</p>
            </div>
          ))}
        </div>
      </section>

      {/* What's next */}
      <section className="vp-card mb-4">
        <H2>What's next</H2>
        <ol className="space-y-1.5">
          {nextSteps.map((step, i) => (
            <li key={i} className="flex items-start gap-2.5 text-[11.5px] text-neutral-800 leading-snug">
              <span className="text-black font-bold shrink-0">{i + 1}.</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="text-[10px] text-neutral-500 mt-3 leading-snug">
          AutoLabels compares available automotive data sources and never displays pending or unavailable checks as completed. This report does not replace a physical inspection, title search, or written confirmation from the dealer.
        </p>
      </section>

      {/* Footer */}
      <div className="vp-card border-t border-neutral-300 pt-2 mt-4 flex items-center justify-between gap-4 text-[10px] text-neutral-500">
        <span>Verify this report at autolabels.io/v/{slug}/verification</span>
        <span>{lastChecked ? `Source data checked ${lastChecked}` : `Report ${reportId}`}</span>
      </div>
    </div>
  );
};

const VehiclePassportVerification = () => {
  const params = useParams<{ vehicleSlug?: string; slug?: string }>();
  const vehicleSlug = params.vehicleSlug ?? params.slug;
  const navigate = useNavigate();

  const search = typeof window !== "undefined" ? window.location.search : "";
  const qp = new URLSearchParams(search);
  const isPreview = qp.has("preview");
  const scenario = qp.get("scenario");
  const previewData = (scenario === "review" ? MOCK_REVIEW_LISTING : MOCK_LISTING) as unknown as VehicleListing;
  const { listing, loading, notFound } = usePublicListing(vehicleSlug, { preview: isPreview, previewData });

  const d: PassportData | null = useMemo(() => (listing ? derivePassport(listing) : null), [listing]);
  const report: VerificationReport | null = useMemo(() => (d && listing ? deriveVerificationReport(d, listing) : null), [d, listing]);

  const [active, setActive] = useState<string>("overview");
  // Single expanded evidence card across the whole report (recall, exceptions,
  // and verified grid) — opening one closes any other. Null = all closed.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [pdfState, setPdfState] = useState<"idle" | "working" | "done" | "error">("idle");
  const viewedRef = useRef(false);
  const isCompact = useCompactViewport();

  const prefersReducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const passportVersion = /\/v3\//.test(qp.get("returnTo") || "") ? "v3" : "v2";

  const track = useCallback((eventType: CustomerEngagementEventType, meta?: Record<string, unknown>) => {
    if (isPreview || !listing) return;
    void trackCustomerEngagement({
      eventType, surface: "vehicle_passport", source: "passport",
      storeId: (listing as unknown as { store_id?: string }).store_id, vehicleId: listing.id, vin: listing.vin,
      metadata: { passport_version: passportVersion, report_id: `${listing.id}:verification`, viewport: typeof window !== "undefined" ? window.innerWidth : null, ...(meta || {}) },
    });
  }, [isPreview, listing, passportVersion]);

  // One view event once the report is ready.
  useEffect(() => {
    if (viewedRef.current || !report || !report.valid) return;
    viewedRef.current = true;
    track("verification_report_viewed", { verified: report.verifiedChecks, needs_confirmation: report.needsConfirmationChecks, needs_attention: report.needsAttentionChecks, pending: report.pendingChecks, sources: report.sourceCount });
    report.checks
      .filter((c) => c.status === "needs_attention" || c.status === "needs_confirmation" || c.status === "pending")
      .forEach((c) => track("verification_exception_viewed", { check_id: c.key, status: c.status }));
  }, [report, track]);

  // Scroll-spy — no history spam, honors reduced-motion.
  useEffect(() => {
    if (!report) return;
    const els = NAV.map((n) => document.getElementById(`v-${n.key}`)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const obs = new IntersectionObserver((entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setActive(visible[0].target.id.replace(/^v-/, ""));
    }, { rootMargin: "-45% 0px -50% 0px", threshold: 0 });
    els.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [report]);

  const back = useCallback(() => navigate(resolvePassportBack(search, listing?.slug || vehicleSlug || "", isPreview)), [navigate, search, listing, vehicleSlug, isPreview]);

  const goContact = useCallback((opts: { topic?: string; about?: string; checkId?: string }) => {
    track("verification_contact_clicked", { check_id: opts.checkId ?? null, action: opts.topic ?? "contact" });
    const p = new URLSearchParams();
    if (opts.topic) p.set("topic", opts.topic);
    if (opts.about) p.set("about", opts.about.slice(0, 120));
    if (isPreview) p.set("preview", "1");
    const q = p.toString();
    navigate(`/v/${listing?.slug || vehicleSlug}/contact${q ? `?${q}` : ""}`);
  }, [navigate, isPreview, listing, vehicleSlug, track]);

  const scrollTo = (key: string) => {
    setActive(key);
    document.getElementById(`v-${key}`)?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
  };

  const toggleEvidence = (check: ReportCheck) => {
    setExpandedKey((cur) => {
      const opening = cur !== check.key;
      if (opening) track("verification_evidence_opened", { check_id: check.key, status: check.status });
      return opening ? check.key : null;
    });
  };

  // Canonical, production-safe report URL — never carries the preview param or a
  // preview hostname into a shared link.
  const canonicalReportUrl = useCallback(() => {
    if (typeof window === "undefined") return "";
    const origin = window.location.origin;
    return `${origin}/v/${listing?.slug || vehicleSlug}/verification`;
  }, [listing, vehicleSlug]);

  const reportDateISO = new Date().toISOString().slice(0, 10);

  const downloadPdf = useCallback(() => {
    if (!listing) return;
    track("verification_pdf_downloaded", {});
    try {
      setPdfState("working");
      const prevTitle = document.title;
      const filename = `AutoLabels-Verification-${listing.vin || "vehicle"}-${reportDateISO}`;
      document.title = filename;
      const restore = () => {
        document.title = prevTitle;
        setPdfState("done");
        window.removeEventListener("afterprint", restore);
        window.setTimeout(() => setPdfState("idle"), 2500);
      };
      window.addEventListener("afterprint", restore);
      window.print();
      // Safari does not always fire afterprint — restore the title defensively.
      window.setTimeout(() => { if (document.title === filename) document.title = prevTitle; }, 1500);
    } catch {
      setPdfState("error");
      toast.error("We could not generate the PDF. Please try Print instead.");
      window.setTimeout(() => setPdfState("idle"), 2500);
    }
  }, [listing, reportDateISO, track]);

  const printReport = useCallback(() => { track("verification_report_printed", {}); window.print(); }, [track]);

  const share = useCallback(async () => {
    track("verification_report_shared", {});
    const url = canonicalReportUrl();
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav?.share) {
      try { await nav.share({ title: "AutoLabels Data-Verified Report", url }); return; }
      catch { return; } // user cancelled — not an error
    }
    try { await nav?.clipboard?.writeText(url); toast.success("Report link copied"); }
    catch { toast.error("Could not copy the link"); }
  }, [canonicalReportUrl, track]);

  if (loading) return <Skeleton />;
  if (notFound || !listing || !d || !report) {
    return <NeutralState title="Verification report temporarily unavailable" body="We could not load this report. No verification conclusion has been made." onRetry={() => window.location.reload()} onBack={back} />;
  }
  // Refuse to render a valid-looking equation when the arithmetic does not hold.
  if (!report.valid) {
    return <NeutralState title="Report data unavailable" body="We could not assemble a complete verification report from the current sources. No verification conclusion has been made." onRetry={() => window.location.reload()} onBack={back} />;
  }

  const recallCheck = report.checks.find((c) => c.key === "recall");
  const recallNeedsConfirmation = recallCheck?.status === "needs_confirmation";
  const recallIsException = !!recallCheck && recallCheck.status !== "verified";
  const exceptions = report.checks
    .filter((c) => !isSettledCheck(c.status))
    .sort((a, b) => exceptionRank(a.status) - exceptionRank(b.status));
  // Recall lives in the decision hero; the remaining actionable exceptions render
  // as lighter secondary cards so nothing is stated twice.
  const secondary = exceptions.filter((c) => c.status !== "unavailable" && c.key !== "recall");
  const unavailable = exceptions.filter((c) => c.status === "unavailable");
  const verified = report.checks.filter((c) => isSettledCheck(c.status));
  // The expanded verified card spans the full grid row (md:col-span-2); render it
  // first so it leads the grid and never orphans an empty cell beside a 1-col card.
  const orderedVerified = expandedKey && verified.some((c) => c.key === expandedKey)
    ? [...verified.filter((c) => c.key === expandedKey), ...verified.filter((c) => c.key !== expandedKey)]
    : verified;
  const hero = listingHero(listing);
  const tone = HERO_TONE[report.banner.tone];
  const lastChecked = report.lastCheckedAt ? dateLabel(report.lastCheckedAt) : null;
  const dealerName = ((listing as unknown as { dealer_snapshot?: { name?: string } }).dealer_snapshot?.name) || null;
  const condition = conditionBadge(listing);
  const reportGenerated = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  const askDealerFor = (check: ReportCheck) => {
    if (check.key === "recall") return () => goContact({ topic: "warranty", checkId: "recall", about: `the recall status on this ${listing.ymm} (VIN ${listing.vin})` });
    if (check.key === "title") return () => goContact({ topic: "history", checkId: "title", about: `the title and brand status on this ${listing.ymm}` });
    return () => goContact({ topic: "other", checkId: check.key, about: `the ${check.name.toLowerCase()} on this ${listing.ymm}` });
  };
  const askRecall = () => goContact({ topic: "warranty", checkId: "recall", about: `the recall status on this ${listing.ymm} (VIN ${listing.vin})` });

  // Compact phones (≤767px) get the dedicated mobile presentation of the SAME
  // canonical report; ≥768px keeps the untouched desktop report below.
  if (isCompact) {
    const [yyyy, mm] = reportDateISO.split("-");
    const reportId = `AL-${(listing.vin || "REPORT").slice(-6)}-${mm}${yyyy}`;
    return (
      <>
        <Helmet><title>{`Data-Verified Report — ${listing.ymm} · AutoLabels`}</title><meta name="robots" content="noindex" /></Helmet>
        <MobileVerification
          report={report}
          listing={listing}
          pdfState={pdfState}
          reportGenerated={reportGenerated}
          reportId={reportId}
          liveUrl={canonicalReportUrl()}
          onBack={back}
          onPrint={printReport}
          onDownloadPdf={downloadPdf}
          onAskRecall={askRecall}
          askDealerFor={askDealerFor}
          onContact={() => goContact({ topic: "other", checkId: "report" })}
          track={track}
        />
        <VerificationPrintDoc report={report} listing={listing} slug={listing.slug || vehicleSlug || ""} />
      </>
    );
  }

  // Next-step checklist from the shared derivation — worded from the exact
  // recall outcome, never a fabricated recommendation (L01).
  const nextSteps = deriveNextSteps(report);

  const CountRow = ({ label, value, status }: { label: string; value: number; status: VerificationStatus }) => {
    const ui = STATUS_UI[status];
    return (
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-2 text-[13.5px] text-[#475569]"><ui.icon className={`w-[18px] h-[18px] ${ui.fg}`} aria-hidden="true" />{label}</span>
        <span className="text-[18px] font-extrabold tabular-nums text-[#0F172A]">{value}</span>
      </div>
    );
  };

  const RailActions = () => (
    <div className="space-y-2">
      <button onClick={downloadPdf} className="w-full min-h-[44px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[13px] font-bold inline-flex items-center justify-center gap-2">
        {pdfState === "working" ? <Loader2 className="w-4 h-4 animate-spin" /> : pdfState === "done" ? <CircleCheck className="w-4 h-4" /> : <Download className="w-4 h-4" />}
        {pdfState === "working" ? "Preparing PDF…" : pdfState === "done" ? "PDF ready" : "Download PDF"}
      </button>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={share} className="min-h-[44px] px-3 rounded-xl border border-[#E6E8EC] bg-white text-[13px] font-bold text-[#0F172A] inline-flex items-center justify-center gap-1.5 hover:border-[#2563EB]"><Share2 className="w-4 h-4 text-[#2563EB]" /> Share</button>
        <button onClick={printReport} className="min-h-[44px] px-3 rounded-xl border border-[#E6E8EC] bg-white text-[13px] font-bold text-[#0F172A] inline-flex items-center justify-center gap-1.5 hover:border-[#2563EB]"><Printer className="w-4 h-4 text-[#2563EB]" /> Print</button>
      </div>
      <button onClick={back} className="w-full min-h-[44px] px-4 rounded-xl border border-transparent hover:bg-slate-50 text-[13px] font-bold text-[#64748B] inline-flex items-center justify-center gap-2"><ChevronLeft className="w-4 h-4" /> Back to Vehicle Passport</button>
    </div>
  );

  return (
    <>
    <div className="min-h-[100svh] bg-[#F6F7F9] text-[#0F172A] print:hidden" style={{ fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif" }}>
      <Helmet><title>{`Data-Verified Report — ${listing.ymm} · AutoLabels`}</title><meta name="robots" content="noindex" /></Helmet>

      {/* Top bar — back + report actions */}
      <div className="bg-white border-b border-[#E6E8EC] px-4 lg:px-8 h-16 flex items-center justify-between gap-4 print:hidden">
        <button onClick={back} className="text-[14px] font-semibold text-[#64748B] hover:text-[#0F172A] inline-flex items-center gap-1.5 min-h-[44px]"><ChevronLeft className="w-4 h-4" /> Back to Vehicle Passport</button>
        <div className="hidden sm:block"><Logo variant="full" size={20} /></div>
        <div className="flex items-center gap-2">
          <button onClick={downloadPdf} aria-label="Download report as PDF" className="h-10 px-3 rounded-lg text-[13px] font-semibold text-[#64748B] hover:text-[#0F172A] inline-flex items-center gap-1.5">{pdfState === "working" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}<span className="hidden md:inline">Download PDF</span></button>
          <button onClick={printReport} aria-label="Print report" className="h-10 px-3 rounded-lg text-[13px] font-semibold text-[#64748B] hover:text-[#0F172A] inline-flex items-center gap-1.5"><Printer className="w-4 h-4" /><span className="hidden md:inline">Print</span></button>
        </div>
      </div>

      <div className="mx-auto max-w-[1240px] px-4 lg:px-8 py-6 lg:grid lg:grid-cols-[160px_minmax(0,1fr)_300px] lg:gap-6 lg:items-start">
        {/* Left report nav (desktop) */}
        <nav aria-label="Report sections" className="hidden lg:block sticky top-6 self-start print:hidden">
          <ul className="space-y-1">
            {NAV.map((n) => (
              <li key={n.key}>
                <button onClick={() => scrollTo(n.key)} aria-current={active === n.key ? "true" : undefined}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-left transition-colors ${active === n.key ? "bg-blue-50 text-[#1e3a8a] font-semibold" : "text-[#64748B] hover:bg-slate-50 font-medium"}`}>
                  <n.icon className={`w-4 h-4 shrink-0 ${active === n.key ? "text-[#2563EB]" : "text-[#94A3B8]"}`} aria-hidden="true" />{n.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Main evidence column */}
        <main className="min-w-0 space-y-6">
          {/* Mobile section selector */}
          <div className="lg:hidden -mx-4 px-4 overflow-x-auto print:hidden">
            <div className="flex gap-2 w-max pb-1">
              {NAV.map((n) => (
                <button key={n.key} onClick={() => scrollTo(n.key)} aria-current={active === n.key ? "true" : undefined}
                  className={`min-h-[40px] px-3 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${active === n.key ? "border-[#2563EB] bg-blue-50 text-[#1e3a8a]" : "border-[#E6E8EC] bg-white text-[#64748B]"}`}>
                  <n.icon className="w-3.5 h-3.5" aria-hidden="true" />{n.label}
                </button>
              ))}
            </div>
          </div>

          {/* Title + vehicle identity strip */}
          <header id="v-overview" className="scroll-mt-6">
            <h1 className="text-[24px] sm:text-[26px] font-bold leading-tight tracking-[-0.01em]">AutoLabels Data-Verified Report</h1>
            <div className={`${CARD} mt-3 p-3 sm:p-4 flex flex-wrap items-center gap-x-5 gap-y-3`}>
              {hero && <img src={hero} alt="" className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover shrink-0 border border-black/5" />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="text-[16px] font-bold text-[#0F172A]">{listing.ymm}{listing.trim ? ` ${listing.trim}` : ""}</span>
                  {condition && <span className="inline-flex items-center rounded-full bg-blue-50 text-[#1e3a8a] text-[11px] font-bold px-2 py-0.5 uppercase tracking-wide">{condition}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[12.5px] text-[#64748B]">
                  <span>VIN {listing.vin}</span>
                  {listing.mileage != null && <span>{listing.mileage.toLocaleString()} mi</span>}
                  {dealerName && <span>{dealerName}</span>}
                </div>
                <p className="text-[11.5px] text-[#94A3B8] mt-1">Report generated {reportGenerated}{lastChecked ? ` · Source data last checked ${lastChecked}` : ""}</p>
              </div>
              <button onClick={back} className="print:hidden text-[12.5px] font-semibold text-[#2563EB] hover:underline inline-flex items-center gap-1 shrink-0"><ChevronLeft className="w-4 h-4" /> Back to Passport</button>
            </div>
          </header>

          {/* Decision hero + exceptions */}
          <section id="v-attention" aria-labelledby="v-hero-heading" className="scroll-mt-6 space-y-4">
            <div className={`rounded-2xl border ${tone.border} ${tone.bg} p-5 sm:p-7 print:break-inside-avoid`}>
              <div className="flex items-start gap-4">
                <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white flex items-center justify-center shrink-0 border border-black/5"><tone.icon className={`w-7 h-7 sm:w-8 sm:h-8 ${tone.iconCls}`} aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <p className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${tone.chip}`}>{tone.eyebrow}</p>
                  <h2 id="v-hero-heading" className="text-[22px] sm:text-[28px] font-extrabold text-[#0F172A] leading-tight mt-2">{report.banner.heading}</h2>
                  {report.banner.body && <p className="text-[14px] sm:text-[15px] text-[#475569] mt-2 leading-relaxed max-w-2xl">{report.banner.body}</p>}
                  <div className="mt-4"><StatusPills report={report} /></div>
                </div>
              </div>

              {/* Recall decision — the ONLY place the recall is stated in full */}
              {recallIsException && recallCheck && (
                <div className="mt-5 rounded-2xl border border-black/5 bg-white/80 p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shrink-0 border border-black/5"><TriangleAlert className={`w-5 h-5 ${STATUS_UI[recallCheck.status].fg}`} aria-hidden="true" /></span>
                    <div className="min-w-0">
                      <h3 className="text-[15.5px] font-bold text-[#0F172A] leading-snug">{exceptionHeadline(recallCheck)}</h3>
                      {recallCheck.finding && <p className="text-[13px] text-[#475569] mt-1 leading-relaxed">{recallCheck.finding}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3 print:hidden">
                    <button onClick={() => toggleEvidence(recallCheck)} aria-expanded={expandedKey === "recall"} className="h-10 px-4 rounded-lg border border-[#E6E8EC] bg-white text-[13px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5 hover:border-[#2563EB]">
                      View recall details <ChevronDown className={`w-4 h-4 transition-transform ${expandedKey === "recall" ? "rotate-180" : ""}`} />
                    </button>
                    <button onClick={askDealerFor(recallCheck)} className="h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[13px] font-bold inline-flex items-center gap-1.5">Ask the dealer</button>
                  </div>
                  {expandedKey === "recall" && (
                    <div className="mt-3 rounded-xl border border-black/5 bg-white p-4 divide-y divide-[#F1F5F9]">
                      {recallCheck.evidence.map((e) => <EvidenceRow key={e.label} label={e.label} value={e.value} />)}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Secondary exceptions — lighter than the hero */}
            {secondary.map((check) => (
              <ExceptionCard key={check.key} check={check} expanded={expandedKey === check.key}
                onToggleEvidence={() => toggleEvidence(check)} onAskDealer={askDealerFor(check)} />
            ))}

            {/* Unavailable — the most compact, neutral row */}
            {unavailable.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3.5 print:break-inside-avoid">
                <div className="flex items-start gap-2.5">
                  <CircleMinus className="w-[18px] h-[18px] text-[#94A3B8] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-[#475569]">Not available <span className="font-medium text-[#94A3B8]">— not independently verified; the available records do not establish a result</span></p>
                    <p className="text-[12px] text-[#64748B] mt-0.5">{unavailable.map((c) => c.name).join(", ")} could not be verified because the records they need are not available for this vehicle. This is neither a positive nor a negative finding; the details below are shown as reported, not as verified results.</p>
                    {unavailable.some(unavailableNote) && (
                      <ul className="mt-1.5 space-y-0.5" data-unavailable-notes>
                        {unavailable.filter(unavailableNote).map((c) => (
                          <li key={c.key} className="text-[12px] text-[#475569]">{unavailableNote(c)}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            )}

            {secondary.length === 0 && unavailable.length === 0 && !recallIsException && (
              <div className={`${CARD} p-5 flex items-center gap-3`}><CircleCheck className="w-5 h-5 text-[#16A34A]" /><p className="text-[13.5px] text-[#475569]">Nothing needs your attention. Every completed check returned a clear result.</p></div>
            )}
          </section>

          {/* What checked out — verified */}
          <section id="v-verified" className="scroll-mt-6">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-[17px] font-bold">What checked out</h2>
              <span className="text-[12.5px] text-[#94A3B8]">{report.verifiedChecks} verified {report.verifiedChecks === 1 ? "check" : "checks"}{(report.dealerAttestedChecks ?? 0) > 0 ? ` · ${report.dealerAttestedChecks} dealer attested` : ""}</span>
            </div>
            {verified.length === 0 ? (
              <div className={`${CARD} p-5 mt-3`}><p className="text-[13.5px] text-[#64748B]">No checks have returned a verified result yet.</p></div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3 items-start">
                {orderedVerified.map((check) => <VerifiedCard key={check.key} check={check} expanded={expandedKey === check.key} onToggleEvidence={() => toggleEvidence(check)} />)}
              </div>
            )}
          </section>

          {/* Methodology — four plain-language cards */}
          <section className="scroll-mt-6">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-[17px] font-bold">How to read this report</h2>
              <button onClick={() => { setMethodologyOpen(true); track("verification_methodology_opened", {}); }} className="text-[13px] font-semibold text-[#2563EB] hover:underline inline-flex items-center gap-1 print:hidden">How AutoLabels verification works <ExternalLink className="w-3.5 h-3.5" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
              <div className={`${CARD} p-5`}>
                <SearchCheck className="w-6 h-6 text-[#2563EB]" aria-hidden="true" />
                <h3 className="text-[15px] font-bold text-[#0F172A] mt-2.5">What AutoLabels checked</h3>
                <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">{report.totalChecks} distinct checks — identity, history, title, safety recalls, market, and warranty — evaluated against real records for this VIN.</p>
              </div>
              <div className={`${CARD} p-5`}>
                <Database className="w-6 h-6 text-[#2563EB]" aria-hidden="true" />
                <h3 className="text-[15px] font-bold text-[#0F172A] mt-2.5">Where the data came from</h3>
                <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">{independentSourceSentence(report)}</p>
              </div>
              <div className={`${CARD} p-5`}>
                <BadgeCheck className="w-6 h-6 text-[#16A34A]" aria-hidden="true" />
                <h3 className="text-[15px] font-bold text-[#0F172A] mt-2.5">What "verified" means</h3>
                <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">Sources agreed and the supporting evidence is shown. When they disagree the check reads "needs confirmation"; a check with no result stays "pending" — never verified.</p>
                <div className="mt-3 pt-3 border-t border-[#EEF1F4] flex flex-wrap gap-x-4 gap-y-1.5">
                  {(Object.keys(STATUS_UI) as VerificationStatus[]).map((s) => {
                    const ui = STATUS_UI[s];
                    return <span key={s} className="inline-flex items-center gap-1.5 text-[11.5px] text-[#475569]"><ui.icon className={`w-3.5 h-3.5 ${ui.fg}`} aria-hidden="true" />{ui.label}</span>;
                  })}
                </div>
              </div>
              <div className={`${CARD} p-5`}>
                <FileWarning className="w-6 h-6 text-[#D97706]" aria-hidden="true" />
                <h3 className="text-[15px] font-bold text-[#0F172A] mt-2.5">What this report does not replace</h3>
                <p className="text-[13px] text-[#475569] mt-1.5 leading-relaxed">This is a data-verification report. It does not replace a physical inspection, an independent title search, or written confirmation from the dealer.</p>
              </div>
            </div>
          </section>

          {/* Data sources — the detailed cards live here only */}
          <section id="v-sources" className="scroll-mt-6">
            <h2 className="text-[17px] font-bold mb-3">Data sources ({report.sources.length})</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {report.sources.map((s) => (
                <div key={s.family} onClick={() => track("verification_source_viewed", { source_id: s.family })} className={`${CARD} p-4`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[13.5px] font-bold text-[#0F172A]"><Database className="w-4 h-4 text-[#2563EB]" />{s.label}</span>
                    <ProvenanceTag provenance={s.provenance} />
                  </div>
                  <p className="text-[12px] text-[#64748B] mt-1.5">{s.type}</p>
                  <p className="text-[11.5px] text-[#94A3B8] mt-0.5">{s.checkedAt ? <>Last checked <time dateTime={s.checkedAt}>{dateLabel(s.checkedAt)}</time></> : "Available"}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Customer conclusion — what should I do next? */}
          <section id="v-next" className={`${CARD} p-6 scroll-mt-6 print:break-inside-avoid`}>
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center shrink-0"><ListChecks className="w-5 h-5 text-[#2563EB]" aria-hidden="true" /></span>
              <h2 className="text-[17px] font-bold">What should I do next?</h2>
            </div>
            <ol className="mt-4 space-y-3">
              {nextSteps.map((step, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-blue-50 text-[#1e3a8a] text-[12px] font-bold inline-flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
                  <span className="text-[13.5px] text-[#334155] leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2.5 mt-5 print:hidden">
              <button onClick={askRecall} className="min-h-[44px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1d4fd7] text-white text-[13px] font-bold inline-flex items-center justify-center gap-2">{recallIsException ? "Ask about the recall" : "Ask the dealer"}</button>
              <button onClick={back} className="min-h-[44px] px-4 rounded-xl border border-[#E6E8EC] bg-white text-[13px] font-bold text-[#0F172A] inline-flex items-center justify-center gap-2 hover:border-[#2563EB]"><ChevronLeft className="w-4 h-4" /> Back to Vehicle Passport</button>
            </div>
          </section>
        </main>

        {/* Right summary rail */}
        <aside className="mt-6 lg:mt-0 lg:sticky lg:top-6 self-start space-y-4">
          <div className={`${CARD} p-5`}>
            <h2 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[#64748B]">Report summary</h2>
            <p className="text-[15px] font-bold text-[#0F172A] mt-1.5 leading-snug">{report.banner.heading}</p>
            <div className="mt-4 space-y-3">
              <CountRow label="Verified" value={report.verifiedChecks} status="verified" />
              {(report.dealerAttestedChecks ?? 0) > 0 && <CountRow label="Dealer attested" value={report.dealerAttestedChecks} status="dealer_attested" />}
              {report.needsAttentionChecks > 0 && <CountRow label="Needs attention" value={report.needsAttentionChecks} status="needs_attention" />}
              {report.needsConfirmationChecks > 0 && <CountRow label="Needs confirmation" value={report.needsConfirmationChecks} status="needs_confirmation" />}
              {report.pendingChecks > 0 && <CountRow label="Pending" value={report.pendingChecks} status="pending" />}
              {report.unavailableChecks > 0 && <CountRow label="Unavailable" value={report.unavailableChecks} status="unavailable" />}
            </div>
            <div className="mt-4 pt-4 border-t border-[#EEF1F4]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[13.5px] text-[#475569]"><Database className="w-[18px] h-[18px] text-[#2563EB]" />Independent sources</span>
                <span className="text-[18px] font-extrabold tabular-nums text-[#0F172A]">{report.sourceCount}</span>
              </div>
              <button onClick={() => scrollTo("sources")} className="mt-1.5 text-[12.5px] font-semibold text-[#2563EB] hover:underline inline-flex items-center gap-1 print:hidden">View sources <ArrowRight className="w-3.5 h-3.5" /></button>
            </div>
            {lastChecked && <p className="text-[11.5px] text-[#94A3B8] mt-3">Source data last checked {lastChecked}</p>}
            <p className="text-[11px] text-[#94A3B8] mt-1 break-all" data-report-version={verificationSnapshotKey(report, listing.vin)}>Report version {verificationSnapshotKey(report, listing.vin)} · stored source records</p>
            <div className="mt-4 print:hidden"><RailActions /></div>
            {pdfState === "error" && <p className="text-[12px] text-[#DC2626] mt-2 print:hidden">We could not generate the PDF. Please try Print instead.</p>}
          </div>
        </aside>
      </div>

      {methodologyOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center px-4 print:hidden" role="dialog" aria-modal="true" aria-label="How AutoLabels verification works">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMethodologyOpen(false)} />
          <div className="relative bg-white rounded-2xl w-full max-w-lg p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-3"><h2 className="text-lg font-bold">How AutoLabels verification works</h2><button onClick={() => setMethodologyOpen(false)} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-slate-100 flex items-center justify-center"><X className="w-4 h-4" /></button></div>
            <p className="text-[14px] leading-relaxed text-[#475569]">AutoLabels aggregates records from manufacturer, government, independent history, and dealer sources, then compares them for each check. When sources agree, the check is marked verified with the supporting evidence shown. When they disagree, the check is marked "needs confirmation" so you can resolve it with the dealer. Checks that have not returned a result are shown as pending — never as verified. This is a data-verification report; it aggregates records and does not replace a physical inspection, title search, or dealer confirmation.</p>
            <div className="mt-4 pt-4 border-t border-[#EEF1F4]">
              <h3 className="text-[12.5px] font-bold text-[#0F172A] uppercase tracking-wide">Source provenance</h3>
              <div className="mt-2.5 grid sm:grid-cols-2 gap-x-6 gap-y-1.5">
                {PROVENANCE_ORDER.map((p) => (
                  <div key={p} className="flex items-center gap-2 text-[12.5px] text-[#475569]"><span className="w-1.5 h-1.5 rounded-full bg-[#2563EB]" />{PROVENANCE_LABEL[p]}</div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <VerificationReportDock
        recallNeedsConfirmation={!!recallNeedsConfirmation}
        onAskRecall={askRecall}
        onContact={() => goContact({ topic: "other", checkId: "report" })}
        onBack={back}
        onOpenChange={(o) => { if (o) track("verification_bubble_opened", {}); }}
        onAction={(a) => track("verification_bubble_action_clicked", { action: a })}
      />
    </div>
    <VerificationPrintDoc report={report} listing={listing} slug={listing.slug || vehicleSlug || ""} />
    </>
  );
};

const exceptionRank = (s: VerificationStatus): number =>
  s === "needs_attention" ? 0 : s === "needs_confirmation" ? 1 : s === "pending" ? 2 : 3;

export default VehiclePassportVerification;
