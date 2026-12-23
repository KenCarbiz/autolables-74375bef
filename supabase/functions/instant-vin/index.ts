// instant-vin: decode a valid VIN that is confirmed absent from the caller's
// inventory and return it on the existing factory sticker templates.
//
// Body: { vin, tenant_id, entry_kind?: "vin" | "stock",
//         want?: "preview" | "enrich" | "pdf"  ("data" is read as "preview"),
//         session?: <decode session from an earlier answer>,
//         confirm_repurchase?: true, request_id?: uuid,
//         store_id?: uuid,                   (the dealer_stores row; required when the tenant has more than one active store)
//         actor?: { rep_id, rooftop_id } }   (the sister app's own employee and rooftop)
// Bodies over 256 KiB are refused 413 before they are parsed.
// Auth: a signed-in member of tenant_id with an active AutoLabels plan and a
//       role that may create documents (only manager roles may confirm a
//       repurchase), or a sister app presenting x-lookup-secret (AutoFilm). On
//       the sister path the tenant must also hold an active AutoLabels
//       entitlement and its dealer_profiles.settings.instant_vin.sister_apps
//       .autofilm must be true. tenant_id is read in one spelling (lower case).
// Store: one active dealer_stores row of the tenant (named, or implied when it
//       has one); dealer_profiles.settings.instant_vin.stores, when present,
//       lists the stores activated for Instant VIN. Checked for lookups and
//       sessions before inventory, the ledger or the provider; the decode
//       session is sealed with the store and opens for no other.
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
// sealed into a decode session the caller holds (session.ts). Without a
// session key the one paid answer carries the PDF itself.
import { cors, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { constantTimeEquals } from "../_shared/functionAuth.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { lookupEpa } from "../_shared/epaLookup.ts";
import { lookupNhtsaSafety } from "../_shared/nhtsaSafety.ts";
import { decodedFactsFrom } from "../_shared/neovinRecovery.ts";
import * as RenderContract from "../_shared/factorySticker/lib/render/contract.ts";
import { layoutToSvg } from "../_shared/factorySticker/lib/render/previewSvg.ts";
import {
  authorizeCaller, claimsProbe, liveDecode, readJsonObject, runInstantVin, storeIds,
  REQUEST_BODY_MAX_BYTES, REQUEST_DEADLINE_MS,
  type DecodeContext, type DecodeOutcome, type InstantVinDeps, type InstantVinMetric,
} from "./service.ts";
import { sessionKey } from "./session.ts";
import { adminSummary } from "./admin.ts";
import { templatesRevisionFrom } from "./revision.ts";
import * as RenderBinding from "../_shared/factorySticker/render.ts";
import { FACTORY_STICKER_RENDERER_VERSION, listTemplateDefinitions, renderFactorySticker } from "../_shared/factorySticker/render.ts";
import { INSTANT_VIN_FIXTURES } from "./fixtures.ts";
import * as Reference from "./reference/index.ts";
import { referenceDiagnostics, referenceEpa, referenceNhtsa, referenceRevision } from "./reference/index.ts";
import { INSTANT_VIN_TEMPLATES_REVISION, type InventoryVerdict } from "./contract.ts";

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
const DECODE_TIMEOUT_MS = num("INSTANT_VIN_DECODE_TIMEOUT_MS", 4000, 1000, 8000);
// How long the first answer waits for EPA and NHTSA. Long enough for the bundled reference index,
// which answers without a network; a live source that needs longer is reported deferred and the
// client fetches it with want="enrich" while the sticker is already on screen. It was 1,500 ms,
// all of which was spent on every scan while fueleconomy.gov was down.
const ENRICH_BUDGET_MS = num("INSTANT_VIN_ENRICH_BUDGET_MS", 300, 0, 5000);
const ENRICH_FULL_BUDGET_MS = num("INSTANT_VIN_ENRICH_FULL_BUDGET_MS", 8000, 1000, 12000);
// The whole answer, except a decode already sent, which keeps its timeout (service.ts REQUEST_DEADLINE_MS).
// Below 5 s too little would be left to start a purchase (MIN_DECODE_WINDOW_MS plus the render reserve).
const REQUEST_DEADLINE = num("INSTANT_VIN_REQUEST_DEADLINE_MS", REQUEST_DEADLINE_MS, 5000, 8000);
const SESSION_TTL_MS = num("INSTANT_VIN_SESSION_TTL_S", 1800, 60, 7200) * 1000;
const SESSION_KEY = await sessionKey(Deno.env.get("INSTANT_VIN_SESSION_KEY") || "");
const TEMPLATES_REVISION = templatesRevisionFrom([{ TEMPLATES_REVISION: INSTANT_VIN_TEMPLATES_REVISION }, RenderBinding, RenderContract], FACTORY_STICKER_RENDERER_VERSION);

const inflight = new Map<string, Promise<DecodeOutcome>>();
// Per isolate: a claims function found missing is not asked again for a minute, and the live gate answers
// meanwhile. Once it has answered in this isolate the live gate is never used again.
const claims = claimsProbe(60_000);
// Per isolate: after fueleconomy.gov fails, no answer waits on it for two minutes.
const epaBreaker = claimsProbe(120_000);
// Server-to-server only: the sister secret is deliberately NOT in the CORS allow-list.
const headers = { ...cors };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const waitUntil = (p: Promise<unknown>) => {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p); else p.catch(() => {});
};

