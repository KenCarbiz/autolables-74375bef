import { useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { staffBearer } from "@/lib/engagement/staffView";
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

let keyUnsupported = false;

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

    // One batch in flight, each with its own request key. A batch that was not confirmed is sent again
    // UNCHANGED (same key), so the database applies it once even if the first reply was lost; seconds
    // gathered meanwhile wait for the next batch. A signed-in staff browser sends nothing.
    let inflight: { key: string; modules: Record<string, number>; tries: number } | null = null;
    let seq = 0;
    let busy = false;
    const flush = () => {
      if (busy) return;
      if (!inflight) {
        const payload = acc.current;
        if (!Object.keys(payload).length) return;
        acc.current = {};
        inflight = { key: `${sid}-${Date.now().toString(36)}-${seq++}`, modules: payload, tries: 0 };
      }
      const batch = inflight;
      busy = true;
      void (async () => {
        try {
          if (await staffBearer()) { inflight = null; acc.current = {}; return; }
          const args: Record<string, unknown> = { _slug: slug, _session: sid, _modules: batch.modules };
          if (!keyUnsupported) args._request_key = batch.key;
          // deno-lint-ignore no-explicit-any
          const res = await (supabase as any).rpc("record_passport_engagement", args);
          if (res?.error) {
            // The key parameter does not exist until the migration is applied: send without it once.
            if (!keyUnsupported && res.error.code === "PGRST202") { keyUnsupported = true; return; }
            if (++batch.tries >= 5) inflight = null;
            return;
          }
          const reason = res?.data?.ok === false ? String(res.data.reason ?? "") : "";
          // not_found, bad_input and ambiguous will never succeed: drop them rather than retry forever.
          inflight = null;
          if (reason && !["not_found", "bad_input", "ambiguous"].includes(reason)) acc.current = { ...batch.modules };
        } catch {
          if (++batch.tries >= 5) inflight = null;
        } finally {
          busy = false;
        }
      })();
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
