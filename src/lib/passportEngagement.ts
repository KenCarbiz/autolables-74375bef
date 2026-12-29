import { useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isGlobalPrivacyControlOn } from "@/lib/privacy/privacySignals";

// ──────────────────────────────────────────────────────────────────────
// usePassportEngagement — measures how long a shopper spends on each passport
// module (the iPacket "Shopper Focus Breakdown"). Credits one second per tick
// to whichever module is most on-screen (or to the open slide-out panel), and
// flushes accumulated per-module seconds to record_passport_engagement.
//
// Tag the on-page sections with data-module="<name>" and pass the open panel
// key. No-ops when disabled (preview/mock) or with no slug.
// ──────────────────────────────────────────────────────────────────────

// Shared per-visit shopper session id (sessionStorage). Reused by the passport
// data loader so a "your packet was viewed" notification can be deduped to one
// per shopper session, and by engagement tracking so dwell rolls up per visit.
export function passportSessionId(): string {
  try {
    const k = "al_passport_sid";
    let s = sessionStorage.getItem(k);
    if (!s) { s = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; sessionStorage.setItem(k, s); }
    return s;
  } catch { return `anon-${Math.random().toString(36).slice(2, 10)}`; }
}

export function usePassportEngagement(slug: string | undefined, activePanel: string | null, enabled = true) {
  const sid = useMemo(() => passportSessionId(), []);
  const acc = useRef<Record<string, number>>({});
  const panelRef = useRef<string | null>(activePanel);
  useEffect(() => { panelRef.current = activePanel; }, [activePanel]);

  useEffect(() => {
    if (!enabled || !slug || typeof window === "undefined" || isGlobalPrivacyControlOn()) return;

    const ratios = new Map<Element, { module: string; ratio: number }>();
    let mostVisible: string | null = null;
    const recompute = () => {
      let best: { module: string; ratio: number } | null = null;
      for (const v of ratios.values()) { if (!best || v.ratio > best.ratio) best = v; }
      mostVisible = best && best.ratio > 0.15 ? best.module : null;
    };
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        const m = (e.target as HTMLElement).dataset.module;
        if (m) ratios.set(e.target, { module: m, ratio: e.intersectionRatio });
      });
      recompute();
    }, { threshold: [0, 0.15, 0.5, 1] });
    document.querySelectorAll<HTMLElement>("[data-module]").forEach((el) => io.observe(el));

    const tick = window.setInterval(() => {
      if (document.hidden) return;
      const m = panelRef.current || mostVisible;
      if (m) acc.current[m] = (acc.current[m] || 0) + 1;
    }, 1000);

    const flush = () => {
      const payload = acc.current;
      const keys = Object.keys(payload);
      if (!keys.length) return;
      acc.current = {};
      const restore = () => {
        Object.entries(payload).forEach(([k, v]) => { acc.current[k] = (acc.current[k] || 0) + (v as number); });
      };
      // supabase-js resolves with { error } rather than rejecting, so both paths must put the seconds
      // back or a refused write is lost without a trace. A lost REPLY after a kept write would count
      // the seconds twice on resend; the RPC has no request key yet (see the analytics notes).
      // deno-lint-ignore no-explicit-any
      (supabase as any).rpc("record_passport_engagement", { _slug: slug, _session: sid, _modules: payload }).then(
        (res: { error?: unknown } | undefined) => { if (res?.error) restore(); },
        restore,
      );
    };
    const flushTimer = window.setInterval(flush, 15000);
    const onVis = () => { if (document.hidden) flush(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);

    return () => {
      window.clearInterval(tick); window.clearInterval(flushTimer); io.disconnect();
      document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [slug, sid, enabled]);
}
