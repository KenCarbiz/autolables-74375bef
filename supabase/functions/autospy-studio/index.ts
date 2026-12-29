// autospy-studio: the platform Demo Studio's only server.
//   POST /autospy-studio/snapshot      platform admin. Stores one dealer-safe snapshot.
//   POST /autospy-studio/links         platform admin. Mints a private link; the token is returned once.
//   POST /autospy-studio/links/revoke  platform admin. Withdraws a link.
//   POST /autospy-studio/links/list    platform admin. Links for one demo, without tokens.
//   POST /autospy-studio/site          public. Token in, dealer-safe snapshot out, or one refusal.
// Off (503 studio_disabled) unless AUTOSPY_STUDIO_ENABLED=true. verify_jwt is
// false in config.toml because /site is public; every admin route re-checks
// has_role(uid,'admin') here.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  MAX_LINK_DAYS, authorizePlatformAdmin, dealerSafeSnapshot, decideLinkAccess, linkExpiry, newLinkToken, sha256Hex, type StudioLink,
} from "./policy.ts";
import { handleStudioOnboardingRequest } from "./onboardingHandler.ts";
import { parseStudioOnboardingQueue } from "./onboardingQueue.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ENABLED = Deno.env.get("AUTOSPY_STUDIO_ENABLED") === "true";
const ONBOARDING_ENABLED = Deno.env.get("AUTOSPY_STUDIO_ONBOARDING_ENABLED") === "true";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

type Row = { id: string; snapshot_id: string; demo_id: string; token_hash: string; label: string; created_at: string; expires_at: string; revoked_at: string | null };
const toLink = (r: Row): StudioLink => ({ id: r.id, snapshotId: r.snapshot_id, demoId: r.demo_id, tokenHash: r.token_hash, label: r.label, createdAt: r.created_at, expiresAt: r.expires_at, revokedAt: r.revoked_at });
const publicLink = ({ tokenHash: _h, ...l }: StudioLink) => l;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (!ENABLED) return json({ error: "studio_disabled" }, 503);
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const path = new URL(req.url).pathname.replace(/^.*\/autospy-studio/, "") || "/";
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  if (path === "/onboarding/request") {
    const result = await handleStudioOnboardingRequest(req, {
      enabled: ONBOARDING_ENABLED,
      request: async (input) => {
        const { data, error } = await db.rpc("autospy_studio_onboarding_request_candidate", {
          p_token_hash: input.tokenHash, p_command: input.commandId,
          p_name: input.name, p_email: input.email, p_role: input.role, p_consent: input.consent,
        });
        if (error) throw new Error("request_unavailable");
        return data;
      },
    });
    return json(result.body, result.status);
  }
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "invalid_request" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_request" }, 400);

  if (path === "/site") {
    const token = typeof body.token === "string" ? body.token : "";
    const hash = /^[A-Za-z0-9_-]{32,64}$/.test(token) ? await sha256Hex(token) : null;
    const { data: row } = hash ? await db.from("autospy_studio_links").select("*").eq("token_hash", hash).maybeSingle() : { data: null };
    const link = row ? toLink(row as Row) : null;
    const { data: snap } = link ? await db.from("autospy_studio_snapshots").select("body").eq("id", link.snapshotId).maybeSingle() : { data: null };
    const d = decideLinkAccess({ token, tokenHash: hash, link, snapshotExists: !!snap, now: Date.now() });
    await db.from("autospy_studio_access_log").insert({ link_id: link?.id ?? null, allowed: d.ok, reason: d.ok ? "ok" : d.reason });
    if (!d.ok) return json({ error: d.status === 410 ? "link_expired" : "not_found" }, d.status);
    return json({ snapshot: dealerSafeSnapshot((snap as { body: Record<string, unknown> }).body), onboardingAvailable: ONBOARDING_ENABLED });
  }

  const auth = req.headers.get("Authorization") ?? "";
  let userId: string | null = null;
  let isAdmin: boolean | null = null;
  if (auth.startsWith("Bearer ")) {
    const { data } = await db.auth.getUser(auth.slice(7));
    userId = data.user?.id ?? null;
    if (userId) {
      const { data: role, error } = await db.rpc("has_role", { _user_id: userId, _role: "admin" });
      isAdmin = error ? null : role === true;
    }
  }
  const gate = authorizePlatformAdmin({ userId, hasPlatformRole: isAdmin });
  if (!gate.ok) return json({ error: gate.status === 401 ? "unauthorized" : "platform_admin_required" }, gate.status);

  if (path === "/onboarding/list") {
    if (!ONBOARDING_ENABLED) return json({ error: "onboarding_unavailable" }, 503);
    if (Object.keys(body).length !== 1 || !("demoId" in body) || body.demoId !== null && (typeof body.demoId !== "string" || !body.demoId || body.demoId.length > 80)) return json({ error: "invalid_request" }, 400);
    const { data, error } = await db.rpc("autospy_studio_onboarding_list_candidate", { p_actor: userId, p_demo: body.demoId });
    if (error || data === null) return json({ error: "request_unavailable" }, 503);
    const requests = parseStudioOnboardingQueue(data);
    return requests ? json({ requests }) : json({ error: "request_unavailable" }, 503);
  }

  if (path === "/snapshot") {
    const s = body.snapshot as Record<string, unknown> | undefined;
    if (!s || s.schema !== "autospy-studio/1" || typeof s.id !== "string" || typeof s.fingerprint !== "string") return json({ error: "invalid_snapshot" }, 400);
    const safe = dealerSafeSnapshot(s);
    const { error } = await db.from("autospy_studio_snapshots").upsert({ id: s.id, fingerprint: s.fingerprint, body: safe, created_by: userId }, { onConflict: "id", ignoreDuplicates: true });
    if (error) return json({ error: "store_failed" }, 500);
    return json({ id: s.id });
  }
  if (path === "/links") {
    const snapshotId = String(body.snapshotId ?? "");
    const demoId = String(body.demoId ?? "").slice(0, 80);
    const label = String(body.label ?? "Private link").slice(0, 80);
    const days = Math.min(MAX_LINK_DAYS, Number(body.days) || 14);
    const { data: snap } = await db.from("autospy_studio_snapshots").select("id").eq("id", snapshotId).maybeSingle();
    if (!snap || !demoId) return json({ error: "snapshot_not_found" }, 404);
    const token = newLinkToken();
    const { data, error } = await db.from("autospy_studio_links").insert({ snapshot_id: snapshotId, demo_id: demoId, token_hash: await sha256Hex(token), label, expires_at: linkExpiry(Date.now(), days), created_by: userId }).select("*").single();
    if (error || !data) return json({ error: "store_failed" }, 500);
    return json({ link: publicLink(toLink(data as Row)), token, onboardingAvailable: ONBOARDING_ENABLED });
  }
  if (path === "/links/revoke") {
    const { data, error } = await db.from("autospy_studio_links").update({ revoked_at: new Date().toISOString(), revoked_by: userId }).eq("id", String(body.id ?? "")).is("revoked_at", null).select("id");
    if (error) return json({ error: "store_failed" }, 500);
    return data && data.length ? json({ ok: true }) : json({ error: "not_found" }, 404);
  }
  if (path === "/links/list") {
    const { data, error } = await db.from("autospy_studio_links").select("*").eq("demo_id", String(body.demoId ?? "")).order("created_at", { ascending: false });
    if (error) return json({ error: "store_failed" }, 500);
    return json({ links: (data as Row[]).map((r) => publicLink(toLink(r))) });
  }
  return json({ error: "not_found" }, 404);
});
