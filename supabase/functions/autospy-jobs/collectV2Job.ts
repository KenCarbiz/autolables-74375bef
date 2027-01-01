// Explicitly configured V2 collector (pilot watchlist plus any configured
// AUTOSPY_V2_WATCHLIST_IDS). The optional proposed nightly controls remain off
// until separately provisioned and accepted. No activation is performed here.
// Existing V1 collection must be disabled; both on is refused.
import { json } from "../_shared/http.ts";
import { adminClient, isServiceOrCron } from "../_shared/supabase.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { collectionArchitecture, inventoryRateAuthorized, readScopedCollectionConfig, runScopedCollectionV2 } from "./lib/scopedCollectionV2.ts";
import { MC_DEALER_INVENTORY_PATH, type AutospyTransport } from "./lib/provider.ts";
import { authorizeCollectionDispatchV2, readCollectionInvocationV2 } from "./lib/collectionInvocationV2.ts";
import { publishMorningReportAfterCollection } from "./lib/morningReportPublicationV2.ts";
import { canonicalInventoryParams, cycleRequested, ledgerDispatch, productionLedgerReady, ledgerReserve, ledgerSettle } from "./rolloutLedger.ts";

export async function runCollectV2(req: Request): Promise<Response> {
  if (!isServiceOrCron(req)) return json(401, { error: "unauthorized" });
  if (cycleRequested(k => Deno.env.get(k))) return json(200, { skipped: "cycle_architecture_selected" });
  if (collectionArchitecture(k => Deno.env.get(k)) === "conflict") return json(200, { skipped: "collection_architecture_conflict" });
  const configured = readScopedCollectionConfig(k => Deno.env.get(k));
  if (!configured) return json(200, { skipped: "v2_not_authorized_or_configured" });
  let invocation;
  try { invocation = readCollectionInvocationV2(await req.text(), configured.watchlistId); }
  catch { return json(400, { error: "invalid_collection_invocation" }); }
  if (!invocation) return json(400, { error: "invalid_collection_invocation" });
  // A scheduled dispatch authorizes only its own watchlist; a manual run may
  // combine every configured watchlist into shared, deduplicated batches.
  const config = invocation.kind === "scheduled" ? { ...configured, watchlistIds: [invocation.watchlistId] } : configured;
  const key = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
  if (!key) return json(200, { skipped: "provider_not_configured" });
  if (!productionLedgerReady((k) => Deno.env.get(k), key)) return json(200, { skipped: "spend_ledger_not_ready" });
  const now = new Date(), admin = adminClient();
  try {
    const dispatchAllowed = (phase: "begin" | "current") => authorizeCollectionDispatchV2(invocation, config.contractRef, phase,
      async (name, args) => await admin.rpc(name, args));
    if (!await dispatchAllowed("begin")) return json(409, { error: "scheduled_dispatch_unavailable" });
    const { data: l, error } = await admin.from("autospy_v2_license")
      .select("contract_ref,shared_cache_allowed,valid_until,retention_seconds").eq("provider", "marketcheck").maybeSingle();
    if (error || !l || l.contract_ref !== config.contractRef || l.shared_cache_allowed !== true ||
        !(Date.parse(l.valid_until) > now.getTime()) || !Number.isSafeInteger(l.retention_seconds) || l.retention_seconds <= 0) {
      return json(200, { skipped: "license_unavailable" });
    }
    const license = { contractRef: l.contract_ref, sharedStorageAllowed: l.shared_cache_allowed, validUntil: l.valid_until, retentionSeconds: l.retention_seconds };
    // The watchlist's own store sponsors the account reservation.
    const { data: wl } = await admin.from("autospy_watchlists").select("rooftop_id, tenant_id").eq("id", config.watchlistId).maybeSingle();
    const storeId = typeof wl?.rooftop_id === "string" ? wl.rooftop_id : null;
    const tenantId = typeof wl?.tenant_id === "string" ? wl.tenant_id : null;
    const ledgerRpc = async (name: string, args: Record<string, unknown>) => await admin.rpc(name, args);
    const day = now.toISOString().slice(0, 10);
    const ledgerRun = invocation.dispatchId ?? `manual:${day}`;
    const transport: AutospyTransport = {
      async get(path, params) {
        if (path !== MC_DEALER_INVENTORY_PATH || !inventoryRateAuthorized(config, new Date()) || new Date().toISOString().slice(0,10) !== now.toISOString().slice(0,10) || !await dispatchAllowed("current")) {
          return { status: 403, body: null };
        }
        // Scoped sponsor reservation has already succeeded. Require the
        // existing provider policy AND a real account coordinator reservation.
        if (!productionLedgerReady((k) => Deno.env.get(k), key) || !storeId || !tenantId) return { status: 403, body: null };
        const canonical = canonicalInventoryParams(params);
        const url = "https://api.marketcheck.com" + path + "?" + new URLSearchParams(canonical).toString();
        const ticket = await ledgerReserve(ledgerRpc, { day, params: canonical, tenantId, rooftopId: storeId, path, runId: ledgerRun, estimateMicrousd: config.inventoryPageMicrousd });
        if (!ticket) return { status: 403, body: null };
        const gate = await admitProviderCall(admin, { url, caller: "autospy-collect", priority: 4, autospyCompetitor: true, storeId,
          purpose: "autospy_v2_competitor_inventory", estimatedCostUsd: config.inventoryPageMicrousd / 1000000 });
        if (!gate.admitted || gate.eventId == null || !gate.accountRequestId) {
          if (gate.admitted && gate.eventId != null) await recordProviderCall(admin, gate.eventId, null, null, "v2 account reservation unavailable");
          await ledgerSettle(ledgerRpc, ticket, "never_sent");
          return { status: 403, body: null };
        }
        if (!inventoryRateAuthorized(config, new Date())) {
          await recordProviderCall(admin, gate.eventId, null, null, "v2 certified rate expired before transport");
          await ledgerSettle(ledgerRpc, ticket, "never_sent");
          return { status: 403, body: null };
        }
        const dispatchCurrent = await dispatchAllowed("current");
        const beforeFetch = new Date();
        // The authorization RPC may wait for a plan lock. Recheck temporal
        // spending controls after that final await, immediately before fetch.
        if (!dispatchCurrent || !inventoryRateAuthorized(config, beforeFetch) ||
            beforeFetch.toISOString().slice(0, 10) !== now.toISOString().slice(0, 10) ||
            !(Date.parse(license.validUntil) > beforeFetch.getTime()) || !await ledgerDispatch(ledgerRpc, ticket)) {
          await recordProviderCall(admin, gate.eventId, null, null, "v2 dispatch, license, certified rate or spend ledger no longer current");
          await ledgerSettle(ledgerRpc, ticket, "never_sent");
          return { status: 403, body: null };
        }
        try {
          const response = await fetch(url + "&api_key=" + encodeURIComponent(key), {
            signal: AbortSignal.timeout(30000), redirect: "error",
          });
          const raw = await response.text();
          await recordProviderCall(admin, gate.eventId, response.status, raw, null, response.headers);
          await ledgerSettle(ledgerRpc, ticket, response.ok ? "answered" : "no_answer");
          let payload: unknown;
          try { payload = JSON.parse(raw); } catch { return { status: 502, body: null }; }
          return { status: response.status, body: payload };
        } catch {
          await recordProviderCall(admin, gate.eventId, null, null, "v2 transport failed");
          await ledgerSettle(ledgerRpc, ticket, "no_answer");
          return { status: 0, body: null };
        }
      },
    };
    const result = await runScopedCollectionV2(config, {
      rpc: async (name, args) => await admin.rpc(name, args),
      license, now, clock: () => new Date(), newId: () => crypto.randomUUID(), transport,
    });
    // Publication reads the durable current evidence, even when this invocation
    // claimed no new work. It never repeats paid collection on an uncertain result.
    const morningReport = await publishMorningReportAfterCollection(config, {
      getEnv: (key) => Deno.env.get(key), now: () => new Date(),
      rpc: async (name, args, signal) => await admin.rpc(name, args).abortSignal(signal),
    });
    return json(200, { schemaVersion: "autospy/2-collection", watchlistId: invocation.watchlistId,
      dispatchId: invocation.dispatchId, ...result, morningReport });
  } catch {
    // Do not return raw provider payloads, database details or credentials.
    return json(503, { error: "v2_collection_unavailable" });
  }
}
