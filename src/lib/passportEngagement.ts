import { useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { staffBearer } from "@/lib/engagement/staffView";
import { isGlobalPrivacyControlOn } from "@/lib/privacy/privacySignals";
import { createDwellSender, type DwellReply } from "@/lib/engagement/dwellSender";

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

const RPC_URL = `${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/record_passport_engagement`;
const RPC_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// A request begun as the page goes away is cancelled with the page unless it is marked keepalive, and
// the client library cannot mark one. So the leaving send makes the same call directly. A staff
// browser never gets here (the sender asks first), so the public key is the right caller.
const sendDwell = async (args: Record<string, unknown>, leaving: boolean): Promise<DwellReply> => {
  if (!leaving || typeof fetch !== "function" || !RPC_KEY) {
    const client = supabase as unknown as { rpc: (fn: string, a: Record<string, unknown>) => PromiseLike<DwellReply> };
    return await client.rpc("record_passport_engagement", args);
  }
  const r = await fetch(RPC_URL, {
    method: "POST", keepalive: true,
    headers: { "Content-Type": "application/json", apikey: RPC_KEY, Authorization: `Bearer ${RPC_KEY}` },
    body: JSON.stringify(args),
  });
  let body: unknown = null;
  try { body = await r.json(); } catch { body = null; }
  if (r.ok) return { data: body };
  const code = body && typeof body === "object" ? String((body as { code?: unknown }).code ?? r.status) : String(r.status);
  return { error: { code } };
};

export function usePassportEngagement(slug: string | undefined, activePanel: string | null, enabled = true) {
  const sid = useMemo(() => passportSessionId(), []);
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

    // Batching, request keys and what counts as a confirmation live in dwellSender.ts.
    const sender = createDwellSender(slug, sid, {
      staff: async () => !!(await staffBearer()),
      stamp: () => Date.now().toString(36),
      send: sendDwell,
    });
    const tick = window.setInterval(() => {
      if (document.hidden) return;
      const m = panelRef.current || mostVisible;
      if (m) sender.add(m);
    }, 1000);
    const flush = () => sender.flush(false);
    const leave = () => sender.flush(true);
    const flushTimer = window.setInterval(flush, 15000);
    const onVis = () => { if (document.hidden) leave(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", leave);

    return () => {
      window.clearInterval(tick); window.clearInterval(flushTimer); io.disconnect();
      document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [slug, sid, enabled]);
}
