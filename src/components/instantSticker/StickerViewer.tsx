import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Expand, Maximize, Minimize, Minus, Plus, Scan } from "lucide-react";
import { AdminButton, ICON, SkeletonBlock } from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";
import { DEFAULT_DOCUMENT_LABEL } from "@/lib/instantSticker/output";
import { svgPageSize } from "./stickerFiles";
import { TOUCH_TARGET } from "./touch";

// The server's own drawing (preview_svg), shown as an image so nothing inside
// it can run on the page. Zoom by the buttons, by pinching, by ctrl-scroll or
// trackpad pinch, and by the keyboard (+, -, 0 fit, 1 actual size, F full
// screen); the point under the fingers or the pointer stays put. The
// reproduction line above the drawing stays on screen in full screen and at
// any zoom, and a zoomed view carries its own reproduction mark.
//
// Before the drawing arrives (svg null) the same viewer is its own skeleton:
// the same toolbar, reproduction line, viewport and hint, with the page box
// at the page size it was given, so nothing moves when the drawing lands.
// The drawing is shown the moment it has decoded, with no fade (PERF-6). A
// new drawing on the same viewer (enrichment) is laid under the one on
// screen, which stays until the new one has decoded.

const PT_TO_PX = 96 / 72;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const STEP = 1.25;
const PAD = 16;
// A phone-width viewer keeps only a hairline of mat, so the drawing fits wider.
const NARROW_PAD = 4;
const NARROW_BELOW = 480;

export const zoomPercent = (scale: number): number => Math.round((scale / PT_TO_PX) * 100);
export const clampScale = (scale: number, fit: number): number =>
  Math.min(MAX_ZOOM * PT_TO_PX, Math.max(Math.min(fit, MIN_ZOOM * PT_TO_PX), scale));

export interface StickerViewerProps {
  /** The server's drawing; null while it is on its way. */
  svg: string | null;
  /** Page size in points until the drawing states its own (the VIN's maker's page). */
  page?: { width: number; height: number };
  /** Read out for the page box while the drawing is on its way. */
  pendingLabel?: string;
  title: string;
  vin: string;
  /** Fires once the drawing has decoded and is on screen. */
  onShown?: () => void;
  /** Download, print and share, shown in the toolbar. */
  actions?: ReactNode;
  /** The answer's document_label. */
  documentLabel?: string | null;
  className?: string;
}

const imageUrl = (svg: string): string =>
  typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof Blob !== "undefined"
    ? URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }))
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const DEFAULT_PAGE = { width: 792, height: 612 };

