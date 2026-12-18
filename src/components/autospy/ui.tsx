import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { formatCents } from "@/lib/autospy/money";
import type { EvidenceState, MatchTier, PricePosition, ReportCoverage, StaffCapabilities } from "@/lib/autospy/contracts";
import { SpyIcon, SpyWordmark, type AutospyIconName } from "./NativeAsset";
import { oemRouteAllowed } from "@/lib/autospy/oemRuntime";

// Shared AutoSpy pieces. Staff-only: nothing here is ever rendered on a public
// or customer page, and every number shows its basis and scope beside it.

export const AUTOSPY_TABS = (caps: StaffCapabilities) =>
  [
    { key: "overview", label: "Overview", to: "/autospy", show: true },
    { key: "chevrolet-pricing", label: "Current Chevrolet pricing", to: "/autospy/chevrolet/current-pricing", show: caps.liveChevroletReadEnabled === true && caps.canViewReports && caps.canViewComparisons && caps.oems.includes("CHEVROLET") },
    { key: "chevrolet-morning", label: "Chevrolet morning reports", to: "/autospy/chevrolet/morning-reports", show: caps.morningReportsV2Enabled === true && caps.canViewReports && caps.canViewComparisons && caps.oems.includes("CHEVROLET") },
    { key: "chevrolet-notifications", label: "Morning inbox", to: "/autospy/chevrolet/notifications", show: caps.morningNotificationsV2Enabled === true && caps.canViewReports && caps.canViewComparisons && caps.oems.includes("CHEVROLET") },
    { key: "infiniti-pricing", label: "Current INFINITI pricing", to: "/autospy/infiniti/current-pricing", show: oemRouteAllowed(caps, "INFINITI", "live") },
    { key: "infiniti-morning", label: "INFINITI morning reports", to: "/autospy/infiniti/morning-reports", show: oemRouteAllowed(caps, "INFINITI", "reports") },
    { key: "infiniti-notifications", label: "INFINITI morning inbox", to: "/autospy/infiniti/notifications", show: oemRouteAllowed(caps, "INFINITI", "notifications") },
    { key: "competitors", label: "Competitors", to: "/autospy/competitors", show: caps.canManageCompetitors || caps.canViewReports },
    { key: "changes", label: "Price changes", to: "/autospy/changes", show: caps.canViewReports },
    { key: "reports", label: "Reports", to: "/autospy/reports", show: caps.canViewReports },
    { key: "settings", label: "Settings", to: "/autospy/settings", show: caps.canManageRecipients },
    { key: "territory", label: "Territory", to: "/autospy/territory", show: caps.canManageTerritory },
    { key: "subscription", label: "Subscription", to: "/autospy/subscription", show: caps.canManageSubscription },
  ].filter((t) => t.show);

export function SpyPage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-4 py-4 text-adm-ink sm:px-6 sm:py-6", className)}>{children}</div>;
}

