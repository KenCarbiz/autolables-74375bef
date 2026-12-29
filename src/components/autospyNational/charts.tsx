import { useState } from "react";
import { Link } from "react-router-dom";
import { STATUS_LABEL, formatMoney, symmetricScale, type Cents, type PositionStatus } from "@/lib/autospyNational/engine";
import { Icon, STATUS_COLOR, StatusChip, VehicleArt } from "./ui";

export interface DivergingRow {
  key: string;
  label: string;
  sub: string;
  gap: Cents | null;
  status: PositionStatus;
  href: string;
  tooltip: string;
  art?: string | null;
  inStock?: number;
  checked?: string;
}

const pct = (n: number) => `${n}%`;

export function DivergingChart({ rows, metricLabel, compact = false, showTable = true }: { rows: DivergingRow[]; metricLabel: string; compact?: boolean; showTable?: boolean }) {
  const [table, setTable] = useState(false);
  const scale = symmetricScale(rows.map((r) => r.gap));
  const pos = (c: Cents) => 50 + (c / scale.maxAbs) * 50;
  const rowH = compact ? "min-h-[44px] lg:min-h-[37px]" : "min-h-[48px]";
  return (
    <div>
      {table ? (
        <div>
        <button type="button" onClick={() => setTable(false)} aria-pressed={true} className="mb-2 min-h-[44px] rounded-md px-1 text-[13px] font-semibold text-[#006B60] underline-offset-2 hover:underline">
          Show chart
        </button>
        <table className="w-full text-left text-[14px]">
          <caption className="sr-only">{metricLabel}</caption>
          <thead>
            <tr className="border-b border-[#D0D5DD] text-[13px] text-[#5B6676]">
              <th className="py-2 font-semibold">Model / trim</th>
              <th className="py-2 font-semibold">Eligible / in stock</th>
              <th className="py-2 text-right font-semibold">{metricLabel}</th>
              <th className="py-2 pl-3 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-[#EEF0F3]">
                <td className="py-2 font-semibold text-[#112535]">
                  <Link className="underline-offset-2 hover:underline" to={r.href}>
                    {r.label}
                  </Link>
                </td>
                <td className="py-2 text-[#5B6676]">{r.sub}</td>
                <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(r.gap, { signed: true })}</td>
                <td className="py-2 pl-3">
                  <StatusChip status={r.status} compact />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <div role="list" aria-label={metricLabel}>
          {rows.map((r) => {
            const c = STATUS_COLOR[r.status];
            const g = r.gap;
            const left = g === null ? 50 : Math.min(pos(g), 50);
            const width = g === null ? 0 : Math.abs(pos(g) - 50);
            return (
              <Link
                role="listitem"
                key={r.key}
                to={r.href}
                title={r.tooltip}
                aria-label={`${r.label}, ${r.sub}. ${metricLabel} ${formatMoney(g, { signed: true })}. ${STATUS_LABEL[r.status]}. Open drilldown.`}
                className={`group grid ${rowH} grid-cols-[minmax(96px,150px)_1fr_auto] items-center gap-3 rounded-md px-1 hover:bg-[#F4F6F7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6] sm:grid-cols-[minmax(110px,160px)_1fr_120px_20px]`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[16px] font-bold leading-5 text-[#112535]">{r.label}</span>
                  <span className="block text-[13px] leading-4 text-[#4A5565]">{r.sub}</span>
                </span>
                <span className="relative h-8" aria-hidden="true">
                  {scale.ticks.map((t) => (
                    <span key={t} className="absolute inset-y-0 w-px" style={{ left: pct(pos(t)), background: t === 0 ? "#263746" : "#E4E7EC" }} />
                  ))}
                  {g === null ? (
                    <span className="absolute top-1/2 -translate-y-1/2 rounded border border-dashed px-1 text-[11px] font-semibold" style={{ left: "calc(50% + 6px)", borderColor: c.bar, color: c.chipText }}>
                      no comparison
                    </span>
                  ) : (
                    <>
                      <span className="absolute top-0.5 bottom-0.5 rounded-[3px]" style={{ left: pct(left), width: pct(width), background: c.bar, minWidth: g === 0 ? 2 : undefined }} />
                      {width >= 18 ? (
                        <span
                          className="absolute top-1/2 hidden -translate-y-1/2 px-2 text-[15px] font-bold tabular-nums sm:block"
                          style={g < 0 ? { left: pct(left), color: r.status === "slight" ? "#8A1A2E" : "#FFFFFF" } : { left: pct(50 + width), transform: "translate(-100%, -50%)", color: r.status === "competitive" || r.status === "gross" ? "#FFFFFF" : "#263746" }}
                        >
                          {formatMoney(g, { signed: true })}
                        </span>
                      ) : (
                        <span
                          className="absolute top-1/2 hidden -translate-y-1/2 px-1.5 text-[15px] font-bold tabular-nums sm:block"
                          style={g < 0 ? { right: pct(100 - left), color: "#8A1A2E" } : { left: pct(50 + width), color: g > 10000 ? "#17603F" : "#344054" }}
                        >
                          {formatMoney(g, { signed: true })}
                        </span>
                      )}
                    </>
                  )}
                </span>
                <span className="text-right text-[15px] font-bold tabular-nums sm:sr-only" style={{ color: g === null ? "#2C5A88" : g < 0 ? "#8A1A2E" : g > 100 * 100 ? "#17603F" : "#344054" }}>
                  {formatMoney(g, { signed: true })}
                </span>
                <span className="hidden sm:block">
                  <StatusChip status={r.status} />
                </span>
                <span className="hidden sm:block">
                  <Icon name="chevron" tone="muted" size={20} />
                </span>
              </Link>
            );
          })}
          <div className="grid grid-cols-[minmax(96px,150px)_1fr_auto] items-center gap-3 px-1 pt-1 sm:grid-cols-[minmax(110px,160px)_1fr_120px_20px]">
            {showTable ? (
              <button
                type="button"
                onClick={() => setTable((t) => !t)}
                aria-pressed={table}
                className="min-h-[44px] justify-self-start rounded-md px-1 text-left text-[13px] font-semibold text-[#006B60] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]"
              >
                {table ? "Show chart" : "Show as table"}
              </button>
            ) : (
              <span />
            )}
            <span className="relative h-5" aria-hidden="true">
              {scale.ticks.map((t, i) => (
                <span
                  key={t}
                  className={`absolute -translate-x-1/2 text-[13px] tabular-nums text-[#344054] ${i % 2 && scale.ticks.length > 7 ? "hidden md:inline" : ""}`}
                  style={{ left: pct(pos(t)) }}
                >
                  {formatMoney(t, { signed: true })}
                </span>
              ))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function LedgerChart({ rows, metricLabel }: { rows: DivergingRow[]; metricLabel: string }) {
  const scale = symmetricScale(rows.map((r) => r.gap));
  const pos = (c: Cents) => 50 + (c / scale.maxAbs) * 50;
  const cols = "grid-cols-[64px_minmax(120px,170px)_1fr_auto] lg:grid-cols-[76px_minmax(140px,190px)_1fr_100px_80px_110px_40px]";
  return (
    <div>
      <div className={`hidden ${cols} items-center gap-3 rounded-lg bg-[#F0F2F5] px-2 py-2 text-[15px] font-semibold text-[#112535] lg:grid`} aria-hidden="true">
        <span className="col-span-2 pl-3">Model / Trim</span>
        <span className="text-center">Your position vs. market ({metricLabel})</span>
        <span />
        <span className="text-center">In stock</span>
        <span>Last checked</span>
        <span />
      </div>
      <ul aria-label={metricLabel}>
        {rows.map((r) => {
          const c = STATUS_COLOR[r.status];
          const g = r.gap;
          const left = g === null ? 50 : Math.min(pos(g), 50);
          const width = g === null ? 0 : Math.abs(pos(g) - 50);
          return (
            <li key={r.key} className="border-b border-[#EEF0F3]">
              <Link
                to={r.href}
                title={r.tooltip}
                aria-label={`${r.label}, ${r.sub}. ${metricLabel} ${formatMoney(g, { signed: true })}. ${STATUS_LABEL[r.status]}. Open drilldown.`}
                className={`grid ${cols} min-h-[46px] items-center gap-3 rounded-md px-2 hover:bg-[#F7F8FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]`}
              >
                <VehicleArt art={r.art ?? null} size="thumbnail" label={r.label} className="w-[64px] lg:w-[76px]" />
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="truncate text-[17px] font-bold leading-5 text-[#112535]">{r.label}</span>
                  <span className="sr-only">{STATUS_LABEL[r.status]}</span>
                </span>
                <span className="relative hidden h-4 rounded-full bg-[#E4E7EC] lg:block" aria-hidden="true">
                  <span className="absolute -inset-y-2 left-1/2 w-px bg-[#263746]" />
                  {g !== null && <span className="absolute inset-y-0 rounded-full" style={{ left: pct(left), width: pct(width), background: c.bar, minWidth: 6 }} />}
                </span>
                <span className="text-right text-[18px] font-bold tabular-nums lg:text-left" style={{ color: g === null ? "#2C5A88" : g < 0 ? "#B4233C" : g > 10000 ? (r.status === "gross" ? "#7A5713" : "#17603F") : "#344054" }}>
                  {formatMoney(g, { signed: true })}
                </span>
                <span className="hidden text-center text-[17px] tabular-nums text-[#263746] lg:block">{r.inStock ?? ""}</span>
                <span className="hidden items-center gap-2 text-[15px] text-[#263746] lg:flex">
                  {r.checked && <Icon name="check-circle" tone="green" size={20} />}
                  {r.checked ?? "Not checked"}
                </span>
                <span className="hidden h-9 w-9 items-center justify-center rounded-lg border border-[#D0D5DD] lg:inline-flex">
                  <Icon name="chevron" tone="navy" size={20} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className={`hidden ${cols} gap-3 px-2 pt-2 lg:grid`} aria-hidden="true">
        <span />
        <span />
        <span className="relative h-5">
          {scale.ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2 text-[14px] tabular-nums text-[#263746]" style={{ left: pct(pos(t)) }}>
              {formatMoney(t, { signed: true })}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

export function StatusLegend({ className = "" }: { className?: string }) {
  const items: [PositionStatus, string][] = [
    ["behind", "at or below -$300"],
    ["slight", "-$299 to -$101"],
    ["inline", "within $100"],
    ["competitive", "+$101 or more"],
    ["gross", "+$300 with a policy proposal"],
    ["missing", "no qualifying comparison"],
  ];
  return (
    <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[#344054] ${className}`} aria-label="Status legend">
      {items.map(([s, d]) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-3.5 w-3.5 rounded-full" style={{ background: STATUS_COLOR[s].bar }} />
          <span className="font-semibold">{STATUS_LABEL[s]}</span> <span className="text-[#5B6676]">({d})</span>
        </li>
      ))}
    </ul>
  );
}

export interface LadderPoint {
  key: string;
  label: string;
  value: Cents;
  kind: "own" | "competitor" | "proposal";
}

export function PriceLadder({ points, caption, hideList = false }: { points: LadderPoint[]; caption: string; hideList?: boolean }) {
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.08, 10000);
  const min = lo - pad;
  const max = hi + pad;
  const x = (v: Cents) => ((v - min) / (max - min)) * 100;
  const sorted = [...points].sort((a, b) => a.value - b.value || a.label.localeCompare(b.label));
  return (
    <figure>
      <figcaption className="sr-only">{caption}</figcaption>
      <div className="relative mx-2 h-[18px]" aria-hidden="true">
        <span className="absolute left-0 right-0 top-1/2 h-px bg-[#98A2B3]" />
        {sorted.map((p) => (
          <span
            key={p.key}
            className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
            style={{ left: `${x(p.value)}%`, background: p.kind === "own" ? "#006B60" : p.kind === "proposal" ? "#B7862B" : "#98A2B3", boxShadow: "0 0 0 1px #98A2B3" }}
          />
        ))}
      </div>
      {hideList && (
        <div className="relative mx-2 mt-1 h-9" aria-hidden="true">
          {sorted.map((p, i) => (
            <span key={p.key} className={`absolute -translate-x-1/2 whitespace-nowrap text-center text-[11px] leading-4 ${p.kind === "own" ? "font-bold text-[#004D45]" : "text-[#5B6676]"}`} style={{ left: `${x(p.value)}%`, top: i % 2 ? 16 : 0 }}>
              {p.label.split(" · ")[0].replace("Example Dealer ", "Dealer ")} {formatMoney(p.value)}
            </span>
          ))}
        </div>
      )}
      <ol className={hideList ? "sr-only" : "mt-3 grid gap-1"}>
        {sorted.map((p) => (
          <li
            key={p.key}
            className={`flex items-center justify-between gap-3 rounded-md px-3 py-1.5 text-[14px] ${p.kind === "own" ? "bg-[#E6F4F2] font-semibold text-[#004D45]" : p.kind === "proposal" ? "bg-[#F7EDD8] font-semibold text-[#5C4210]" : "text-[#263746]"}`}
          >
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: p.kind === "own" ? "#006B60" : p.kind === "proposal" ? "#B7862B" : "#98A2B3" }} />
              {p.label}
            </span>
            <span className="tabular-nums">{formatMoney(p.value)}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function DiscountBars({ rows, caption }: { rows: { key: string; label: string; value: Cents | null; own?: boolean; sub?: string }[]; caption: string }) {
  const max = Math.max(...rows.map((r) => r.value ?? 0), 1);
  return (
    <figure>
      <figcaption className="sr-only">{caption}</figcaption>
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(120px,190px)_1fr_80px] items-center gap-3">
            <span className="min-w-0">
              <span className={`block truncate text-[14px] ${r.own ? "font-bold text-[#112535]" : "font-medium text-[#263746]"}`}>{r.label}</span>
              {r.sub && <span className="block text-[12px] text-[#5B6676]">{r.sub}</span>}
            </span>
            <span className="relative h-5 rounded-sm bg-[#F4F6F7]" aria-hidden="true">
              <span className="absolute inset-y-0 left-0 w-px bg-[#263746]" />
              {r.value !== null && <span className="absolute inset-y-0 left-0 rounded-r-sm" style={{ width: `${(Math.max(r.value, 0) / max) * 100}%`, background: r.own ? "#112535" : "#98A2B3" }} />}
            </span>
            <span className="text-right text-[14px] font-semibold tabular-nums text-[#112535]">{formatMoney(r.value)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12px] text-[#5B6676]">Bars start at $0. Discount = verified MSRP minus advertised price.</p>
    </figure>
  );
}

export function Gauge({ n, d, label, tone = "#006B60", size = 72 }: { n: number | null; d: number | null; label: string; tone?: string; size?: number }) {
  const known = n !== null && d !== null && d > 0;
  const r = size / 2 - 6;
  const circ = 2 * Math.PI * r;
  const frac = known ? (n as number) / (d as number) : 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={known ? `${label}: ${n} of ${d}` : `${label}: no data`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E4E7EC" strokeWidth="8" />
      {known && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="8"
          strokeDasharray={`${circ * frac} ${circ}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          strokeLinecap="round"
        />
      )}
      <text x="50%" y="52%" dominantBaseline="middle" textAnchor="middle" fontSize={size / 5} fontWeight="700" fill="#112535">
        {known ? `${n}/${d}` : "n/a"}
      </text>
    </svg>
  );
}

export function ColumnBars({ data, caption, highlightFrom }: { data: { label: string; value: number }[]; caption: string; highlightFrom?: number }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <figure>
      <figcaption className="sr-only">{caption}</figcaption>
      <div className="flex h-[180px] items-end gap-3 border-b border-[#263746] px-2" aria-hidden="true">
        {data.map((d, i) => (
          <div key={d.label} className="flex flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[14px] font-bold tabular-nums text-[#112535]">{d.value}</span>
            <span className="w-full max-w-[64px] rounded-t" style={{ height: `${(d.value / max) * 140}px`, minHeight: d.value ? 4 : 0, background: highlightFrom !== undefined && i >= highlightFrom ? "#B7862B" : "#112535" }} />
          </div>
        ))}
      </div>
      <div className="flex gap-3 px-2 pt-1" aria-hidden="true">
        {data.map((d) => (
          <span key={d.label} className="flex-1 text-center text-[12px] text-[#5B6676]">
            {d.label}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th>{d.label}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export function StepLine({ points, caption }: { points: { at: string; label: string; value: Cents | null }[]; caption: string }) {
  const known = points.filter((p) => p.value !== null) as { at: string; label: string; value: Cents }[];
  const lo = Math.min(...known.map((p) => p.value));
  const hi = Math.max(...known.map((p) => p.value));
  const span = Math.max(hi - lo, 50000);
  const W = 600;
  const H = 160;
  const xs = (i: number) => 30 + (i / Math.max(points.length - 1, 1)) * (W - 60);
  const ys = (v: Cents) => 20 + (1 - (v - lo + span * 0.1) / (span * 1.2)) * (H - 40);
  const segs: string[] = [];
  let cur = "";
  points.forEach((p, i) => {
    if (p.value === null) {
      if (cur) segs.push(cur);
      cur = "";
      return;
    }
    cur += `${cur ? " L" : "M"} ${xs(i)} ${ys(p.value)}`;
  });
  if (cur) segs.push(cur);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={caption}>
        <line x1="30" x2={W - 30} y1={H - 20} y2={H - 20} stroke="#D0D5DD" />
        {segs.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#112535" strokeWidth="2.5" />
        ))}
        {points.map((p, i) =>
          p.value === null ? (
            <text key={p.at} x={xs(i)} y={H - 28} textAnchor="middle" fontSize="11" fill="#2C5A88">
              no obs.
            </text>
          ) : (
            <circle key={p.at} cx={xs(i)} cy={ys(p.value)} r="4.5" fill="#006B60" />
          ),
        )}
        {points.map((p, i) => (
          <text key={`l${p.at}`} x={xs(i)} y={H - 4} textAnchor="middle" fontSize="11" fill="#5B6676">
            {p.label}
          </text>
        ))}
      </svg>
    </figure>
  );
}
