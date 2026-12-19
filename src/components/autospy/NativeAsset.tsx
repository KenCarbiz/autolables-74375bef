import { cn } from "@/lib/utils";

// Supplied AutoSpy art, drawn 1:1 at its exported size. Nothing here scales,
// crops or recolours an asset: a narrower slot switches to the smaller variant.
const FILES = import.meta.glob("/src/assets/autospy/**/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const url = (path: string) => FILES[`/src/assets/autospy/${path}.svg`];

export type IconSize = 16 | 20 | 24 | 32 | 48;
export type AutospyIconName =
  | "alert" | "assign" | "bell" | "calendar" | "car" | "check" | "chevron-left" | "chevron-right" | "clock" | "close"
  | "compare" | "dealership" | "down" | "equal" | "export" | "external" | "eye" | "filter" | "group" | "info"
  | "layers" | "lock" | "mail" | "map" | "pause" | "pin" | "play" | "plus" | "radar" | "radius" | "refresh"
  | "report" | "search" | "settings" | "shield" | "sunrise" | "up" | "user";
export type ArtworkName = "baseline" | "coverage-incomplete" | "no-changes" | "no-matches" | "territory";

export function SpyIcon({ name, size = 20, label, className }: { name: AutospyIconName; size?: IconSize; label?: string; className?: string }) {
  const src = url(`icons/${size}/${name}`);
  if (!src) return null;
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={label ?? ""}
      aria-hidden={label ? undefined : true}
      className={cn("shrink-0", className)}
      style={{ width: size, height: size, flexShrink: 0 }}
      draggable={false}
    />
  );
}

/** 320x180 on wide slots, 240x136 below the sm breakpoint. */
export function SpyArtwork({ name, className }: { name: ArtworkName; className?: string }) {
  const wide = url(`artwork/320x180/${name}`);
  const narrow = url(`artwork/240x136/${name}`);
  return (
    <span className={cn("inline-flex shrink-0", className)} aria-hidden="true">
      <img src={narrow} width={240} height={136} alt="" className="block sm:hidden" style={{ width: 240, height: 136 }} draggable={false} />
      <img src={wide} width={320} height={180} alt="" className="hidden sm:block" style={{ width: 320, height: 180 }} draggable={false} />
    </span>
  );
}

export function SpyWordmark({ size = "160x36", className }: { size?: "128x28" | "160x36"; className?: string }) {
  const [w, h] = size.split("x").map(Number);
  return <img src={url(`wordmarks/${size}/autospy-autolabels`)} width={w} height={h} alt="auto(SPY)" className={cn("shrink-0", className)} style={{ width: w, height: h }} draggable={false} />;
}
