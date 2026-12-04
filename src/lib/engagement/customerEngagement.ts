import { getActivePassportExperiment } from "@/lib/experiments/passportExperiment";
import { isGlobalPrivacyControlOn } from "@/lib/privacy/privacySignals";
import {
  redactPrivatePathsInText,
  redactPrivateUrl,
  redactReferrer,
} from "../../../supabase/functions/record-engagement/privateUrlRedaction";

export type CustomerEngagementSource = "passport" | "window_sticker_qr" | "website" | "email" | "sms" | "direct" | "unknown";
export type CustomerEngagementSurface = "vehicle_passport" | "window_sticker" | "public_listing" | "document_packet" | "document_viewer" | "lead_form" | "unknown";
export type CustomerEngagementEventType =
  | "passport_opened"
  | "window_sticker_scanned"
  | "public_listing_opened"
  | "packet_opened"
  | "document_opened"
  | "document_downloaded"
  | "document_printed"
  | "photo_viewed"
  | "video_played"
  | "cta_clicked"
  | "lead_form_opened"
  | "lead_submitted"
  | "customer_passport_opened"
  | "customer_passport_closed"
  | "customer_passport_reserve_clicked"
  | "customer_passport_trade_clicked"
  | "customer_passport_call_clicked"
  | "customer_passport_contact_clicked"
  | "share_clicked"
  | "call_clicked"
  | "text_clicked"
  | "directions_clicked"
  | "finance_clicked"
  | "trade_clicked"
  | "scroll_depth"
  | "time_on_page"
  | "engagement_ping"
  // Data-Verified Report surface. Payload detail (checkId / status / sourceId /
  // action / passportVersion / reportId / viewport) rides in metadata.
  | "verification_report_viewed"
  | "verification_exception_viewed"
  | "verification_evidence_opened"
  | "verification_source_viewed"
  | "verification_contact_clicked"
  | "verification_pdf_downloaded"
  | "verification_report_shared"
  | "verification_report_printed"
  | "verification_methodology_opened"
  | "verification_traceability_opened"
  | "verification_report_verified"
  | "verification_official_source_opened"
  | "verification_bubble_opened"
  | "verification_bubble_action_clicked";

export type CustomerEngagementPayload = {
  tenantId?: string | null;
  storeId?: string | null;
  vehicleId?: string | null;
  vin?: string | null;
  stock?: string | null;
  sessionId?: string | null;
  visitorId?: string | null;
  source?: CustomerEngagementSource;
  surface?: CustomerEngagementSurface;
  eventType: CustomerEngagementEventType;
  documentType?: string | null;
  documentId?: string | null;
  documentTitle?: string | null;
  packetId?: string | null;
  qrToken?: string | null;
  metadata?: Record<string, unknown>;
};

// Share ONE session id per visit with usePassportEngagement (al_passport_sid)
// so per-section dwell and the clickstream merge into a single session in the
// Shopper Activity timeline instead of appearing as two separate visits.
const SESSION_KEY = "al_passport_sid";
const VISITOR_KEY = "autolabels_engagement_visitor_id";

const randomId = (prefix: string) => {
  const raw = crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${raw}`;
};

export const getEngagementSessionId = () => {
  if (typeof window === "undefined") return randomId("session");
  const existing = sessionStorage.getItem(SESSION_KEY);
  if (existing) return existing;
  const id = randomId("session");
  sessionStorage.setItem(SESSION_KEY, id);
  return id;
};

export const getEngagementVisitorId = () => {
  if (typeof window === "undefined" || isGlobalPrivacyControlOn()) return randomId("visitor");
  const existing = localStorage.getItem(VISITOR_KEY);
  if (existing) return existing;
  const id = randomId("visitor");
  localStorage.setItem(VISITOR_KEY, id);
  return id;
};

const detectDeviceType = () => {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent.toLowerCase();
  if (/ipad|tablet/.test(ua)) return "tablet";
  if (/mobi|android|iphone/.test(ua)) return "mobile";
  return "desktop";
};

// Public write path. Anon has no RLS INSERT grant on
// customer_engagement_events, so the old direct .insert() silently
// dropped every event. record-engagement inserts via the service role
// and re-derives ip/device/geo authoritatively; the device hint below
// is advisory only. sendBeacon is preferred because it survives page
// unload (exit/last events), and neither transport is ever awaited in
// the UI path.
const ENGAGEMENT_ENDPOINT = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/record-engagement`;

const cleanMetadata = (meta: Record<string, unknown> | undefined) => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta || {})) out[k] = typeof v === "string" ? redactPrivatePathsInText(v) : v;
  return out;
};

