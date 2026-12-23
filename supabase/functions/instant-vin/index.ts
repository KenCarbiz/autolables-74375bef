// instant-vin: decode a valid VIN that is confirmed absent from the caller's
// inventory and return it on the existing factory sticker templates.
//
// Body: { vin, tenant_id, entry_kind?: "vin" | "stock",
//         want?: "preview" | "enrich" | "pdf"  ("data" is read as "preview"),
//         session?: <decode session from an earlier answer>,
//         confirm_repurchase?: true, request_id?: uuid,
//         actor?: { rep_id, rooftop_id } }   (the sister app's own employee and rooftop)
// Auth: a signed-in member of tenant_id with an active AutoLabels plan, or a
//       sister app presenting x-lookup-secret (AutoFilm). On the sister path the
//       tenant must also hold an active AutoLabels entitlement and its
//       dealer_profiles.settings.instant_vin.sister_apps.autofilm must be true.
// mode: absent or "lookup". "render" is another name for presenting a session
//       and is refused 400 session_missing without one; anything else is
//       refused 400 invalid_mode. A session with want "pdf" replaced render mode.
//
// Ships dark. INSTANT_VIN_MASTER must be "on", the tenant must have
// dealer_profiles.settings.instant_vin.enabled and .automatic_miss, and a live
// decode additionally needs the owner's pull authorization and the provider
// gate. INSTANT_VIN_FIXTURES=on answers from synthetic fixtures and never calls
// the provider. INSTANT_VIN_REFERENCE=local asks the bundled EPA and NHTSA
// index first, per dataset, and the live source when it does not cover the
// car. Nothing is written to inventory and no decode is stored: the answer is
// sealed into a decode session the caller holds (session.ts).
import { cors, json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { constantTimeEquals } from "../_shared/functionAuth.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { lookupEpa } from "../_shared/epaLookup.ts";
import { lookupNhtsaSafety } from "../_shared/nhtsaSafety.ts";
import { decodedFactsFrom } from "../_shared/neovinRecovery.ts";
import { buildRenderLayout } from "../_shared/factorySticker/lib/render/contract.ts";
import { layoutToSvg } from "../_shared/factorySticker/lib/render/previewSvg.ts";
import {
  claimDecision, pullAuthorized, runInstantVin,
  type DecodeContext, type DecodeOutcome, type InstantVinDeps, type InstantVinMetric,
} from "./service.ts";
import { sessionKey } from "./session.ts";
import { adminSummary } from "./admin.ts";
import { FACTORY_STICKER_RENDERER_VERSION, listTemplateDefinitions, renderFactorySticker } from "../_shared/factorySticker/render.ts";
import { INSTANT_VIN_FIXTURES } from "./fixtures.ts";
import { referenceEpa, referenceNhtsa, referenceRevision } from "./reference/index.ts";
import type { InventoryVerdict } from "./contract.ts";

const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const MC_BASE = "https://api.marketcheck.com/v2";
const MASTER_ON = Deno.env.get("INSTANT_VIN_MASTER") === "on";
const FIXTURES_ON = Deno.env.get("INSTANT_VIN_FIXTURES") === "on";
const REFERENCE_LOCAL = Deno.env.get("INSTANT_VIN_REFERENCE") === "local";
// A dedicated Instant VIN secret, when set, is the ONLY sister credential this function accepts.
const SISTER_SECRET = Deno.env.get("INSTANT_VIN_SISTER_SECRET") || Deno.env.get("AUTOLABELS_LOOKUP_SECRET") || "";
const num = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(Deno.env.get(name));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};
const DECODE_TIMEOUT_MS = num("INSTANT_VIN_DECODE_TIMEOUT_MS", 4500, 1000, 8000);
const ENRICH_BUDGET_MS = num("INSTANT_VIN_ENRICH_BUDGET_MS", 1500, 0, 5000);
const ENRICH_FULL_BUDGET_MS = num("INSTANT_VIN_ENRICH_FULL_BUDGET_MS", 8000, 1000, 12000);
const SESSION_TTL_MS = num("INSTANT_VIN_SESSION_TTL_S", 1800, 60, 7200) * 1000;
const SESSION_KEY = await sessionKey(Deno.env.get("INSTANT_VIN_SESSION_KEY") || "");

const inflight = new Map<string, Promise<DecodeOutcome>>();
// Server-to-server only: the sister secret is deliberately NOT in the CORS allow-list.
const headers = { ...cors };

const waitUntil = (p: Promise<unknown>) => {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p); else p.catch(() => {});
};

