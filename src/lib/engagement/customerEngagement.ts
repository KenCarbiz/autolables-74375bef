import { staffBearer } from "./staffView";
import { createEngagementSender, type EngagementOutcome } from "./engagementSender";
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

// Public write path. Anon has no RLS INSERT grant on customer_engagement_events, so a direct insert
// is silently dropped. record-engagement inserts via the service role and re-derives ip/device/geo
// authoritatively; the device hint below is advisory only.
//
// While the page is on screen each send is a keepalive fetch whose reply is read, so a write the
// server did not keep is seen and resent (same event_id, so the server keeps it once). sendBeacon is
// used only when the page is going away; it cannot read a reply, so it is reported as
// "queued_unconfirmed", never as stored. Customer-facing work never waits on or depends on this.
const ENGAGEMENT_ENDPOINT = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/record-engagement`;

const sender = createEngagementSender({
  fetch: (url, init) => fetch(url, init),
  beacon: (url, body) => typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url, body),
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  later: (fn, ms) => setTimeout(fn, ms),
});

export const getEngagementSendStats = () => ({ ...sender.stats, waiting: sender.waiting() });

/** A preview or showcase view is the dealer's own look at the page, never a shopper. */
export const isPreviewContext = () => {
  if (typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search);
  return q.get("preview") === "1" || q.has("showcase");
};

// The first path segment names the page family (v, v3, vehicle, scan, sign, deal, ...) and carries no token.
const routeFamily = () => {
  if (typeof window === "undefined") return null;
  const seg = window.location.pathname.split("/").filter(Boolean)[0];
  return seg ? seg.slice(0, 24) : null;
};

const newEventId = () =>
  (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);

const cleanMetadata = (meta: Record<string, unknown> | undefined) => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta || {})) out[k] = typeof v === "string" ? redactPrivatePathsInText(v) : v;
  return out;
};

// A Global Privacy Control signal turns the tracker off entirely: none of these
// events is needed to deliver a page, a form or a signing request, which each
// persist through their own write path.
export const trackCustomerEngagement = async (
  payload: CustomerEngagementPayload,
  opts: { leaving?: boolean } = {},
): Promise<EngagementOutcome | "skipped_privacy"> => {
  if (isGlobalPrivacyControlOn()) return "skipped_privacy";
  if (isPreviewContext()) return "suppressed_by_policy";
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
      event_id: newEventId(),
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
      metadata: { route_family: routeFamily(), ...(ambient || {}), ...cleanMetadata(payload.metadata) },
    };
    const bodyText = JSON.stringify({ event });

    const bearer = await staffBearer();
    return await sender.send(ENGAGEMENT_ENDPOINT, bodyText, opts.leaving === true, bearer ? { Authorization: `Bearer ${bearer}` } : undefined);
  } catch (err) {
    console.warn("Customer engagement event was not recorded", err);
    return "unknown";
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
