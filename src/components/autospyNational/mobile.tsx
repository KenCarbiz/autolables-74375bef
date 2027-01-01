import { useNationalSourceValue } from "./source";
import { useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon, VehicleArt, type IconTone } from "./ui";

const QUERY = "(max-width: 767px)";

function subscribe(cb: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const mq = window.matchMedia(QUERY);
  mq.addEventListener?.("change", cb);
  return () => mq.removeEventListener?.("change", cb);
}

export function useIsMobile() {
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== "undefined" && !!window.matchMedia ? window.matchMedia(QUERY).matches : false),
    () => false,
  );
}

export const M_FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006B60]";

export const shortStamp = (iso: string) => {
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).replace(":00", "");
  return `${date} · ${time} ET`;
};

export function MobileHeader({ subtitle, left }: { subtitle: string; left: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 border-b-[3px] border-[#1FB29F] bg-[#112535] text-white">
      <div className="flex h-16 items-center gap-0 pl-1 pr-4">
        {left}
        <div className="min-w-0 flex-1 pl-px">
          <p className="relative top-[3px] text-[26px] font-bold leading-[28px] tracking-tight">
            auto<span className="text-[#2FB8A6]">(SPY)</span>
          </p>
          <p className="relative top-[0.5px] truncate text-[10.1px] font-medium leading-4 text-[#E6ECF1]">{subtitle}</p>
        </div>
        <SourceChip />
      </div>
    </header>
  );
}

export function HeaderIconButton({ icon, label, onClick, to }: { icon: "menu" | "arrow-left"; label: string; onClick?: () => void; to?: string }) {
  const cls = `inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 ${M_FOCUS}`;
  const glyph = icon === "menu" ? <Icon name="menu" tone="white" size={24} /> : <BackGlyph />;
  if (to)
    return (
      <Link to={to} aria-label={label} className={cls}>
        {glyph}
      </Link>
    );
  return (
    <button type="button" aria-label={label} onClick={onClick} className={cls}>
      {glyph}
    </button>
  );
}

function BackGlyph() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M20 12H5m0 0 6-6m-6 6 6 6" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MobileTitle({ store, asOf, title, sub }: { store: string; asOf: string; title: string; sub?: ReactNode }) {
  return (
    <div className="px-4 pt-3">
      <div className="flex items-start justify-between gap-2 text-[11px] leading-4 text-[#5B6676]">
        <span className="truncate pt-1">{store}</span>
        <span className="-mt-0.5 shrink-0 text-[10.5px]">{shortStamp(asOf)}</span>
      </div>
      <h1 className="mt-2 text-[26px] font-bold leading-8 tracking-[-0.01em] text-[#112535]">{title}</h1>
      {sub && <p className="mt-0.5 text-[13px] leading-5 text-[#5B6676]">{sub}</p>}
    </div>
  );
}

export interface TabItem {
  to: string;
  label: string;
  icon: string;
  active: boolean;
}

