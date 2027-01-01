import { useNationalSourceValue } from "./source";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { STATUS_LABEL, formatMoney, type Cents, type PositionStatus } from "@/lib/autospyNational/engine";

const iconUrls = import.meta.glob("/src/assets/autospyNational/icons/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const vehicleUrls = import.meta.glob("/src/assets/autospyNational/vehicles/*.png", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const stateUrls = import.meta.glob("/src/assets/autospyNational/states/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const bgUrls = import.meta.glob("/src/assets/autospyNational/backgrounds/*.jpg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

export const T = {
  navy: "#112535",
  teal: "#006B60",
  signature: "#2FB8A6",
  mist: "#F4F6F7",
  graphite: "#263746",
  border: "#D0D5DD",
  muted: "#5B6676",
};

export const STATUS_COLOR: Record<PositionStatus, { bar: string; chipBg: string; chipText: string }> = {
  behind: { bar: "#B4233C", chipBg: "#F8E1E6", chipText: "#8A1A2E" },
  slight: { bar: "#E9B7C0", chipBg: "#FBEFF2", chipText: "#8A1A2E" },
  inline: { bar: "#98A2B3", chipBg: "#EEF0F3", chipText: "#344054" },
  competitive: { bar: "#23835B", chipBg: "#E3F2EA", chipText: "#17603F" },
  gross: { bar: "#B7862B", chipBg: "#F7EDD8", chipText: "#7A5713" },
  missing: { bar: "#477DB3", chipBg: "#E4EDF7", chipText: "#2C5A88" },
};

export type IconTone = "navy" | "teal" | "white" | "muted" | "red" | "green" | "gold" | "blue" | "pink";

export function Icon({ name, tone = "navy", size = 24, className = "" }: { name: string; tone?: IconTone; size?: number; className?: string }) {
  const url = iconUrls[`/src/assets/autospyNational/icons/${name}_${tone}.svg`] ?? iconUrls[`/src/assets/autospyNational/icons/${name}_navy.svg`];
  if (!url) return null;
  return <img src={url} width={size} height={size} alt="" aria-hidden="true" className={`shrink-0 ${className}`} style={{ width: size, height: size }} />;
}

export type ArtSize = "desktop" | "tablet" | "mobile" | "thumbnail";

export function VehicleArt({ art, size, className = "", label }: { art: string | null; size: ArtSize; className?: string; label: string }) {
  const url = art ? vehicleUrls[`/src/assets/autospyNational/vehicles/${art}_${size}.png`] : undefined;
  const ratio = size === "thumbnail" ? "16 / 10" : size === "mobile" ? "3 / 2" : "16 / 9";
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ aspectRatio: ratio }}>
      <img
        src={url ?? stateUrls["/src/assets/autospyNational/states/vehicle_unavailable.svg"]}
        alt={url ? `${label} (illustrative demo artwork, not a photo of this vehicle)` : `${label}: photo unavailable`}
        className="h-full w-full object-contain"
      />
    </div>
  );
}

export const showroomUrl = (size: "desktop" | "tablet" | "mobile") => bgUrls[`/src/assets/autospyNational/backgrounds/showroom_vehicle_${size}.jpg`];
export const stateUrl = (name: string) => stateUrls[`/src/assets/autospyNational/states/${name}.svg`];

export function Card({ children, className = "", as: As = "section", label }: { children: ReactNode; className?: string; as?: "section" | "div" | "article"; label?: string }) {
  return (
    <As aria-label={label} className={`min-w-0 rounded-xl border bg-white ${className}`} style={{ borderColor: T.border }}>
      {children}
    </As>
  );
}

export function CardHeader({ title, sub, right, level = 2 }: { title: string; sub?: ReactNode; right?: ReactNode; level?: 2 | 3 }) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <H className={`font-bold tracking-tight text-[#112535] ${level === 2 ? "text-[21px] leading-7 lg:text-[26px] lg:leading-8" : "text-[18px] leading-6"}`}>{title}</H>
        {sub && <p className="mt-0.5 text-[14px] leading-5 text-[#344054] lg:text-[15px]">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function StatusChip({ status, compact = false }: { status: PositionStatus; compact?: boolean }) {
  const c = STATUS_COLOR[status];
  return (
    <span
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-md font-semibold ${compact ? "px-2 py-0.5 text-[12px]" : "min-w-[104px] px-2.5 py-1 text-[14px]"}`}
      style={{ background: c.chipBg, color: c.chipText }}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Money({ cents, signed = false, className = "" }: { cents: Cents | null; signed?: boolean; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{formatMoney(cents, { signed })}</span>;
}

export function DemoBadge({ dark = false }: { dark?: boolean }) {
  const source = useNationalSourceValue();
  if (source === "live")
    return (
      <span className={`inline-flex items-center rounded-lg px-3 py-1.5 text-[15px] font-bold ${dark ? "bg-white/10 text-white" : "bg-[#112535] text-white"}`}>
        Live data
      </span>
    );
  return (
    <span
      className={`inline-flex items-center rounded-lg px-3 py-1.5 text-[15px] font-bold ${dark ? "bg-white/10 text-white" : "bg-[#DDF3EC] text-[#112535]"}`}
    >
      Demo data
    </span>
  );
}

export function Btn({
  to,
  onClick,
  children,
  variant = "secondary",
  icon,
  disabled,
  disabledReason,
  className = "",
  type = "button",
}: {
  to?: string;
  onClick?: () => void;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  icon?: string;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
  type?: "button" | "submit";
}) {
  const base = `inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 text-[15px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2FB8A6] ${className}`;
  const style =
    variant === "primary"
      ? "bg-[#006B60] text-white hover:bg-[#005A51]"
      : variant === "ghost"
        ? "text-[#006B60] hover:bg-[#E6F4F2]"
        : "border border-[#D0D5DD] bg-white text-[#112535] hover:bg-[#F4F6F7]";
  const tone: IconTone = variant === "primary" ? "white" : variant === "ghost" ? "teal" : "navy";
  const inner = (
    <>
      {icon && <Icon name={icon} tone={tone} size={20} />}
      {children}
    </>
  );
  if (disabled) {
    return (
      <span className="inline-flex flex-col">
        <button type="button" disabled aria-disabled="true" className={`${base} cursor-not-allowed border border-[#D0D5DD] bg-[#F4F6F7] text-[#667085]`} title={disabledReason}>
          {inner}
        </button>
        {disabledReason && <span className="mt-1 text-[12px] text-[#5B6676]">{disabledReason}</span>}
      </span>
    );
  }
  if (to) {
    return (
      <Link to={to} className={`${base} ${style}`}>
        {inner}
      </Link>
    );
  }
  return (
    <button type={type} onClick={onClick} className={`${base} ${style}`}>
      {inner}
    </button>
  );
}

export function Kpi({ icon, iconTone = "navy", label, value, valueClass, sub, accent, danger = false }: { icon: string; iconTone?: IconTone; label: string; value: ReactNode; valueClass: string; sub: ReactNode; accent?: string; danger?: boolean }) {
  return (
    <Card className={`relative flex min-w-0 flex-col gap-1 overflow-hidden px-5 py-3.5 ${danger ? "!border-[#B4233C] ring-1 ring-[#F2C4CD]" : ""}`} as="div">
      {accent && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1" style={{ background: accent }} />}
      <div className="flex items-center gap-2">
        <Icon name={icon} tone={iconTone} size={28} />
        <span className="truncate text-[15px] font-bold leading-5 text-[#112535] 2xl:text-[17px]">{label}</span>
      </div>
      <div className={`text-[34px] font-extrabold leading-[42px] tracking-tight tabular-nums lg:text-[40px] lg:leading-[46px] 2xl:text-[44px] 2xl:leading-[50px] ${valueClass}`}>{value}</div>
      <div className="truncate text-[14px] leading-5 text-[#344054] 2xl:text-[15px]">{sub}</div>
    </Card>
  );
}

export function Notice({ tone = "info", children, icon = "info" }: { tone?: "info" | "warn" | "unavailable"; children: ReactNode; icon?: string }) {
  const cls = tone === "warn" ? "border-[#E8C98F] bg-[#FDF6E7] text-[#5C4210]" : tone === "unavailable" ? "border-[#B9CDE3] bg-[#EEF4FA] text-[#22476B]" : "border-[#D0D5DD] bg-[#F8F9FA] text-[#344054]";
  return (
    <div role="note" className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[14px] leading-5 ${cls}`}>
      <Icon name={icon} tone={tone === "info" ? "muted" : tone === "warn" ? "gold" : "blue"} size={20} className="mt-0.5" />
      <div>{children}</div>
    </div>
  );
}

export function Segmented<V extends string>({ value, options, onChange, label, large = false }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; label: string; large?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex rounded-lg border border-[#D0D5DD] ${large ? "bg-white" : "bg-[#F4F6F7] p-1"}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-[44px] rounded-md font-semibold ${large ? "px-3 text-[14px] min-[1400px]:px-[25px] min-[1400px]:text-[16px]" : "px-3 text-[14px]"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6] ${value === o.value ? "bg-[#006B60] text-white" : "text-[#263746] hover:bg-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[#EEF0F3] py-2 text-[14px] last:border-0">
      <dt className="text-[#5B6676]">{k}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-[#112535] tabular-nums">{v}</dd>
    </div>
  );
}

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET";
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", year: "numeric" });
