import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  SignalHouseError,
  sendSignalHouseSms,
  toSignalHouseNumber,
} from "../_shared/signalhouse.ts";
import { isAllowedRedirectUrl } from "../_shared/security.ts";
import { checkSuppression, gateHttpStatus } from "../_shared/messaging_gate.ts";
import { decideGrant, type GrantDecision } from "../_shared/consentGrant.ts";

// ──────────────────────────────────────────────────────────────
// send-sms · forwards a signing-link SMS to Signal House.
//
// Secrets (Supabase → Edge Function secrets):
//   SIGNALHOUSE_API_KEY, SIGNALHOUSE_FROM_NUMBER
//
// Contract:
//   POST /functions/v1/send-sms
//   Authorization: Bearer <user or service jwt>
//   Body (signed-in user): { to, template: "addendum_signing_link", signing_url, vehicle_info, dealer_name }
//   Body (service role):   { to, body }
//   Returns: { success: boolean, sid?: string, error?: string }
// ──────────────────────────────────────────────────────────────

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// "shadow" logs the grant ledger decision and never blocks. No live customer
// has a grant yet; flip to "enforce" only after the ledger backfill is verified.
const CONSENT_GRANT_ENFORCEMENT: "shadow" | "enforce" = "shadow";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ error: "missing bearer token" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "supabase not configured" }, 500);

  const isServiceRole = jwt === serviceKey;
  let callerUserId: string | null = null;
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (!isServiceRole) {
    const { data: userRes, error: userErr } = await admin.auth.getUser(jwt);
    if (userErr || !userRes?.user) return json({ error: "invalid token" }, 401);
    callerUserId = userRes.user.id;
  }

  let payload: { to?: string; body?: string; template?: string; signing_url?: string; vehicle_info?: string; dealer_name?: string } = {};
  try { payload = await req.json(); } catch { /* empty */ }
  const to = toSignalHouseNumber(payload.to || "");
  let body = "";
  let linkKind = "";
  let linkToken = "";
  if (isServiceRole) {
    body = (typeof payload.body === "string" ? payload.body : "").trim();
  } else {
    // A signed-in user never writes the message. The server composes the one
    // signing-link text from a link on this app and a plain vehicle name. The
    // older { body } shape is accepted only when it is exactly that text.
    let signingUrl = typeof payload.signing_url === "string" ? payload.signing_url.trim() : "";
    let vehicleInfo = typeof payload.vehicle_info === "string" ? payload.vehicle_info : "";
    let dealerName = typeof payload.dealer_name === "string" ? payload.dealer_name : "";
    if (!payload.template && typeof payload.body === "string") {
      const m = payload.body.trim().match(/^(.{1,60}): Review & sign your (.{0,80}) addendum: (https:\/\/\S+) Reply STOP to opt out\.$/);
      if (!m) return json({ success: false, error: "template_required" }, 403);
      dealerName = m[1];
      vehicleInfo = m[2];
      signingUrl = m[3];
    } else if (payload.template !== "addendum_signing_link") {
      return json({ success: false, error: "template_required" }, 403);
    }
    let path = "";
    try { path = new URL(signingUrl).pathname; } catch { /* rejected below */ }
    if (!isAllowedRedirectUrl(signingUrl) || !/^\/(sign|deal|review)\/[A-Za-z0-9-]{8,80}$/.test(path) || signingUrl.length > 200) {
      return json({ success: false, error: "invalid_signing_url" }, 400);
    }
    const vehicle = vehicleInfo.replace(/[^A-Za-z0-9 .'&\/-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "vehicle";
    // Every customer text names the sending dealer first and ends with the
    // opt-out line (src/lib/smsTemplates.ts builds the same text).
    const dealer = dealerName.replace(/[^A-Za-z0-9 .'&,\/-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    if (["", "your dealership", "dealership"].includes(dealer.toLowerCase())) {
      return json({ success: false, error: "dealer_name_required" }, 400);
    }
    body = `${dealer}: Review & sign your ${vehicle} addendum: ${new URL(signingUrl).origin}${path} Reply STOP to opt out.`;
    const parts = path.split("/");
    linkKind = parts[1];
    linkToken = parts[2];
  }
  if (!to) return json({ success: false, error: "Invalid phone number" }, 400);
  if (!body) return json({ success: false, error: "Empty message" }, 400);

  // ── Recipient allowlist for user-JWT callers ───────────────
  // Mirrors send-email: user-JWT callers may only text phone numbers
  // already stored against a tenant they are an accepted member of.
  // Service-role callers (cron, internal jobs) bypass this gate.
  let callerTenantIds: string[] = [];
  if (!isServiceRole && callerUserId) {
    const { data: memberships } = await admin
      .from("tenant_members")
      .select("tenant_id")
      .eq("user_id", callerUserId)
      .not("accepted_at", "is", null);
    const tenantIds = (memberships || []).map((m: { tenant_id: string }) => m.tenant_id);
    callerTenantIds = tenantIds;
    if (tenantIds.length === 0) {
      return json({ success: false, error: "caller has no tenant memberships" }, 403);
    }
    // The link in the text must open a signing page this dealership created.
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkToken);
    let linkOwned = false;
    if (linkKind === "deal") {
      const { data: tok } = await admin.from("deal_signing_tokens")
        .select("id").eq("token", linkToken).in("tenant_id", tenantIds).limit(1);
      linkOwned = (tok || []).length > 0;
    } else if (isUuid) {
      const { data: add } = await admin.from("addendums")
        .select("id").eq("signing_token", linkToken).in("tenant_id", tenantIds).limit(1);
      linkOwned = (add || []).length > 0;
    }
    if (!linkOwned) return json({ success: false, error: "signing_link_not_found" }, 403);

    const allow = new Set<string>();
    const collect = (rows: Array<Record<string, unknown>> | null, field: string) => {
      for (const r of rows || []) {
        const v = r[field];
        if (typeof v !== "string") continue;
        const norm = toSignalHouseNumber(v);
        if (norm) allow.add(norm);
      }
    };
    const [leadsRes, signRes] = await Promise.all([
      admin.from("leads").select("phone").in("tenant_id", tenantIds),
      admin.from("addendum_signings").select("signer_phone").in("tenant_id", tenantIds),
    ]);
    collect(leadsRes.data as Array<Record<string, unknown>> | null, "phone");
    collect(signRes.data as Array<Record<string, unknown>> | null, "signer_phone");

    if (!allow.has(to)) {
      return json({
        success: false,
        error: "recipient_not_allowed",
        message: "user-JWT senders may only text contacts within their tenants",
      }, 403);
    }
  }

  // Runs for every caller, service role included, immediately before the
  // provider call. A blocked or unverifiable recipient is never reported sent.
  const gate = await checkSuppression(admin, { phone: to });
  if (!gate.allow) {
    return json({ success: false, error: "suppressed", reason: gate.reason }, gateHttpStatus(gate));
  }

  let grant: GrantDecision = { ok: false, reason: "sender_unmapped" };
  try {
    for (const tenantId of callerTenantIds) {
      grant = await decideGrant(admin, { phone: to, tenantId, channel: "sms", purpose: "inquiry" });
      if (grant.ok) break;
    }
  } catch {
    grant = { ok: false, reason: "lookup_unavailable" };
  }
  console.log(`[send-sms] consent_grant mode=${CONSENT_GRANT_ENFORCEMENT} ok=${grant.ok} reason=${grant.reason}`);
  if (CONSENT_GRANT_ENFORCEMENT === "enforce" && !grant.ok) {
    return json({ success: false, error: "consent_required", reason: grant.reason }, 403);
  }

  try {
    const sent = await sendSignalHouseSms(to, body);
    return json({ success: true, sid: sent.messageId });
  } catch (err) {
    if (err instanceof SignalHouseError) {
      return json({ success: false, error: err.message, code: err.code }, err.status);
    }
    return json({ success: false, error: (err as Error)?.message || "Signal House send failed" }, 502);
  }
});