export function MobileTabs({ items, note, label }: { items: TabItem[]; note: string; label: string }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#D4D9E0] bg-white print:hidden">
      <p className="px-4 pt-[3px] text-[10px] leading-3 text-[#5B6676]">{note}</p>
      <nav aria-label={label} className="grid auto-cols-fr grid-flow-col justify-items-center pb-[7px] pt-[6px]">
        {items.map((t) => (
          <Link
            key={t.label}
            to={t.to}
            aria-current={t.active ? "page" : undefined}
            className={`flex h-[46px] w-[71px] flex-col items-center justify-start rounded-lg pt-[2px] text-[10px] leading-3 ${M_FOCUS} ${t.active ? "bg-[#E5F2EF] font-bold text-[#006B60]" : "text-[#5B6676]"}`}
          >
            <Icon name={t.icon} tone={t.active ? "teal" : "navy"} size={22} />
            <span className="mt-[1px]">{t.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function MStack({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3 px-4 pb-6 pt-3">{children}</div>;
}

export function MCard({ children, className = "", label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} className={`rounded-[10px] border border-[#D4D9E0] bg-white ${className}`}>
      {children}
    </section>
  );
}

export function MVehicleCard({ art, year = "2027 INFINITI", name, sub, label }: { art: string | null; year?: string; name: string; sub: string; label: string }) {
  return (
    <MCard className="flex items-center gap-3 px-2 py-2">
      <VehicleArt art={art} size="thumbnail" label={label} className="w-[128px] shrink-0" />
      <div className="min-w-0">
        <p className="text-[13px] leading-5 text-[#263746]">{year}</p>
        <p className="text-[18px] font-bold leading-6 text-[#112535]">{name}</p>
        <p className="mt-0.5 text-[13px] leading-5 text-[#5B6676]">{sub}</p>
      </div>
    </MCard>
  );
}

export function MHero({ art, name, sub, label }: { art: string | null; name: string; sub: string; label: string }) {
  return (
    <MCard className="px-4 pb-4 pt-2 text-center">
      <VehicleArt art={art} size="mobile" label={label} className="mx-auto w-[220px]" />
      <p className="mt-1 text-[18px] font-bold leading-6 text-[#112535]">{name}</p>
      <p className="mt-1 text-[13px] leading-5 text-[#5B6676]">{sub}</p>
    </MCard>
  );
}

export function MRows({ rows, label }: { rows: { k: ReactNode; v: ReactNode; vClass?: string }[]; label?: string }) {
  return (
    <MCard label={label} className="px-3">
      <dl>
        {rows.map((r, i) => (
          <div key={i} className={`flex min-h-[40px] items-center justify-between gap-3 py-2 ${i ? "border-t border-[#E4E7EC]" : ""}`}>
            <dt className="text-[13px] leading-5 text-[#5B6676]">{r.k}</dt>
            <dd className={`text-right text-[15px] font-semibold leading-5 ${r.vClass ?? "text-[#112535]"}`}>{r.v}</dd>
          </div>
        ))}
      </dl>
    </MCard>
  );
}

const NOTE: Record<"info" | "success" | "warn", { bg: string; icon: string; tone: IconTone }> = {
  info: { bg: "bg-[#EAF1F7]", icon: "info", tone: "navy" },
  success: { bg: "bg-[#E8F3EF]", icon: "check-circle", tone: "green" },
  warn: { bg: "bg-[#FBF3E1]", icon: "alert", tone: "navy" },
};

export function MNote({ tone = "info", children }: { tone?: "info" | "success" | "warn"; children: ReactNode }) {
  const n = NOTE[tone];
  return (
    <div className={`flex items-start gap-3 rounded-[10px] px-3 py-3 text-[13px] leading-[18px] text-[#112535] ${n.bg}`}>
      <Icon name={n.icon} tone={n.tone} size={20} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function MButton({ to, children, variant = "primary", onClick, type = "button", disabled }: { to?: string; children: ReactNode; variant?: "primary" | "secondary"; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean }) {
  const cls = `flex min-h-[48px] w-full items-center justify-center rounded-lg px-4 text-[16px] font-semibold ${M_FOCUS} ${
    variant === "primary" ? "bg-[#006B60] text-white hover:bg-[#005A51]" : "border border-[#D4D9E0] bg-white text-[#006B60] hover:bg-[#F4F6F7]"
  } ${disabled ? "opacity-60" : ""}`;
  if (to && !disabled)
    return (
      <Link to={to} className={cls}>
        {children}
      </Link>
    );
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}

export interface NavRow {
  icon: string;
  title: ReactNode;
  sub?: ReactNode;
  to?: string;
  onClick?: () => void;
  right?: ReactNode;
}

export function MNavList({ rows, label }: { rows: NavRow[]; label?: string }) {
  return (
    <MCard label={label} className="px-3">
      <ul>
        {rows.map((r, i) => {
          const body = (
            <>
              <Icon name={r.icon} tone="navy" size={22} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold leading-5 text-[#112535]">{r.title}</span>
                {r.sub && <span className="block text-[12px] leading-4 text-[#5B6676]">{r.sub}</span>}
              </span>
              {r.right}
              {(r.to || r.onClick) && <Icon name="chevron" tone="navy" size={20} />}
            </>
          );
          const cls = `flex min-h-[50px] w-full items-center gap-3 py-2 text-left ${M_FOCUS}`;
          return (
            <li key={i} className={i ? "border-t border-[#E4E7EC]" : ""}>
              {r.to ? (
                <Link to={r.to} className={cls}>
                  {body}
                </Link>
              ) : r.onClick ? (
                <button type="button" onClick={r.onClick} className={cls}>
                  {body}
                </button>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </MCard>
  );
}

export function MKpis({ items }: { items: { label: string; value: ReactNode; sub: ReactNode; valueClass?: string; to?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {items.map((k) => {
        const body = (
          <>
            <p className="text-[13px] leading-5 text-[#263746]">{k.label}</p>
            <p className={`mt-1 text-[30px] font-bold leading-9 tracking-[-0.01em] ${k.valueClass ?? "text-[#112535]"}`}>{k.value}</p>
            <p className="mt-0.5 text-[11px] leading-4 text-[#5B6676]">{k.sub}</p>
          </>
        );
        const cls = "block rounded-[10px] border border-[#D4D9E0] bg-white px-3 py-2.5";
        return k.to ? (
          <Link key={k.label} to={k.to} className={`${cls} ${M_FOCUS}`}>
            {body}
          </Link>
        ) : (
          <div key={k.label} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

export function MSegmented<V extends string>({ value, options, onChange, label }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1 rounded-[10px] border border-[#D4D9E0] bg-white p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-[40px] rounded-lg text-[14px] font-semibold ${M_FOCUS} ${value === o.value ? "bg-[#006B60] text-white" : "text-[#112535]"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const DEALER_NOTE = "Synthetic snapshot • No production actions";
export const LIVE_NOTE = "Live snapshot • Stored data only • No automatic repricing";

function SourceChip() {
  const live = useNationalSourceValue() === "live";
  return (
    <span className={`h-[27px] w-[83px] shrink-0 rounded-md pt-0.5 text-center text-[11px] font-bold leading-4 ${live ? "bg-white text-[#112535]" : "bg-[#E3F3EE] text-[#0F6B5E]"}`}>{live ? "Live data" : "Demo data"}</span>
  );
}
export const CUSTOMER_NOTE = "Illustrative demo • Not a live offer";
