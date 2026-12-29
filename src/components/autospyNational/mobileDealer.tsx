import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { STATUS_LABEL, classify, formatMoney, symmetricScale, type Cents } from "@/lib/autospyNational/engine";
import type { DivergingRow } from "./charts";
import { M_FOCUS, MCard } from "./mobile";
import { PageTitle } from "./Shell";
import { Icon, STATUS_COLOR, VehicleArt, type IconTone } from "./ui";

export const gapText = (gap: Cents | null) => {
  const s = classify(gap, 0);
  return s === "behind" || s === "slight" ? "text-[#B4233C]" : s === "competitive" || s === "gross" ? "text-[#006B60]" : "text-[#5B6676]";
};

export const mMoney = (c: Cents | null) => formatMoney(c, { signed: true }).replace("-", "\u2212");

export function MTitle({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <div className={`-mt-[7px] [&_h1]:mt-[7px] [&_h1+p]:mt-px [&_span+span]:mt-px ${sub ? "-mb-1" : ""}`}>
      <PageTitle title={title} sub={sub} />
    </div>
  );
}

export function MStats({ items }: { items: { label: string; value: ReactNode; sub: ReactNode; valueClass?: string; to?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {items.map((k) => {
        const body = (
          <>
            <p className="text-[12.2px] leading-5 text-[#5B6676]">{k.label}</p>
            <p className={`mt-1 whitespace-nowrap text-[29px] font-bold leading-9 tracking-[-0.01em] ${k.valueClass ?? "text-[#112535]"}`}>{k.value}</p>
            <p className="mt-px text-[10px] leading-4 text-[#5B6676]">{k.sub}</p>
          </>
        );
        const cls = "block min-w-0 rounded-[10px] border border-[#D4D9E0] bg-white px-[11px] pb-[6px] pt-[7px]";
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

export function MSection({ title }: { title: string }) {
  return <h2 className="-mb-1.5 h-[21px] text-[17px] font-bold leading-[21px] text-[#112535]">{title}</h2>;
}

export function MLinkList({
  rows,
  label,
}: {
  rows: { key: string; icon: string; tone?: IconTone; title: ReactNode; sub: ReactNode; to?: string; onClick?: () => void; expanded?: boolean }[];
  label: string;
}) {
  return (
    <MCard label={label} className="py-[5px] pl-3.5 pr-3">
      <ul>
        {rows.map((r, i) => {
          const body = (
            <>
              <Icon name={r.icon} tone={r.tone ?? "teal"} size={22} className="mt-[13px] self-start" />
              <span className={`ml-3 flex min-w-0 flex-1 items-center gap-2 self-stretch ${i < rows.length - 1 ? "border-b border-[#E4E7EC]" : ""}`}>
                <span className="min-w-0 flex-1 self-start pt-1.5">
                  <span className="block text-[14.2px] font-semibold leading-5 text-[#112535]">{r.title}</span>
                  <span className="mt-px block text-[11.3px] leading-4 text-[#5B6676]">{r.sub}</span>
                </span>
                {(r.to || r.onClick) && <Icon name={r.expanded ? "chevron-down" : "chevron"} tone="navy" size={20} className="mt-[14px] self-start" />}
              </span>
            </>
          );
          const cls = `flex min-h-[54px] w-full items-center text-left ${M_FOCUS}`;
          return (
            <li key={r.key}>
              {r.to ? (
                <Link to={r.to} className={cls}>
                  {body}
                </Link>
              ) : r.onClick ? (
                <button type="button" onClick={r.onClick} aria-expanded={r.expanded} className={cls}>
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

export function MFacts({ rows, label }: { rows: { k: string; v: ReactNode; vClass?: string }[]; label: string }) {
  return (
    <MCard label={label} className="px-[13px] pb-1.5 pt-2">
      <dl>
        {rows.map((r, i) => (
          <div key={r.k} className={`flex min-h-[44px] items-start justify-between gap-3 pt-2 ${i ? "border-t border-[#E4E7EC]" : ""}`}>
            <dt className="text-[13.3px] leading-5 text-[#5B6676]">{r.k}</dt>
            <dd className={`text-right text-[15.5px] font-semibold leading-5 ${r.vClass ?? "text-[#112535]"}`}>{r.v}</dd>
          </div>
        ))}
      </dl>
    </MCard>
  );
}

export function MInfo({ tone = "info", children }: { tone?: "info" | "success" | "warn"; children: ReactNode }) {
  const n = {
    info: { bg: "bg-[#EAF1F9]", icon: "info", tone: "navy" as IconTone },
    success: { bg: "bg-[#E8F3F0]", icon: "check-circle", tone: "teal" as IconTone },
    warn: { bg: "bg-[#FBF3E1]", icon: "alert", tone: "navy" as IconTone },
  }[tone];
  return (
    <div role="note" className={`flex min-h-[50px] gap-[11px] rounded-[10px] px-3 py-2.5 text-[13.3px] leading-[18px] text-[#112535] ${n.bg} items-start`}>
      <Icon name={n.icon} tone={n.tone} size={20} className="mt-1" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function MToggle<V extends string>({ value, options, onChange, label }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid h-11 grid-cols-2 rounded-[10px] bg-white ring-1 ring-inset ring-[#D4D9E0]">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => value !== o.value && onChange(o.value)} className={`h-11 p-[3px] ${M_FOCUS}`}>
          <span className={`flex h-full items-center justify-center rounded-[6px] pb-1.5 text-[13.3px] font-semibold ${value === o.value ? "bg-[#006B60] text-white shadow-[0_0_0_1px_rgba(0,107,96,0.06)]" : "text-[#112535]"}`}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function MHeroCard({ art, name, sub, label }: { art: string | null; name: string; sub: string; label: string }) {
  return (
    <MCard className="px-2 pb-[9px] pt-1.5 text-center">
      <VehicleArt art={art} size="mobile" label={label} className="mx-auto w-[172px] [&>img]:scale-[1.66]" />
      <p className="text-[17px] font-bold leading-6 text-[#112535]">{name}</p>
      <p className="mt-1 text-[12.5px] leading-5 text-[#5B6676]">{sub}</p>
    </MCard>
  );
}

export function MCarCard({ art, year, name, sub, label }: { art: string | null; year: string; name: string; sub: string; label: string }) {
  return (
    <MCard className="flex h-[100px] items-center gap-[15px] px-[11px]">
      <VehicleArt art={art} size="thumbnail" label={label} className="w-[130px] shrink-0 [&>img]:scale-[1.65]" />
      <div className="min-w-0 pt-px">
        <p className="text-[13px] leading-5 text-[#5B6676]">{year}</p>
        <p className="text-[17.5px] font-bold leading-6 text-[#112535]">{name}</p>
        <p className="mt-0.5 text-[12.5px] leading-5 text-[#5B6676]">{sub}</p>
      </div>
    </MCard>
  );
}

export function MVehicleList({ items, label }: { items: { key: string; art: string | null; name: string; sub: string; value: Cents | null; to: string }[]; label: string }) {
  return (
    <MCard label={label} className="px-2.5 py-1">
      <ul>
        {items.map((v) => (
          <li key={v.key}>
            <Link to={v.to} className={`flex h-16 items-start gap-[9px] ${M_FOCUS}`}>
              <VehicleArt art={v.art} size="thumbnail" label={v.name} className="mt-[7px] w-[70px] shrink-0 [&>img]:scale-[1.42]" />
              <span className="flex h-[60px] min-w-0 flex-1 items-start justify-between gap-2 border-b border-[#E4E7EC] pt-1.5">
                <span className="min-w-0">
                  <span className="block truncate text-[13.5px] font-semibold leading-5 text-[#112535]">{v.name}</span>
                  <span className="block truncate text-[11.5px] leading-[18px] text-[#5B6676]">{v.sub}</span>
                </span>
                <span className={`mt-[5px] shrink-0 pr-1.5 text-[14.5px] font-bold leading-5 ${gapText(v.value)}`}>{mMoney(v.value)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </MCard>
  );
}

export function MBars({ rows, metric, tall = false }: { rows: DivergingRow[]; metric: string; tall?: boolean }) {
  const scale = symmetricScale(rows.map((r) => r.gap));
  const pos = (c: number) => 50 + (c / scale.maxAbs) * 50;
  const cols = "grid grid-cols-[minmax(0,150px)_minmax(0,1fr)_62px]";
  return (
    <MCard label={`${metric} by model and trim`} className="px-[13px] pb-0 pt-[9px]">
      <p className="h-[27px] text-[12.5px] leading-5 text-[#5B6676]">Worst eligible VIN · model / trim</p>
      <ul>
        {rows.map((r) => {
          const g = r.gap;
          return (
            <li key={r.key}>
              <Link
                to={r.href}
                aria-label={`${r.label}, ${r.inStock} in stock. ${metric} ${formatMoney(g, { signed: true })}. ${STATUS_LABEL[r.status]}. Open drilldown.`}
                className={`${cols} relative items-start border-b border-[#E9ECF0] ${tall ? "h-[50px] pt-1.5" : "h-[39px] pt-1 after:absolute after:inset-x-0 after:-inset-y-[3px]"} ${M_FOCUS}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] font-semibold leading-4 text-[#112535]">{r.label}</span>
                  <span className="block text-[10.5px] leading-[14px] text-[#5B6676]">{r.inStock} in stock</span>
                </span>
                <span className={`relative h-[11px] ${tall ? "mt-[3px]" : "mt-[5px]"} rounded-[3px] bg-[#E8EBEF]`} aria-hidden="true">
                  {g !== null && (
                    <span className="absolute inset-y-0 rounded-[3px]" style={{ left: `${Math.min(pos(g), 50)}%`, width: `${Math.abs(pos(g) - 50)}%`, minWidth: 3, background: STATUS_COLOR[r.status].bar }} />
                  )}
                  <span className={`absolute left-1/2 w-px bg-[#A9B0BA] ${tall ? "-bottom-[29px] -top-[11px]" : "-bottom-[18px] -top-[11px]"}`} />
                </span>
                <span
                  className={`whitespace-nowrap text-right text-[13px] font-bold leading-[17px] ${tall ? "" : "mt-[3px]"}`}
                  style={{ color: r.status === "behind" ? "#B4233C" : r.status === "competitive" ? "#006B60" : r.status === "gross" ? "#8A6418" : "#5B6676" }}
                >
                  {mMoney(g)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className={`${cols} h-[18px]`} aria-hidden="true">
        <span />
        <span className="flex justify-between text-[9.5px] leading-[16px] text-[#5B6676]">
          <span className="-translate-x-1/2">{mMoney(-scale.maxAbs)}</span>
          <span>$0</span>
          <span className="translate-x-1/2">{mMoney(scale.maxAbs)}</span>
        </span>
      </div>
    </MCard>
  );
}

export function MStack({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3 px-4 pb-6 pt-3 font-medium tracking-[-0.17px]">{children}</div>;
}

export function MButton({ to, children, variant = "primary", onClick, disabled }: { to?: string; children: ReactNode; variant?: "primary" | "secondary"; onClick?: () => void; disabled?: boolean }) {
  const cls = `flex min-h-[48px] w-full items-center justify-center rounded-[8px] px-4 pb-1.5 text-center text-[15.4px] font-semibold ${M_FOCUS} ${
    variant === "primary" ? "bg-[#006B60] text-white hover:bg-[#005A51]" : "border border-[#D4D9E0] bg-white text-[#006B60] hover:bg-[#F4F6F7]"
  } ${disabled ? "opacity-60" : ""}`;
  if (to && !disabled)
    return (
      <Link to={to} className={cls}>
        {children}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}
