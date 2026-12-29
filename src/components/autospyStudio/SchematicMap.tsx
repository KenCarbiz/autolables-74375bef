import { cn } from "@/lib/utils";

export interface MapPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  selected?: boolean;
  muted?: boolean;
  note?: string;
  number?: number;
}

const MI_PER_DEG_LAT = 69;

/**
 * A schematic map: positions are drawn to scale from the center, with no
 * basemap tiles and no provider call. Used for fixture data, where the
 * positions themselves are samples.
 */
export function SchematicMap({ center, points, radiusMiles, onToggle, variant = "admin", label, className, sample = true }: {
  center: { name: string; lat: number; lng: number };
  points: MapPoint[];
  radiusMiles: number;
  onToggle?: (id: string) => void;
  variant?: "admin" | "editorial";
  label: string;
  className?: string;
  sample?: boolean;
}) {
  const ed = variant === "editorial";
  const size = 560;
  const pad = 36;
  const span = Math.max(1, radiusMiles, ...points.map((p) => dist(center, p))) * 1.08;
  const scale = (size / 2 - pad) / span;
  const xy = (p: { lat: number; lng: number }) => {
    const dx = (p.lng - center.lng) * MI_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);
    const dy = (p.lat - center.lat) * MI_PER_DEG_LAT;
    return { x: size / 2 + dx * scale, y: size / 2 - dy * scale };
  };
  const accent = ed ? "#2F5D46" : "#1253DD";
  return (
    <figure className={cn("flex flex-col gap-2", className)}>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className={cn("h-auto w-full rounded-2xl border", ed ? "border-[#E6E0D6] bg-[#F4EFE6]" : "border-adm-border bg-[#F3F6FA]")}>
        {[0.5, 1].map((f) => (
          <circle key={f} cx={size / 2} cy={size / 2} r={radiusMiles * scale * f} fill={f === 1 ? (ed ? "rgba(47,93,70,0.06)" : "rgba(18,83,221,0.05)") : "none"} stroke={f === 1 ? accent : ed ? "#CFC6B6" : "#C6D2E4"} strokeWidth={f === 1 ? 2 : 1} strokeDasharray={f === 1 ? "8 6" : "4 6"} />
        ))}
        <text x={size / 2} y={size / 2 - radiusMiles * scale - 8} textAnchor="middle" fontSize="13" fill={ed ? "#6B6A66" : "#5B6B80"}>{radiusMiles} mi</text>
        {placeLabels(points.map((p) => ({ p, ...xy(p) })), size).map(({ p, x, y, ly, anchor }) => {
          const body = (
            <g>
              <title>{p.name}</title>
              {p.number != null ? (
                <g transform={`translate(${x} ${y})`}>
                  <path d="M0 0C-3-5-12-12-12-21a12 12 0 1 1 24 0C12-12 3-5 0 0Z" fill={p.selected ? accent : "#fff"} stroke={p.muted ? "#8B94A1" : accent} strokeWidth={2} />
                  <text y={-17} textAnchor="middle" fontSize="12" fontWeight={700} fill={p.selected ? "#fff" : "#14213A"}>{p.number}</text>
                </g>
              ) : (
                <>
                  <circle cx={x} cy={y} r={p.selected ? 9 : 7} fill={p.selected ? accent : "#fff"} stroke={p.muted ? "#A9A49B" : accent} strokeWidth={2} />
                  <text x={anchor === "end" ? x - 13 : x + 13} y={ly + 4} textAnchor={anchor} fontSize="13" fill={p.muted ? "#8A867E" : ed ? "#23262B" : "#14213A"} fontWeight={p.selected ? 600 : 400}>{p.name}</text>
                </>
              )}
            </g>
          );
          return onToggle ? (
            <g key={p.id} role="button" tabIndex={0} aria-pressed={!!p.selected} aria-label={`${p.selected ? "Remove" : "Add"} ${p.name}${p.note ? `, ${p.note}` : ""}`} className="cursor-pointer focus:outline-none [&:focus-visible_circle]:stroke-[3] [&:focus-visible_path]:stroke-[4]" onClick={() => onToggle(p.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(p.id); } }}>
              {body}
            </g>
          ) : <g key={p.id}>{body}</g>;
        })}
        <g>
          <circle cx={size / 2} cy={size / 2} r={10} fill={ed ? "#23262B" : "#0B1F3A"} stroke="white" strokeWidth={2} />
          <circle cx={size / 2} cy={size / 2} r={3} fill="white" />
          <rect x={size / 2 - 86} y={size / 2 - 53} width={172} height={32} rx={6} fill="#fff" stroke={accent} />
          <text x={size / 2} y={size / 2 - 33} textAnchor="middle" fontSize="12" fontWeight={700} fill={ed ? "#23262B" : "#0B1F3A"}>Target rooftop</text>
          <title>{center.name}</title>
        </g>
      </svg>
      <figcaption className={cn("text-[12px]", ed ? "text-[#6B6A66]" : "text-adm-muted")}>Schematic. {sample ? "Positions and distances are sample values, not a basemap." : "Approximate relative positions, not a geographic basemap."} Target: {center.name}.</figcaption>
    </figure>
  );
}

function dist(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dx = (b.lng - a.lng) * MI_PER_DEG_LAT * Math.cos((a.lat * Math.PI) / 180);
  const dy = (b.lat - a.lat) * MI_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Labels sit right of a point, or left near the right edge, and step down when two would overlap. */
function placeLabels<T extends { x: number; y: number }>(items: T[], size: number): (T & { ly: number; anchor: "start" | "end" })[] {
  const placed: (T & { ly: number; anchor: "start" | "end" })[] = [];
  for (const it of [...items].sort((a, b) => a.y - b.y)) {
    const anchor: "start" | "end" = it.x > size * 0.6 ? "end" : "start";
    const span = (a: { x: number; anchor: "start" | "end" }) => (a.anchor === "end" ? [a.x - 190, a.x] : [a.x, a.x + 190]);
    let ly = it.y;
    for (const o of placed) {
      const [a0, a1] = span({ x: it.x, anchor });
      const [b0, b1] = span(o);
      if (a0 < b1 && b0 < a1 && Math.abs(o.ly - ly) < 17) ly = o.ly + 17;
    }
    placed.push({ ...it, ly, anchor });
  }
  return placed;
}
