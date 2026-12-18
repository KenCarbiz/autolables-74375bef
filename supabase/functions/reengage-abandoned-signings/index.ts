import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { prepareCommercialEmail } from "../_shared/commercialEmail.ts";
import { checkSuppression } from "../_shared/messaging_gate.ts";

// ──────────────────────────────────────────────────────────────
// reengage-abandoned-signings
//
// Scheduled edge function (deploy with a Supabase cron trigger, or
// hit it hourly from any external scheduler). Finds every addendum
// where the shopper opened the link >24h ago, never signed, and
// was never re-engaged, then emails the signer on the addendum one
// reminder with their link.
//
// Every send is dedup'd by writing a signing_link_reengaged audit
// event; find_abandoned_signings never returns an addendum that has one,
// so each signer receives at most one reminder. Recipients are checked
// against the suppression ledger, and the message carries the dealer's
// postal address and a signed unsubscribe link. A send that cannot carry
// both is held, not sent.
//
// Contract:
//   POST /functions/v1/reengage-abandoned-signings
//   Headers: Authorization: Bearer <SERVICE_ROLE_KEY>  (from cron config)
//   Body: { min_hours_since_open?, min_hours_since_retry?, limit? }
//   Returns: { ok: true, picked: N, sent: N, failed: N }
//
// Auth: service-role only. This is not a shopper-facing endpoint;
// anyone triggering it should already have the service key.
// ──────────────────────────────────────────────────────────────

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

interface Candidate {
  addendum_id: string;
  signing_token: string;
  tenant_id: string | null;
  store_id: string | null;
  vehicle_ymm: string | null;
  vehicle_vin: string | null;
  dealer_name: string | null;
  customer_email: string | null;
  opened_at: string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "POST required" });

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) return json(500, { error: "supabase not configured" });

  // Service-role gate. The Authorization header must match SERVICE_KEY.
  const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (auth !== SERVICE_KEY) return json(401, { error: "not authorized" });

  let minOpen = 24;
  let minRetry = 72;
  let limit = 100;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      min_hours_since_open?: number;
      min_hours_since_retry?: number;
      limit?: number;
    };
    if (typeof body.min_hours_since_open === "number") minOpen = body.min_hours_since_open;
    if (typeof body.min_hours_since_retry === "number") minRetry = body.min_hours_since_retry;
    if (typeof body.limit === "number") limit = body.limit;
  } catch {
    /* defaults are fine */
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  const { data, error } = await admin.rpc("find_abandoned_signings", {
    _min_hours_since_open: minOpen,
    _min_hours_since_retry: minRetry,
    _limit: limit,
  });
  if (error) return json(500, { error: error.message });

  const candidates = (data as Candidate[]) || [];
  const origin = req.headers.get("origin") || "https://autolabels.io";

  const { data: profiles } = await admin.from("dealer_profiles").select("tenant_id, settings");
  const settingsByTenant = new Map<string, Record<string, unknown>>();
  for (const p of (profiles || []) as { tenant_id: string; settings: Record<string, unknown> }[]) {
    settingsByTenant.set(p.tenant_id, p.settings || {});
  }
  const unsubscribeSecret = Deno.env.get("EMAIL_UNSUBSCRIBE_SECRET");

  let sent = 0;
  let failed = 0;
  let held = 0;

  for (const c of candidates) {
    if (!c.customer_email || !c.signing_token) continue;
    const signingUrl = `${origin}/sign/${c.signing_token}`;
    const ymm = c.vehicle_ymm || "your vehicle";
    const dealer = c.dealer_name || "your dealership";

    const html = `
      <p>Hi,</p>
      <p>Looks like you started signing the addendum for the <strong>${escapeHtml(ymm)}</strong> at ${escapeHtml(dealer)} but didn't finish.</p>
      <p>No rush — your link is still good. Pick up where you left off:</p>
      <p><a href="${signingUrl}" style="display:inline-block;padding:12px 18px;background:#0f172a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Finish signing</a></p>
      <p style="font-size:12px;color:#555">Or paste this URL into your browser: ${signingUrl}</p>
      <p style="font-size:11px;color:#888">This is the only reminder we will send about this addendum. If you have changed your mind, no action is needed.</p>
    `;

    const gate = await checkSuppression(admin, { email: c.customer_email });
    if (!gate.allow) { held += 1; continue; }

    const prepared = await prepareCommercialEmail({
      html,
      recipient: c.customer_email,
      tenantId: c.tenant_id,
      settings: c.tenant_id ? settingsByTenant.get(c.tenant_id) : null,
      functionsBaseUrl: `${SUPABASE_URL}/functions/v1`,
      secret: unsubscribeSecret,
    });
    if (!prepared.ok) { held += 1; continue; }

    // The dedupe row is written before the send: if it cannot be written the
    // addendum is skipped, so a failure can never produce a second reminder.
    // A transient provider failure therefore costs the reminder, by design.
    const { error: claimError } = await admin.rpc("record_signing_reengagement", {
      _addendum_id: c.addendum_id,
      _channel: "email",
      _details: {
        to: c.customer_email,
        opened_at: c.opened_at,
      },
    });
    if (claimError) {
      console.error("reengage-abandoned-signings dedupe write failed", claimError);
      held += 1;
      continue;
    }

    const emailRes = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_KEY}`,
      },
      body: JSON.stringify({
        to: c.customer_email,
        subject: `Still interested in the ${ymm}?`,
        html: prepared.html,
        headers: prepared.headers,
      }),
    }).catch(() => null);

    if (emailRes && emailRes.ok) sent += 1; else failed += 1;
  }

  return json(200, {
    ok: true,
    picked: candidates.length,
    sent,
    failed,
    held,
  });
});

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