// The bundled reference index's own health when it exports one, else what its active revisions say.
const referenceHealth = (Reference as unknown as Record<string, unknown>).referenceHealth;
const readReference = async () => {
  let health: unknown = null;
  if (typeof referenceHealth === "function") {
    try { health = await Promise.resolve((referenceHealth as () => unknown)()); } catch (_e) { health = null; }
  }
  const rev = referenceRevision();
  const diag = referenceDiagnostics();
  return {
    health,
    fallback: { mode: REFERENCE_LOCAL ? "local" as const : "off" as const, epa: rev.epa, nhtsa: rev.nhtsa, loaded: diag.loaded.length, failed: Object.keys(diag.failed).length },
  };
};

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (_e) {
    // Never the exception text: it can carry a request URL.
    console.log(JSON.stringify({ event: "instant_vin_internal_error" }));
    return reply(500, { contract: "instant-vin/1", state: "unavailable", reason: "internal_error" });
  }
});

async function handle(req: Request): Promise<Response> {
  const pf = preflight(req); if (pf) return new Response(null, { headers });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const read = await readJsonObject(req, REQUEST_BODY_MAX_BYTES);
  if (!read.ok) return reply(413, { error: "payload_too_large" });
  const body = read.body;
  const admin = adminClient();

  // System Controls (read only), for a sister app holding the secret. No tenant is named or needed.
  if (body.admin === "summary") {
    const presented = req.headers.get("x-lookup-secret") || "";
    if (!presented || !SISTER_SECRET || !await constantTimeEquals(presented, SISTER_SECRET)) return reply(401, { error: "unauthorized" });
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
        return { renderer_version: FACTORY_STICKER_RENDERER_VERSION, templates_revision: TEMPLATES_REVISION, registry_makes: makes.length, makes };
      },
      reference: readReference,
    });
    return reply(200, out);
  }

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
    deadlineMs: REQUEST_DEADLINE,
    epaBreaker,
    defer: waitUntil,
    templatesRevision: TEMPLATES_REVISION,
    log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
    referenceLocal: REFERENCE_LOCAL,
    referenceEpa,
    referenceNhtsa,
    referenceRevision,

    authorize: () => authorizeCaller({
      tenantId: body.tenant_id,
      secret: req.headers.get("x-lookup-secret") || "",
      bearer: (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""),
    }, {
      sisterSecret: SISTER_SECRET,
      equals: constantTimeEquals,
      entitled,
      userId: async (token) => {
        const { data, error } = await admin.auth.getUser(token);
        return error ? null : data?.user?.id ?? null;
      },
      membership: async (userId, tid) => {
        const r = await admin.from("tenant_members").select("tenant_id, role").eq("user_id", userId).eq("tenant_id", tid).not("accepted_at", "is", null).maybeSingle();
        return r.error || !r.data ? null : { role: (r.data as { role?: unknown }).role ?? null };
      },
    }),

    async switches(tid) {
      const off = { master: MASTER_ON, rooftop: false, automaticMiss: false, autofilm: false };
      const { data, error } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", tid).maybeSingle();
      if (error || !data) return off;
      const s = ((data.settings as Record<string, unknown> | null)?.instant_vin ?? {}) as Record<string, unknown>;
      const sister = (s.sister_apps && typeof s.sister_apps === "object" ? s.sister_apps : {}) as Record<string, unknown>;
      // Absent: every active store of the tenant. Present: only the store ids listed (a non-array lists none).
      const stores = s.stores === undefined ? undefined : Array.isArray(s.stores) ? storeIds(s.stores) : [];
      return { master: MASTER_ON, rooftop: s.enabled === true, automaticMiss: s.automatic_miss === true, autofilm: sister.autofilm === true, stores };
    },

    async stores(tid) {
      const { data, error } = await admin.from("dealer_stores").select("id").eq("tenant_id", tid).eq("status", "active").limit(1000);
      if (error || !Array.isArray(data)) return null;
      return data.map((r) => (r as { id?: unknown }).id);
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

    // The one MarketCheck NeoVIN integration. The claim ledger (PROPOSED) coordinates across
    // isolates and settles every outcome; until it exists, the live per-pull authorization is
    // the gate and coordination is per isolate (service.ts liveDecode).
    decode(tid, vin, ctx: DecodeContext): Promise<DecodeOutcome> {
      const url = `${MC_BASE}/decode/car/neovin/${encodeURIComponent(vin)}/specs`;
      return liveDecode({
        fixtures: FIXTURES_ON,
        fixture: (v) => INSTANT_VIN_FIXTURES[v],
        configured: !!MC_KEY,
        timeoutMs: DECODE_TIMEOUT_MS,
        claims,
        claim: async (args) => await admin.rpc("instant_vin_claim_decode", args),
        claimRow: async (requestId) => await admin.from("instant_vin_claims").select("status, at").eq("request_id", requestId).maybeSingle(),
        pull: async (args) => await admin.rpc("instant_vin_authorize_pull", args),
        settle: async (args) => await admin.rpc("instant_vin_settle_claim", args),
        admit: (o) => admitProviderCall(admin, { url, caller: "instant-vin", tenantId: tid, vin, purpose: "instant_vin_miss", priority: 2, repeatConfirmed: o?.repeatConfirmed === true }),
        record: (eventId, status, bodyText, note, h) => recordProviderCall(admin, eventId, status, bodyText, note, h),
        request: (signal) => fetch(`${url}?api_key=${encodeURIComponent(MC_KEY)}`, { signal }),
        release: (eventId) => Promise.all(eventId === null ? [] : [
          admin.rpc("provider_call_record", { p_event_id: eventId, p_http_status: null, p_outcome: "budget_denied", p_note: "instant-vin: deadline, not sent" }),
          admin.rpc("provider_settle_event", { p_event_id: eventId, p_outcome: "released" }),
        ]),
        defer: waitUntil,
      }, tid, vin, ctx);
    },

    epa: ({ ymm, trim, payload }) => {
      const facts = decodedFactsFrom(payload, { snapshotId: null, decodedAt: null }) as unknown as Record<string, unknown>;
      const p = payload as Record<string, unknown>;
      return lookupEpa({ ymm, trim, mc: { ...facts, powertrain_type: p.powertrain_type, trim } });
    },
    nhtsa: (car) => lookupNhtsaSafety(car),
    renderPreview: async (data, theme) => {
      const model = RenderContract.buildRenderLayout(data, theme);
      return { previewSvg: model.fit.ok ? layoutToSvg(model) : "", pages: model.pages.length, fitOk: model.fit.ok };
    },
    render: (data, theme) => renderFactorySticker(data, theme),
    metric: (m: InstantVinMetric) => {
      // Latency for System Controls (PROPOSED table). Never fails or delays the answer.
      waitUntil(Promise.resolve(admin.from("instant_vin_request_metrics").insert(m)).then(() => {}, () => {}));
    },
  };

  const out = await runInstantVin({
    vin: body.vin, entryKind: body.entry_kind, want: body.want, session: body.session, mode: body.mode,
    confirmRepurchase: body.confirm_repurchase, requestId: body.request_id, actor: body.actor, storeId: body.store_id,
  }, deps);
  return reply(out.status, out.body);
}