export default function StickerViewer({ svg, page: givenPage, pendingLabel, title, vin, onShown, actions, documentLabel, className }: StickerViewerProps) {
  const gw = givenPage?.width;
  const gh = givenPage?.height;
  const page = useMemo(
    () => (svg ? svgPageSize(svg) : null) ?? (gw && gh ? { width: gw, height: gh } : DEFAULT_PAGE),
    [svg, gw, gh],
  );
  const waiting = svg === null;
  const src = useMemo(() => (svg ? imageUrl(svg) : null), [svg]);
  // Object URLs live while their drawing is on screen: a drawing being replaced keeps its own until the new one shows.
  const urls = useRef(new Set<string>());
  if (src?.startsWith("blob:")) urls.current.add(src);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const held = urls.current;
    return () => {
      mounted.current = false;
      // Deferred, so an effect re-run (a remount in place) does not revoke a drawing still on screen.
      setTimeout(() => {
        if (mounted.current) return;
        for (const u of held) URL.revokeObjectURL(u);
        held.clear();
      }, 0);
    };
  }, []);
  const [showing, setShowing] = useState<string | null>(null);
  const reported = useRef<string | null>(null);

  const keysId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [full, setFull] = useState<"off" | "native" | "overlay">("off");
  const [mode, setMode] = useState<"fit" | "custom">("fit");
  const [custom, setCustom] = useState(PT_TO_PX);

  const pad = box.w > 0 && box.w < NARROW_BELOW ? NARROW_PAD : PAD;
  const fit = useMemo(() => {
    if (!box.w) return 1;
    const byWidth = Math.max(0.05, (box.w - pad * 2) / page.width);
    if (full === "off") return byWidth;
    return Math.max(0.05, Math.min(byWidth, (box.h - pad * 2) / page.height));
  }, [box, page, full, pad]);
  const scale = mode === "fit" ? fit : custom;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [full]);

  // Keep the point under the fingers, the pointer or the centre where it was.
  const anchor = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null);
  const zoomTo = useCallback((next: number, focal?: { x: number; y: number }) => {
    const el = viewportRef.current;
    const prev = scaleRef.current;
    const target = clampScale(next, fit);
    if (el) {
      const fx = focal?.x ?? el.clientWidth / 2;
      const fy = focal?.y ?? el.clientHeight / 2;
      anchor.current = { x: (el.scrollLeft + fx - pad) / prev, y: (el.scrollTop + fy - pad) / prev, fx, fy };
    }
    setMode("custom");
    setCustom(target);
  }, [fit, pad]);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    const p = anchor.current;
    if (!el || !p) return;
    anchor.current = null;
    el.scrollLeft = p.x * scale + pad - p.fx;
    el.scrollTop = p.y * scale + pad - p.fy;
  }, [scale, pad]);

  const zoomIn = () => zoomTo(scale * STEP);
  const zoomOut = () => zoomTo(scale / STEP);
  const toFit = () => { anchor.current = null; setMode("fit"); };
  const toActual = () => zoomTo(PT_TO_PX);

  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement === rootRef.current) setFull("native");
      else setFull((f) => (f === "native" ? "off" : f));
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const enterFull = async () => {
    setMode("fit");
    const el = rootRef.current;
    if (el && typeof el.requestFullscreen === "function" && document.fullscreenEnabled !== false) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // An iPhone and some embedded browsers refuse element full screen; the overlay stands in.
      }
    }
    setFull("overlay");
  };
  const exitFull = async () => {
    setMode("fit");
    if (full === "native" && document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    setFull("off");
  };
  const toggleFull = () => { void (full === "off" ? enterFull() : exitFull()); };

  useEffect(() => {
    if (full !== "overlay") return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { setMode("fit"); setFull("off"); } };
    window.addEventListener("keydown", onKey);
    viewportRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  // Ctrl-scroll and a trackpad pinch arrive as wheel events with ctrlKey set.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomTo(scaleRef.current * Math.exp(-e.deltaY * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch") return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) pinch.current = { dist: spread().dist || 1, scale: scaleRef.current };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size !== 2 || !pinch.current) return;
    const s = spread();
    const r = e.currentTarget.getBoundingClientRect();
    zoomTo(pinch.current.scale * (s.dist / pinch.current.dist), { x: s.cx - r.left, y: s.cy - r.top });
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (waiting || e.ctrlKey || e.metaKey || e.altKey) return;
    const act: Record<string, () => void> = { "+": zoomIn, "=": zoomIn, "-": zoomOut, _: zoomOut, "0": toFit, "1": toActual, f: toggleFull, F: toggleFull };
    const run = act[e.key];
    if (run) { e.preventDefault(); run(); }
  };

  const shown = (loadedSrc: string) => {
    setShowing(loadedSrc);
    for (const u of urls.current) {
      if (u !== loadedSrc) { URL.revokeObjectURL(u); urls.current.delete(u); }
    }
    if (reported.current !== loadedSrc) { reported.current = loadedSrc; onShown?.(); }
  };

  const pct = zoomPercent(scale);
  const isFull = full !== "off";
  const w = page.width * scale;
  const h = page.height * scale;
  const label = documentLabel?.trim() || DEFAULT_DOCUMENT_LABEL;
  const alt = `${label} for ${title}, VIN ${vin}`;
  const zoomed = mode === "custom" && scale > fit + 1e-3;
  const previous = showing && showing !== src ? showing : null;

  return (
    <section
      ref={rootRef}
      aria-label="Sticker viewer"
      aria-busy={waiting || undefined}
      data-sticker-frame={waiting ? "stand-in" : "drawing"}
      data-fullscreen={isFull ? full : undefined}
      className={cn(
        "flex min-w-0 flex-col gap-2",
        isFull && "bg-[#1b2027] p-3 text-white",
        full === "overlay" && "fixed inset-0 z-[60]",
        full === "native" && "h-full w-full",
        className,
      )}
    >
      <div role="toolbar" aria-label="Sticker view controls" className="flex flex-wrap items-center gap-2">
        <div className={cn("flex items-center rounded-md border", isFull ? "border-white/25" : "border-adm-border bg-adm-surface")}>
          <ToolButton label="Zoom out" onClick={zoomOut} dark={isFull} disabled={waiting || scale <= clampScale(0, fit) + 1e-6}><Minus className={ICON.button} aria-hidden="true" /></ToolButton>
          <output aria-live="polite" aria-label={`Zoom ${pct} percent`} className={cn("min-w-[56px] px-1 text-center text-[13px] font-semibold tabular-nums", isFull ? "text-white" : "text-adm-ink")}>
            {pct}%
          </output>
          <ToolButton label="Zoom in" onClick={zoomIn} dark={isFull} disabled={waiting || scale >= MAX_ZOOM * PT_TO_PX - 1e-6}><Plus className={ICON.button} aria-hidden="true" /></ToolButton>
        </div>
        <ToolButton label={isFull ? "Fit to screen" : "Fit to width"} onClick={toFit} dark={isFull} pressed={mode === "fit"} bordered disabled={waiting}><Scan className={ICON.button} aria-hidden="true" /></ToolButton>
        <ToolButton label="Actual size" onClick={toActual} dark={isFull} pressed={mode === "custom" && Math.abs(scale - PT_TO_PX) < 1e-3} bordered disabled={waiting}><Expand className={ICON.button} aria-hidden="true" /></ToolButton>
        <ToolButton label={isFull ? "Exit full screen" : "Full screen"} onClick={toggleFull} dark={isFull} bordered disabled={waiting}>
          {isFull ? <Minimize className={ICON.button} aria-hidden="true" /> : <Maximize className={ICON.button} aria-hidden="true" />}
        </ToolButton>
        {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">{actions}</div>}
      </div>

      <p data-viewer-disclosure="" className={cn("text-[12px] font-semibold leading-[18px]", isFull ? "text-white/85" : "text-adm-ink")}>
        {label}: a reproduction, not the original manufacturer-issued window sticker.
      </p>

      <div className={cn("relative min-w-0", isFull && "flex min-h-0 flex-1 flex-col")}>
      <div
        ref={viewportRef}
        tabIndex={waiting ? -1 : 0}
        role="group"
        aria-roledescription="zoomable sticker"
        aria-label={waiting ? "Zoomable sticker, waiting for the drawing" : `${alt}. Zoom ${pct} percent.`}
        aria-describedby={keysId}
        aria-keyshortcuts="+ - 0 1 F"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={{ touchAction: "pan-x pan-y" }}
        className={cn(
          "relative overflow-auto rounded-[6px] border focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary",
          isFull ? "min-h-0 flex-1 border-white/15 bg-[#2a313b]" : "border-adm-border bg-adm-preview",
        )}
      >
        <div className="flex" style={{ width: Math.max(w + pad * 2, box.w || 0), minHeight: h + pad * 2, padding: pad }}>
          <div
            className="relative m-auto flex-shrink-0 bg-white shadow-sm"
            style={{ width: w, height: h }}
            data-product-surface="document"
            role={waiting ? "img" : undefined}
            aria-label={waiting ? pendingLabel ?? `${label} for VIN ${vin} is on its way` : undefined}
          >
            {/* Positioned layers paint over the image in flow: the skeleton until a first drawing shows, then the previous drawing until its replacement has decoded. */}
            {!showing && <SkeletonBlock className="absolute inset-0 rounded-none" />}
            {previous && <img key={previous} src={previous} alt="" aria-hidden="true" data-viewer-previous="" draggable={false} className="absolute inset-0 block h-full w-full select-none" />}
            {src && (
              <img
                key={src}
                src={src}
                alt={alt}
                width={page.width}
                height={page.height}
                decoding="async"
                draggable={false}
                {...{ elementtiming: "instant-sticker" }}
                onLoad={() => shown(src)}
                className="block h-full w-full select-none"
              />
            )}
          </div>
        </div>
      </div>
      {(zoomed || isFull) && (
        <span
          data-viewer-mark=""
          aria-hidden="true"
          className="pointer-events-none absolute left-2 top-2 rounded-[4px] bg-[#111827]/85 px-2 py-1 text-[12px] font-bold uppercase leading-[16px] tracking-[0.06em] text-white"
        >
          Reproduction
        </span>
      )}
      </div>
      <p id={keysId} className={cn("text-[12px] leading-[18px]", isFull ? "text-white/70" : "text-adm-muted")}>
        <span className="[@media(pointer:coarse)]:hidden">Use plus and minus or ctrl and scroll to zoom, 0 to fit, 1 for actual size, F for full screen{isFull ? ", Escape to leave it" : ""}.</span>
        <span className="hidden [@media(pointer:coarse)]:inline">Pinch to zoom and drag to move around the sticker{isFull ? ". Tap Exit full screen to leave it" : ""}.</span>
      </p>
    </section>
  );
}

/** The viewer before its drawing: the same chrome and page box, so the swap never moves anything. */
export function StickerViewerSkeleton({ page, actions, label, documentLabel, vin = "" }: {
  page: { width: number; height: number }; actions?: ReactNode; label: string; documentLabel?: string | null; vin?: string;
}) {
  return <StickerViewer svg={null} page={page} pendingLabel={label} title="" vin={vin} actions={actions} documentLabel={documentLabel} />;
}

function ToolButton({ label, onClick, children, dark, pressed, bordered, disabled }: {
  label: string; onClick: () => void; children: ReactNode; dark: boolean; pressed?: boolean; bordered?: boolean; disabled?: boolean;
}) {
  return (
    <AdminButton
      variant="ghost"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "min-h-[40px] min-w-[40px] px-2 max-sm:min-w-[44px]",
        TOUCH_TARGET,
        dark ? "text-white hover:bg-white/10" : "text-adm-ink",
        bordered && (dark ? "border border-white/25" : "border border-adm-border bg-adm-surface"),
        pressed && (dark ? "bg-white/15" : "bg-adm-selected text-adm-primary"),
      )}
    >
      {children}
    </AdminButton>
  );
}