// A Global Privacy Control signal turns the tracker off entirely: none of these
// events is needed to deliver a page, a form or a signing request, which each
// persist through their own write path.
export const trackCustomerEngagement = async (payload: CustomerEngagementPayload) => {
  if (isGlobalPrivacyControlOn()) return;
  try {
    // Ambient experiment tag — if this visitor is enrolled in the passport A/B,
    // stamp the variant on EVERY event (exposures and conversions alike) so the
    // funnel readout can attribute outcomes to the experience they saw. Explicit
    // metadata always wins over the ambient tag.
    const enrollment = getActivePassportExperiment();
    const ambient = enrollment
      ? { experiment_id: enrollment.experimentId, experiment_variant: enrollment.variant }
      : null;
    const event = {
      tenant_id: payload.tenantId || null,
      store_id: payload.storeId || null,
      vehicle_id: payload.vehicleId || null,
      vin: payload.vin || null,
      stock: payload.stock || null,
      session_id: payload.sessionId || getEngagementSessionId(),
      visitor_id: payload.visitorId || getEngagementVisitorId(),
      source: payload.source || "unknown",
      surface: payload.surface || "unknown",
      event_type: payload.eventType,
      document_type: payload.documentType || null,
      document_id: payload.documentId || null,
      document_title: payload.documentTitle || null,
      packet_id: payload.packetId || null,
      qr_token: payload.qrToken || null,
      referrer: typeof document !== "undefined"
        ? redactReferrer(document.referrer, typeof window !== "undefined" ? window.location.host : null)
        : null,
      landing_url: typeof window !== "undefined" ? redactPrivateUrl(window.location.href) : null,
      device_type: detectDeviceType(),
      metadata: { ...(ambient || {}), ...cleanMetadata(payload.metadata) },
    };
    const bodyText = JSON.stringify({ event });

    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      try {
        // CRITICAL: the Blob type MUST be a CORS-safelisted content type
        // ("text/plain"). An "application/json" beacon is a non-simple
        // cross-origin request that requires a preflight, which sendBeacon
        // cannot perform — the browser silently drops it while sendBeacon still
        // returns true, so the fallback never fires and the event is lost.
        // record-engagement parses the body with req.json() regardless of the
        // Content-Type, so a text/plain JSON string is read correctly.
        // (This was the cause of clickstream events not reaching the DB while
        // per-module dwell — sent via the Supabase client — flowed normally.)
        const ok = navigator.sendBeacon(ENGAGEMENT_ENDPOINT, new Blob([bodyText], { type: "text/plain" }));
        if (ok) return;
      } catch { /* fall through to fetch */ }
    }
    // sendBeacon unavailable or queue full — fall back to keepalive fetch. Use a
    // safelisted content type here too so the request stays simple (no preflight
    // needed during page unload); record-engagement reads the body as JSON.
    void fetch(ENGAGEMENT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: bodyText,
      keepalive: true,
    }).catch(() => {});
  } catch (err) {
    console.warn("Customer engagement event was not recorded", err);
  }
};

export const trackPassportOpened = (payload: Omit<CustomerEngagementPayload, "eventType" | "surface" | "source">) =>
  trackCustomerEngagement({ ...payload, eventType: "passport_opened", surface: "vehicle_passport", source: "passport" });

export const trackWindowStickerScanned = (payload: Omit<CustomerEngagementPayload, "eventType" | "surface" | "source">) =>
  trackCustomerEngagement({ ...payload, eventType: "window_sticker_scanned", surface: "window_sticker", source: "window_sticker_qr" });

export const trackPacketOpened = (payload: Omit<CustomerEngagementPayload, "eventType" | "surface">) =>
  trackCustomerEngagement({ ...payload, eventType: "packet_opened", surface: "document_packet" });

export const trackDocumentOpened = (payload: Omit<CustomerEngagementPayload, "eventType" | "surface">) =>
  trackCustomerEngagement({ ...payload, eventType: "document_opened", surface: "document_viewer" });

export const trackDocumentDownloaded = (payload: Omit<CustomerEngagementPayload, "eventType" | "surface">) =>
  trackCustomerEngagement({ ...payload, eventType: "document_downloaded", surface: "document_viewer" });

export const trackCustomerCtaClicked = (payload: Omit<CustomerEngagementPayload, "eventType">) =>
  trackCustomerEngagement({ ...payload, eventType: "cta_clicked" });

export const trackLeadSubmitted = (payload: Omit<CustomerEngagementPayload, "eventType" | "surface">) =>
  trackCustomerEngagement({ ...payload, eventType: "lead_submitted", surface: "lead_form" });
