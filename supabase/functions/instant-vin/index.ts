// instant-vin: decode a valid VIN that is confirmed absent from the caller's
// inventory and return it on the existing factory sticker templates.
//
// Lookup: { vin, tenant_id, entry_kind?: "vin" | "stock", want?: "data" | "pdf", mode?: "lookup" }
// Render: { mode: "render", tenant_id, reuse_token, want?: "svg" | "pdf" } redraws a
//         ready lookup from its signed token: no inventory read, no pull, no
//         provider, EPA or NHTSA call.
// Auth: a signed-in member of tenant_id with an active AutoLabels plan, or a
//       sister app presenting x-lookup-secret (AutoFilm) for a rooftop whose
//       dealer_profiles.settings.instant_vin.sister_apps.autofilm is true.
//
// Ships dark. INSTANT_VIN_MASTER must be "on", the tenant must have
// dealer_profiles.settings.instant_vin.enabled and .automatic_miss, and a live
// decode additionally needs the owner's pull authorization and the provider
// gate to approve caller "instant-vin". INSTANT_VIN_FIXTURES=on answers from
// synthetic fixtures and never calls the provider. INSTANT_VIN_REUSE_SECRET
// (32+ characters) turns reuse tokens on; INSTANT_VIN_REFERENCE=local asks the
// bundled EPA and NHTSA index first. Nothing is written to inventory and no
// decode is stored.
import * as pdfLib from "https://esm.sh/pdf-lib@1.17.1";
import { cors, json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { constantTimeEquals } from "../_shared/functionAuth.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { lookupEpa } from "../_shared/epaLookup.ts";
import { lookupNhtsaSafety } from "../_shared/nhtsaSafety.ts";
import { decodedFactsFrom } from "../_shared/neovinRecovery.ts";
import type { PdfLibModule } from "../_shared/factorySticker/lib/render/toPdf.ts";
import { runInstantVin, type DecodeOutcome, type InstantVinCore, type InstantVinDeps } from "./service.ts";
import { liveDecode } from "./liveDecode.ts";
import { stageFactorySticker } from "./preview.ts";
import { reuseTtlSeconds, usableReuseSecret } from "./reuse.ts";
import { INSTANT_VIN_FIXTURES } from "./fixtures.ts";
import { referenceEpa, referenceNhtsa, referenceRevision } from "./reference/index.ts";
import type { InventoryVerdict } from "./contract.ts";

const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const MC_BASE = "https://api.marketcheck.com/v2";
const MASTER_ON = Deno.env.get("INSTANT_VIN_MASTER") === "on";
const FIXTURES_ON = Deno.env.get("INSTANT_VIN_FIXTURES") === "on";
const LOOKUP_SECRET = Deno.env.get("AUTOLABELS_LOOKUP_SECRET") || "";
const REUSE_SECRET = usableReuseSecret(Deno.env.get("INSTANT_VIN_REUSE_SECRET"));
const REUSE_TTL_S = reuseTtlSeconds(Deno.env.get("INSTANT_VIN_REUSE_TTL_S"));
const REFERENCE_LOCAL = Deno.env.get("INSTANT_VIN_REFERENCE") === "local";
const DECODE_TIMEOUT_MS = 4000;

const inflight = new Map<string, Promise<InstantVinCore>>();
const headers = { ...cors, "Access-Control-Allow-Headers": `${cors["Access-Control-Allow-Headers"]}, x-lookup-secret` };

Deno.serve(async (req) => {
  const pf = preflight(req); if (pf) return new Response(null, { headers });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const admin = adminClient();
  const parsed = await req.json().catch(() => ({}));
  const body = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
  const tenantId = typeof body.tenant_id === "string" ? body.tenant_id : "";

  const deps: InstantVinDeps = {
    now: () => new Date().toISOString(),
    inflight,
    log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
    reuse: REUSE_SECRET ? { secret: REUSE_SECRET, ttlSeconds: REUSE_TTL_S } : null,
    referenceLocal: REFERENCE_LOCAL,
    referenceEpa,
    referenceNhtsa,
    referenceRevision,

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
      const [membership, ents] = await Promise.all([
        admin.from("tenant_members").select("tenant_id").eq("user_id", userId).eq("tenant_id", tenantId).not("accepted_at", "is", null).maybeSingle(),
        admin.from("app_entitlements").select("status").eq("tenant_id", tenantId).eq("app_slug", "autolabels").in("status", ["active", "trial"]).limit(1),
      ]);
      if (membership.error || !membership.data) return null;
      return !ents.error && (ents.data || []).length ? { tenantId, via: "member" } : null;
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
      // Both reads at once; the verdict is the same as reading them in turn.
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

    async decode(tid, vin, via): Promise<DecodeOutcome> {
      if (FIXTURES_ON) {
        const payload = INSTANT_VIN_FIXTURES[vin];
        return payload ? { ok: true, payload, fixture: true } : { ok: false, reason: "provider_unsupported", detail: "no_fixture" };
      }
      if (!MC_KEY) return { ok: false, reason: "not_configured" };
      return liveDecode({
        client: admin,
        apiKey: MC_KEY,
        baseUrl: MC_BASE,
        timeoutMs: DECODE_TIMEOUT_MS,
        fetch: (url, init) => fetch(url, init),
        admit: (a) => admitProviderCall(admin, a),
        record: (eventId, status, bodyText, h) => recordProviderCall(admin, eventId, status, bodyText, null, h),
        clock: () => performance.now(),
        requestId: () => crypto.randomUUID(),
      }, tid, vin, via);
    },

    epa: ({ ymm, trim, payload }) => {
      const facts = decodedFactsFrom(payload, { snapshotId: null, decodedAt: null }) as unknown as Record<string, unknown>;
      const p = payload as Record<string, unknown>;
      return lookupEpa({ ymm, trim, mc: { ...facts, powertrain_type: p.powertrain_type, trim } });
    },
    nhtsa: (car) => lookupNhtsaSafety(car),
    renderStaged: async (data, theme) => stageFactorySticker(data, theme, pdfLib as unknown as PdfLibModule),
  };

  const out = await runInstantVin({
    vin: body.vin, entryKind: body.entry_kind, want: body.want, mode: body.mode, reuseToken: body.reuse_token,
  }, deps);
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
