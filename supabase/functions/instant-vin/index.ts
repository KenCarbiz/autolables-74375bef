// instant-vin: decode a valid VIN that is confirmed absent from the caller's
// inventory and return it on the existing factory sticker templates.
//
// Body: { vin, tenant_id, entry_kind?: "vin" | "stock", want?: "data" | "pdf" }
// Auth: a signed-in member of tenant_id with an active AutoLabels plan, or a
//       sister app presenting x-lookup-secret (AutoFilm).
//
// Ships dark. INSTANT_VIN_MASTER must be "on", the tenant must have
// dealer_profiles.settings.instant_vin.enabled and .automatic_miss, and a live
// decode additionally needs the provider gate to approve caller "instant-vin".
// INSTANT_VIN_FIXTURES=on answers from synthetic fixtures and never calls the
// provider. Nothing is written to inventory and no decode is stored.
import { cors, json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { constantTimeEquals } from "../_shared/functionAuth.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { lookupEpa } from "../_shared/epaLookup.ts";
import { lookupNhtsaSafety } from "../_shared/nhtsaSafety.ts";
import { decodedFactsFrom } from "../_shared/neovinRecovery.ts";
import { renderFactorySticker } from "../_shared/factorySticker/render.ts";
import { pullAuthorized, runInstantVin, type DecodeOutcome, type InstantVinDeps, type InstantVinResponse } from "./service.ts";
import { INSTANT_VIN_FIXTURES } from "./fixtures.ts";
import type { InventoryVerdict } from "./contract.ts";

const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const MC_BASE = "https://api.marketcheck.com/v2";
const MASTER_ON = Deno.env.get("INSTANT_VIN_MASTER") === "on";
const FIXTURES_ON = Deno.env.get("INSTANT_VIN_FIXTURES") === "on";
const LOOKUP_SECRET = Deno.env.get("AUTOLABELS_LOOKUP_SECRET") || "";
const DECODE_TIMEOUT_MS = 4000;

const inflight = new Map<string, Promise<InstantVinResponse>>();
const headers = { ...cors, "Access-Control-Allow-Headers": `${cors["Access-Control-Allow-Headers"]}, x-lookup-secret` };

Deno.serve(async (req) => {
  const pf = preflight(req); if (pf) return new Response(null, { headers });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));
  const tenantId = typeof body.tenant_id === "string" ? body.tenant_id : "";

  const deps: InstantVinDeps = {
    now: () => new Date().toISOString(),
    inflight,
    log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),

    async authorize() {
      if (!/^[0-9a-f-]{36}$/i.test(tenantId)) return null;
      const presented = req.headers.get("x-lookup-secret") || "";
      if (presented) {
        return LOOKUP_SECRET && await constantTimeEquals(presented, LOOKUP_SECRET) ? { tenantId, via: "sister_app" } : null;
      }
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: ures, error: uerr } = await admin.auth.getUser(token);
      const userId = ures?.user?.id;
      if (uerr || !userId) return null;
      const { data: membership, error: merr } = await admin.from("tenant_members")
        .select("tenant_id").eq("user_id", userId).eq("tenant_id", tenantId).not("accepted_at", "is", null).maybeSingle();
      if (merr || !membership) return null;
      const { data: ents, error: eerr } = await admin.from("app_entitlements")
        .select("status").eq("tenant_id", tenantId).eq("app_slug", "autolabels").in("status", ["active", "trial"]).limit(1);
      return !eerr && (ents || []).length ? { tenantId, via: "member" } : null;
    },

    async switches(tid) {
      const off = { master: MASTER_ON, rooftop: false, automaticMiss: false };
      const { data, error } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", tid).maybeSingle();
      if (error || !data) return off;
      const s = ((data.settings as Record<string, unknown> | null)?.instant_vin ?? {}) as Record<string, unknown>;
      return { master: MASTER_ON, rooftop: s.enabled === true, automaticMiss: s.automatic_miss === true };
    },

    async inventory(tid, vin): Promise<InventoryVerdict> {
      const listings = await admin.from("vehicle_listings").select("id").eq("tenant_id", tid).eq("vin", vin).limit(2);
      if (listings.error) return "lookup_failure";
      if ((listings.data || []).length > 1) return "ambiguous_match";
      if ((listings.data || []).length === 1) return "match";
      const feed = await admin.from("store_inventory")
        .select("store_id, dealer_stores!inner(tenant_id)").eq("vin", vin).eq("dealer_stores.tenant_id", tid).limit(1);
      if (feed.error) return "lookup_failure";
      return (feed.data || []).length ? "match" : "confirmed_miss";
    },

    async decode(tid, vin, via): Promise<DecodeOutcome> {
      if (FIXTURES_ON) {
        const payload = INSTANT_VIN_FIXTURES[vin];
        return payload ? { ok: true, payload, fixture: true } : { ok: false, reason: "provider_unsupported", detail: "no_fixture" };
      }
      if (!MC_KEY) return { ok: false, reason: "not_configured" };
      const url = `${MC_BASE}/decode/car/neovin/${encodeURIComponent(vin)}/specs`;
      const pull = pullAuthorized(await admin.rpc("instant_vin_authorize_pull", { p_tenant_id: tid, p_vin: vin, p_via: via }));
      if (!pull.ok) return { ok: false, reason: "budget_refused", detail: pull.reason };
      const gate = await admitProviderCall(admin, { url, caller: "instant-vin", tenantId: tid, vin, purpose: "instant_vin_miss", priority: 2 });
      if (!gate.admitted) return { ok: false, reason: "budget_refused", detail: gate.reason ?? null };
      try {
        const res = await fetch(`${url}?api_key=${encodeURIComponent(MC_KEY)}`, { signal: AbortSignal.timeout(DECODE_TIMEOUT_MS) });
        const payload = res.ok ? await res.json().catch(() => null) : null;
        await recordProviderCall(admin, gate.eventId, res.status, res.status === 429 ? "rate limited" : null, null, res.headers);
        if (res.status === 429) return { ok: false, reason: "provider_rate_limited" };
        if (res.status === 404 || res.status === 422) return { ok: false, reason: "provider_unsupported" };
        if (!res.ok || !payload) return { ok: false, reason: "provider_error", detail: String(res.status) };
        return { ok: true, payload, fixture: false };
      } catch (_e) {
        await recordProviderCall(admin, gate.eventId, null);
        return { ok: false, reason: "provider_timeout" };
      }
    },

    epa: ({ ymm, trim, payload }) => {
      const facts = decodedFactsFrom(payload, { snapshotId: null, decodedAt: null }) as unknown as Record<string, unknown>;
      const p = payload as Record<string, unknown>;
      return lookupEpa({ ymm, trim, mc: { ...facts, powertrain_type: p.powertrain_type, trim } });
    },
    nhtsa: (car) => lookupNhtsaSafety(car),
    render: (data, theme) => renderFactorySticker(data, theme),
  };

  const out = await runInstantVin({ vin: body.vin, entryKind: body.entry_kind, want: body.want }, deps);
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