export function SpyHeader({
  caps,
  eyebrow,
  title,
  description,
  actions,
  tabs = true,
}: {
  caps: StaffCapabilities;
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  tabs?: boolean;
}) {
  const raw = useLocation().pathname;
  const pathname = import.meta.env.DEV ? raw.replace(/^\/autospy-fixture/, "/autospy") : raw;
  const items = AUTOSPY_TABS(caps);
  const active = [...items].sort((a, b) => b.to.length - a.to.length).find((t) => pathname === t.to || pathname.startsWith(`${t.to}/`))?.key;
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-2 text-[14px] font-medium text-adm-muted">
            <SpyWordmark size="128x28" />
            {eyebrow && <span className="truncate">{eyebrow}</span>}
          </div>
          <h1 className="text-[28px] font-bold leading-[36px] tracking-[-0.01em] text-adm-ink sm:text-[32px] sm:leading-[40px]">{title}</h1>
          {description && <p className="mt-1 max-w-[760px] text-[15px] leading-[22px] text-adm-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {tabs && (
        <nav aria-label="auto(SPY)" className="overflow-x-auto border-b border-adm-border">
          <ul className="flex min-w-max gap-7">
            {items.map((t) => (
              <li key={t.key} className="flex">
                <Link
                  to={t.to}
                  aria-current={active === t.key ? "page" : undefined}
                  className={cn(
                    "-mb-px inline-flex min-h-[44px] items-center border-b-2 px-0.5 text-[15px] leading-[22px] whitespace-nowrap",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-primary",
                    active === t.key ? "border-adm-primary font-semibold text-adm-primary" : "border-transparent font-medium text-adm-muted hover:text-adm-ink",
                  )}
                >
                  {t.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}

export function SpyCard({ children, className, title, action, as: Tag = "section" }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode; as?: "section" | "div" }) {
  return (
    <Tag className={cn("rounded-xl border border-adm-border bg-adm-surface p-5 shadow-[0_1px_2px_rgba(13,33,58,0.04)]", className)}>
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-[20px] font-bold leading-[28px] text-adm-ink">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </Tag>
  );
}

const BAR: Record<string, string> = {
  info: "bg-adm-primary",
  success: "bg-[#15803D]",
  warning: "bg-[#D97706]",
  neutral: "bg-[#94A3B8]",
  danger: "bg-adm-danger",
};
const VALUE: Record<string, string> = {
  info: "text-adm-primary",
  success: "text-[#15803D]",
  warning: "text-[#B45309]",
  neutral: "text-adm-ink",
  danger: "text-adm-danger",
};

export function SpyStat({
  label,
  value,
  hint,
  tone = "neutral",
  icon,
  href,
}: {
  label: ReactNode;
  value: number | null;
  hint?: ReactNode;
  tone?: keyof typeof BAR;
  icon?: AutospyIconName;
  href?: string;
}) {
  const body = (
    <div className="relative flex h-full items-start justify-between gap-3 rounded-xl border border-adm-border bg-adm-surface py-4 pl-7 pr-4">
      <span aria-hidden="true" className={cn("absolute bottom-4 left-3 top-4 w-1 rounded-full", BAR[tone])} />
      <div className="min-w-0">
        <p className="text-[16px] font-medium leading-[22px] text-adm-ink">{label}</p>
        <p className={cn("mt-1 text-[32px] font-bold leading-[38px] tabular-nums", value === 0 ? "text-adm-ink" : VALUE[tone])}>{value == null ? "Unknown" : value.toLocaleString("en-US")}</p>
        {hint && <p className="mt-0.5 text-[13px] leading-[18px] text-adm-muted">{hint}</p>}
      </div>
      {icon && (
        <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-adm-selected">
          <SpyIcon name={icon} size={32} />
        </span>
      )}
    </div>
  );
  return href ? (
    <Link to={href} className="block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-primary">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Positive gap means our price is above the lowest comparable: amber, never green. */
export function GapChip({ cents, className }: { cents: number | null; className?: string }) {
  if (cents == null) return <span className={cn("inline-flex min-w-[80px] justify-center rounded-md bg-[#E5E9F0] px-3 py-1 text-[15px] font-bold text-adm-muted", className)} aria-label="Gap unknown">—</span>;
  const tone = cents > 0 ? "bg-[#FDF0D5] text-[#B45309]" : cents < 0 ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#E5E9F0] text-adm-ink";
  return <span className={cn("inline-flex min-w-[80px] justify-center rounded-md px-3 py-1 text-[16px] font-bold tabular-nums", tone, className)}>{formatCents(cents, { signed: true })}</span>;
}

/** A price decrease, always shown as a negative amount whatever sign the caller passes. */
export function DropChip({ cents }: { cents: number }) {
  const amount = formatCents(Math.abs(cents));
  return <span aria-label={`Down ${amount}`} className="inline-flex justify-center rounded-md bg-[#DCF5E3] px-3 py-1 text-[17px] font-bold tabular-nums text-[#15803D]">{"\u2212"}{amount}</span>;
}

export const TIER_LABEL: Record<MatchTier, string> = {
  exact_build: "Exact build",
  same_required_specs: "Same year, trim and drivetrain",
  similar_equipment: "Similar equipment",
  insufficient: "Not enough build data",
};

export const STATE_LABEL: Record<EvidenceState, string> = {
  ready: "Verified comparison",
  baseline_pending: "Baseline pending",
  no_new_observation: "No new observation",
  partial: "Partial coverage",
  stale: "Source stale",
  no_comparables: "No comparable vehicles",
  ambiguous_price: "Conditions unclear",
  missing_build: "Build details missing",
  provider_unavailable: "Source unavailable",
  license_unavailable: "Data license unavailable",
};

export const COVERAGE_LABEL: Record<ReportCoverage, string> = {
  complete: "Complete",
  partial: "Incomplete",
  no_new_data: "No new data",
  baseline_pending: "Baseline pending",
};

export type PositionBucket = "review" | "competitive" | "evidence";
export function bucketOf(p: PricePosition | undefined): PositionBucket {
  if (!p || !p.rank || p.gapCents == null) return "evidence";
  return p.gapCents > 0 ? "review" : "competitive";
}

export const EVIDENCE_LABEL: Record<NonNullable<PricePosition["evidenceQuality"]>, string> = {
  current_verified: "current / fees verified",
  current_headline: "current / advertised price only",
  partial: "partial / some dealers have older data",
  stale: "older data / not ranked",
  none: "no comparable evidence",
};

/** Evidence quality as its own status; never derived from the rank. */
export function evidenceText(p: PricePosition): string {
  if (p.evidenceQuality) return EVIDENCE_LABEL[p.evidenceQuality];
  return p.state === "ready" ? (p.basis === "verified_comparable_total" ? EVIDENCE_LABEL.current_verified : EVIDENCE_LABEL.current_headline) : STATE_LABEL[p.state].toLowerCase();
}

/** VIN rank (count of comparable VINs) over evidence quality, as two separate lines. */
export function EvidenceCell({ p }: { p: PricePosition | undefined }) {
  if (!p) return <span className="text-[14px] text-adm-muted">Not compared yet</span>;
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="text-[16px] font-bold tabular-nums">
        {p.rank ? `Price rank: ${p.rank.position} of ${p.rank.denominatorIncludesSubject} VINs` : "Price rank: not ranked"}
      </span>
      <span className="text-[13px] leading-[18px] text-adm-muted">Evidence: {evidenceText(p)}</span>
    </div>
  );
}

export function Banner({ tone = "info", icon, children, action }: { tone?: "info" | "warning"; icon?: AutospyIconName; children: ReactNode; action?: ReactNode }) {
  return (
    <div
      role={tone === "warning" ? "status" : undefined}
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-[15px] font-semibold leading-[22px]",
        tone === "warning" ? "border-[#F5C77E] bg-[#FEF3DC] text-[#7A3E00]" : "border-[#C9D8F6] bg-[#EEF3FD] text-[#0D213A]",
      )}
    >
      <SpyIcon name={icon ?? (tone === "warning" ? "alert" : "info")} size={24} />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

export const shortVin = (vin: string | null | undefined) => (vin ? `...${vin.slice(-6)}` : "—");

export const fmtDateTime = (iso: string | null | undefined, tz?: string) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz }) : "Unknown";

export const fmtDateYear = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "Unknown";

export function VehicleThumb({ src, alt }: { src: string | null | undefined; alt: string }) {
  return (
    <span className="inline-flex h-[44px] w-[80px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#EEF1F5]">
      {src ? <img src={src} alt={alt} loading="lazy" className="h-full w-full object-contain" /> : <SpyIcon name="car" size={24} />}
    </span>
  );
}