Deno.serve(async (req) => {
  const pf = preflight(req); if (pf) return new Response(null, { headers });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const admin = adminClient();
  const parsed = await req.json().catch(() => ({}));
  const body = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;

  // System Controls (read only), for a sister app holding the secret. No tenant is named or needed.
  if (body && body.admin === "summary") {
    const presented = req.headers.get("x-lookup-secret") || "";
    if (!presented || !SISTER_SECRET || !await constantTimeEquals(presented, SISTER_SECRET)) return json(401, { error: "unauthorized" });
    const out = await adminSummary(body.days, {
      now: () => new Date().toISOString(),
      summary: async (days) => await admin.rpc("instant_vin_admin_summary", { p_days: days }),
      legacyAuthorization: async () => await admin.from("instant_vin_authorization").select("enabled, monthly_pull_cap, per_tenant_monthly_cap").eq("id", 1).maybeSingle(),
      legacyPullsSince: async (iso) => {
        const r = await admin.from("instant_vin_pulls").select("id", { count: "exact", head: true }).gte("at", iso);
        return { count: typeof r.count === "number" ? r.count : null, error: r.error };
      },
      templates: () => {
        const makes = [...new Set(listTemplateDefinitions().map((d) => String(d.canonicalMake)))].sort();
        return { renderer_version: FACTORY_STICKER_RENDERER_VERSION, registry_makes: makes.length, makes };
      },
    });
    return new Response(JSON.stringify(out), { status: 200, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const tenantId = typeof body.tenant_id === "string" ? body.tenant_id : "";

  const entitled = async (tid: string) => {
    const { data, error } = await admin.from("app_entitlements")
      .select("status").eq("tenant_id", tid).eq("app_slug", "autolabels").in("status", ["active", "trial"]).limit(1);
    return !error && (data || []).length > 0;
  };

  const deps: InstantVinDeps = {
    now: () => new Date().toISOString(),
    inflight,
    sessionKey: SESSION_KEY,
    sessionTtlMs: SESSION_TTL_MS,
    enrichBudgetMs: ENRICH_BUDGET_MS,
    enrichFullBudgetMs: ENRICH_FULL_BUDGET_MS,
    log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
    referenceLocal: REFERENCE_LOCAL,
    referenceEpa,
    referenceNhtsa,
    referenceRevision,

    async authorize() {
      if (!/^[0-9a-f-]{36}$/i.test(tenantId)) return null;
      const presented = req.headers.get("x-lookup-secret") || "";
      if (presented) {
        if (!SISTER_SECRET || !await constantTimeEquals(presented, SISTER_SECRET)) return null;
        // A sister app is trusted to say which tenant it means, not that the tenant is entitled.
        return await entitled(tenantId) ? { tenantId, via: "sister_app" } : null;
      }
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: ures, error: uerr } = await admin.auth.getUser(token);
      const userId = ures?.user?.id;
      if (uerr || !userId) return null;
      const [membership, ent] = await Promise.all([
        admin.from("tenant_members").select("tenant_id").eq("user_id", userId).eq("tenant_id", tenantId).not("accepted_at", "is", null).maybeSingle(),
        entitled(tenantId),
      ]);
      return !membership.error && membership.data && ent ? { tenantId, via: "member" } : null;
    },

    async switches(tid) {
      const off = { master: MASTER_ON, rooftop: false, automaticMiss: false, autofilm: false };
      const { data, error } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", tid).maybeSingle();
      if (error || !data) return off;
      const s = ((data.settings as Record<string, unknown> | null)?.instant_vin ?? {}) as Record<string, unknown>;
      const sister = (s.sister_apps && typeof s.sister_apps === "object" ? s.sister_apps : {}) as Record<string, unknown>;
      return { master: MASTER_ON, rooftop: s.enabled === true, automaticMiss: s.automatic_miss === true, autofilm: sister.autofilm === true };
    },

    async inventory(tid, vin): Promise<InventoryVerdict> {
      // Both sources at once: the answer is the same, one round trip sooner.
      const [listings, feed] = await Promise.all([
        admin.from("vehicle_listings").select("id").eq("tenant_id", tid).eq("vin", vin).limit(2),
        admin.from("store_inventory").select("store_id, dealer_stores!inner(tenant_id)").eq("vin", vin).eq("dealer_stores.tenant_id", tid).limit(1),
      ]);
      if (listings.error) return "lookup_failure";
      if ((listings.data || []).length > 1) return "ambiguous_match";
      if ((listings.data || []).length === 1) return "match";
      if (feed.error) return "lookup_failure";
      return (feed.data || []).length ? "match" : "confirmed_miss";
    },

    async decode(tid, vin, ctx: DecodeContext): Promise<DecodeOutcome> {
      if (FIXTURES_ON) {
        const payload = INSTANT_VIN_FIXTURES[vin];
        return payload ? { ok: true, payload, fixture: true, claimId: null } : { ok: false, reason: "provider_unsupported", detail: "no_fixture" };
      }
      if (!MC_KEY) return { ok: false, reason: "not_configured" };
      const url = `${MC_BASE}/decode/car/neovin/${encodeURIComponent(vin)}/specs`;

      // The claim ledger (PROPOSED) coordinates across isolates and settles every outcome. Until it
      // exists, the live per-pull authorization is the gate and coordination is per isolate.
      const claim = claimDecision(await admin.rpc("instant_vin_claim_decode", {
        p_tenant_id: tid, p_vin: vin, p_via: ctx.via, p_request_id: ctx.requestId,
        p_actor_rep_id: ctx.actor.repId, p_actor_rooftop_id: ctx.actor.rooftopId, p_confirm_repurchase: ctx.confirmRepurchase,
      }));
      let claimId: number | null = null;
      if (claim.kind === "refused") return claim.outcome;
      if (claim.kind === "authorized") claimId = claim.claimId;
      else {
        const pull = pullAuthorized(await admin.rpc("instant_vin_authorize_pull", { p_tenant_id: tid, p_vin: vin, p_via: ctx.via }));
        if (!pull.ok) return { ok: false, reason: "budget_refused", detail: pull.reason };
      }
      const settle = (outcome: string, status: number | null, ms: number | null, eventId: number | null) => claimId === null ? Promise.resolve()
        : Promise.resolve(admin.rpc("instant_vin_settle_claim", { p_claim_id: claimId, p_outcome: outcome, p_http_status: status, p_latency_ms: ms, p_provider_event_id: eventId }))
          .then(() => {}, () => {});

      const gate = await admitProviderCall(admin, { url, caller: "instant-vin", tenantId: tid, vin, purpose: "instant_vin_miss", priority: 2 });
      if (!gate.admitted) {
        await settle("not_sent", null, null, null);
        return { ok: false, reason: "budget_refused", detail: gate.reason ?? null };
      }
      const t = Date.now();
      try {
        const res = await fetch(`${url}?api_key=${encodeURIComponent(MC_KEY)}`, { signal: AbortSignal.timeout(DECODE_TIMEOUT_MS) });
        const payload = res.ok ? await res.json().catch(() => null) : null;
        const ms = Date.now() - t;
        await recordProviderCall(admin, gate.eventId, res.status, res.status === 429 ? "rate limited" : null, null, res.headers);
        if (res.status === 429) { await settle("rate_limited", 429, ms, gate.eventId); return { ok: false, reason: "provider_rate_limited" }; }
        if (res.status === 404 || res.status === 422) { await settle("rejected", res.status, ms, gate.eventId); return { ok: false, reason: "provider_unsupported" }; }
        if (!res.ok || !payload) { await settle("error", res.status, ms, gate.eventId); return { ok: false, reason: "provider_error", detail: String(res.status) }; }
        await settle("succeeded", res.status, ms, gate.eventId);
        return { ok: true, payload, fixture: false, claimId };
      } catch (_e) {
        // The exception text can carry the request URL, and with it the key: it is never logged or returned.
        // A timeout may still have been billed, so it is settled as uncertain and never retried here.
        await recordProviderCall(admin, gate.eventId, null);
        await settle("uncertain", null, Date.now() - t, gate.eventId);
        return { ok: false, reason: "provider_timeout" };
      }
    },

    epa: ({ ymm, trim, payload }) => {
      const facts = decodedFactsFrom(payload, { snapshotId: null, decodedAt: null }) as unknown as Record<string, unknown>;
      const p = payload as Record<string, unknown>;
      return lookupEpa({ ymm, trim, mc: { ...facts, powertrain_type: p.powertrain_type, trim } });
    },
    nhtsa: (car) => lookupNhtsaSafety(car),
    renderPreview: async (data, theme) => {
      const model = buildRenderLayout(data, theme);
      return { previewSvg: model.fit.ok ? layoutToSvg(model) : "", pages: model.pages.length, fitOk: model.fit.ok };
    },
    render: (data, theme) => renderFactorySticker(data, theme),
    metric: (m: InstantVinMetric) => {
      // Latency for System Controls (PROPOSED table). Never fails or delays the answer.
      waitUntil(Promise.resolve(admin.from("instant_vin_request_metrics").insert({ tenant_id: /^[0-9a-f-]{36}$/i.test(tenantId) ? tenantId : null, ...m })).then(() => {}, () => {}));
    },
  };

  const out = await runInstantVin({
    vin: body.vin, entryKind: body.entry_kind, want: body.want, session: body.session, mode: body.mode,
    confirmRepurchase: body.confirm_repurchase, requestId: body.request_id, actor: body.actor,
  }, deps);
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
