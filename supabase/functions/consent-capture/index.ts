import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { toE164 } from "../_shared/smsKeywords.ts";
import {
  CONTRACT_VERSION,
  isConsentSurface,
  lastForwardedHop,
  newNonce,
  PRODUCT,
  planGrant,
  SMS_DISCLOSURE_VERSION,
  STAFF_ATTESTATION_TEXT,
  STAFF_DISCLOSURE_VERSION,
  consentSha256,
} from "../_shared/consentGrant.ts";

// consent-capture: the only writer of customer text-consent grants.
//
//   issue        { slug, surface }                         -> { nonce }  single use, 15 minutes
//   record       { nonce, slug, surface, consent_text, phone, sms_selected, interaction }
//                Tenant and store come from the listing row, never from the body.
//   staff_attest { lead_id, attestation_text }  Authorization: staff JWT
//                Tenant, store and phone come from the lead row; the caller must
//                be an accepted member of that tenant.
//
// Anonymous-callable (verify_jwt=false): shoppers have no auth session.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

const ISSUE_PER_IP_PER_HOUR = 60;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "not_configured" }, 500);
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : null;
    const ip = lastForwardedHop(req.headers) || null;
    const ua = req.headers.get("user-agent")?.slice(0, 400) || null;

    const loadListing = async (slug: string | null) => {
      if (!slug) return null;
      const { data, error } = await admin
        .from("vehicle_listings")
        .select("id, slug, tenant_id, store_id")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw new Error("listing_lookup_failed");
      return data as { id: string; slug: string; tenant_id: string | null; store_id: string | null } | null;
    };

    if (action === "issue") {
      const slug = str(body?.slug, 200);
      if (!slug || !isConsentSurface(body?.surface)) return json({ error: "invalid_input" }, 400);
      const ipHash = ip ? await consentSha256(ip) : null;
      if (ipHash) {
        const since = new Date(Date.now() - 3600_000).toISOString();
        const { count } = await admin
          .from("consent_capture_nonces")
          .select("nonce_hash", { count: "exact", head: true })
          .eq("ip_hash", ipHash)
          .gte("issued_at", since);
        if ((count ?? 0) >= ISSUE_PER_IP_PER_HOUR) return json({ error: "rate_limited" }, 429);
      }
      const listing = await loadListing(slug);
      if (!listing?.tenant_id) return json({ error: "unknown_listing" }, 404);
      const nonce = newNonce();
      const { error } = await admin.from("consent_capture_nonces").insert({
        nonce_hash: await consentSha256(nonce),
        scope_ref: listing.slug,
        surface: body.surface,
        ip_hash: ipHash,
      });
      if (error) return json({ error: "issue_failed" }, 500);
      return json({ nonce });
    }

    if (action === "record") {
      const nonce = str(body?.nonce, 128);
      const slug = str(body?.slug, 200);
      const text = typeof body?.consent_text === "string" ? body.consent_text : null;
      const phone = toE164(typeof body?.phone === "string" ? body.phone : null);
      if (!nonce || !slug || !isConsentSurface(body?.surface) || !text || text.length > 4000 || !phone) {
        return json({ error: "invalid_input" }, 400);
      }
      const { data: used, error: nonceErr } = await admin
        .from("consent_capture_nonces")
        .update({ used_at: new Date().toISOString() })
        .eq("nonce_hash", await consentSha256(nonce))
        .eq("scope_ref", slug)
        .eq("surface", body.surface)
        .is("used_at", null)
        .gt("expires_at", new Date().toISOString())
        .select("nonce_hash");
      if (nonceErr) return json({ error: "nonce_check_failed" }, 500);
      if (!used || used.length !== 1) return json({ error: "nonce_invalid" }, 409);

      const listing = await loadListing(slug);
      if (!listing?.tenant_id) return json({ error: "unknown_listing" }, 404);

      const plan = planGrant(body.surface, text, body?.sms_selected === true);
      if (!plan.verified || plan.grants.length === 0) {
        return json({ ok: true, verified: plan.verified, grants: 0 });
      }
      const textHash = await consentSha256(text);
      const method = body?.interaction === "checkbox" ? "web_checkbox_signed" : "web_submit_signed";
      const rows = plan.grants.map((g) => ({
        schema_version: CONTRACT_VERSION,
        event_type: "grant",
        product: PRODUCT,
        legal_sender_id: listing.tenant_id,
        rooftop_id: listing.store_id,
        phone,
        channel: g.channel,
        purpose: g.purpose,
        scope_ref: `listing:${listing.slug}`,
        disclosure_id: `${PRODUCT}:${body.surface}`,
        disclosure_version: SMS_DISCLOSURE_VERSION,
        disclosure_text_hash: textHash,
        disclosure_verified: true,
        disclosure_dealer_name: plan.dealerName,
        selection: plan.selection,
        method,
        form_source: body.surface,
        form_revision: str(body?.form_revision, 60),
        ip_address: ip,
        user_agent: ua,
      }));
      const { error } = await admin.from("consent_events").insert(rows);
      if (error) {
        console.error("[consent-capture] grant insert failed:", error);
        return json({ error: "grant_insert_failed" }, 500);
      }
      return json({ ok: true, verified: true, grants: rows.length });
    }

    if (action === "staff_attest") {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (!jwt) return json({ error: "missing_token" }, 401);
      const { data: userRes, error: userErr } = await admin.auth.getUser(jwt);
      if (userErr || !userRes?.user) return json({ error: "invalid_token" }, 401);
      const userId = userRes.user.id;

      const leadId = str(body?.lead_id, 64);
      if (!leadId || body?.attestation_text !== STAFF_ATTESTATION_TEXT) return json({ error: "invalid_input" }, 400);

      const { data: lead, error: leadErr } = await admin
        .from("leads")
        .select("id, tenant_id, store_id, phone")
        .eq("id", leadId)
        .maybeSingle();
      if (leadErr) return json({ error: "lead_lookup_failed" }, 500);
      if (!lead?.tenant_id) return json({ error: "unknown_lead" }, 404);
      const phone = toE164(lead.phone);
      if (!phone) return json({ error: "invalid_phone" }, 400);

      const { data: member } = await admin
        .from("tenant_members")
        .select("tenant_id")
        .eq("user_id", userId)
        .eq("tenant_id", lead.tenant_id)
        .not("accepted_at", "is", null)
        .limit(1);
      if (!Array.isArray(member) || member.length === 0) return json({ error: "forbidden" }, 403);

      const { error } = await admin.from("consent_events").insert({
        schema_version: CONTRACT_VERSION,
        event_type: "grant",
        product: PRODUCT,
        legal_sender_id: String(lead.tenant_id),
        rooftop_id: lead.store_id ? String(lead.store_id) : null,
        phone,
        channel: "sms",
        purpose: "inquiry",
        scope_ref: `lead:${lead.id}`,
        disclosure_id: `${PRODUCT}:staff_attest`,
        disclosure_version: STAFF_DISCLOSURE_VERSION,
        disclosure_text_hash: await consentSha256(STAFF_ATTESTATION_TEXT),
        disclosure_verified: true,
        selection: [{ part: "sms", selected: true }],
        method: "verbal_recorded_by_employee",
        form_source: "staff_lead_capture",
        actor_user_id: userId,
        ip_address: ip,
        user_agent: ua,
      });
      if (error) {
        console.error("[consent-capture] staff grant insert failed:", error);
        return json({ error: "grant_insert_failed" }, 500);
      }
      return json({ ok: true, verified: true, grants: 1 });
    }

    return json({ error: "unknown_action" }, 400);
  } catch (err) {
    console.error("[consent-capture] threw:", err);
    return json({ error: "internal" }, 500);
  }
});
