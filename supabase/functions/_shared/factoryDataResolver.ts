// Factory data for one listing, in the owner's order: a usable build sheet
// already saved on this exact listing, then the saved NeoVIN response for the
// same tenant and VIN, then (only when policy admits it) a MarketCheck NeoVIN
// request. Every path ends with the sheet verified on this listing, so a
// sticker is never started on data that did not land. No Deno globals:
// factory-sticker-orchestrate runs it, vitest proves it.
import { structuredSheet } from "./neovinSheet.ts";
import { shouldDecodeVin, MAX_SPEC_ATTEMPTS } from "./factorySticker/lib/sourceData.ts";
import {
  autoFetchDecision, classifyDecodeResponse, decodeErrorCode, isUsableBuildSheet,
  type StepVerdict, type StickerBlockerCode,
} from "./factorySticker/lib/autoGeneration.ts";
import { loadInventoryScope } from "./stickerScope.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

export interface DecodeAnswer { ok: boolean; status: number; data: unknown; rateLimited?: boolean }

export interface ResolveInput {
  tenantId: string;
  vehicleId: string;
  vin: string;
  listing: Record<string, unknown>;
  /** manual: a person with refresh_neovin; auto: the sticker sweep; none: saved data only. */
  mode: "manual" | "auto" | "none";
  /** Calls marketcheck-specs for this listing. Throwing means no answer. */
  fetchDecode: () => Promise<DecodeAnswer>;
  nowMs?: number;
}

export interface ResolveResult {
  sheet: Record<string, unknown> | null;
  mc: Record<string, unknown>;
  source: "listing" | "snapshot" | "provider" | null;
  blocker: { code: StickerBlockerCode; detail: string } | null;
  /** A request reached marketcheck-specs on this run. */
  fetched: boolean;
  /** The vin_decode verdict when a request was made. */
  decodeVerdict: StepVerdict | null;
}

async function reread(admin: Admin, vehicleId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await admin.from("vehicle_listings").select("mc_attributes").eq("id", vehicleId).maybeSingle();
  return error ? null : (((data as { mc_attributes?: Record<string, unknown> } | null)?.mc_attributes || {}) as Record<string, unknown>);
}

export async function resolveFactoryData(admin: Admin, input: ResolveInput): Promise<ResolveResult> {
  const { tenantId, vehicleId, vin, listing } = input;
  const nowMs = input.nowMs ?? Date.now();
  let mc = (listing.mc_attributes || {}) as Record<string, unknown>;
  if (isUsableBuildSheet(mc.build_sheet)) {
    return { sheet: mc.build_sheet as Record<string, unknown>, mc, source: "listing", blocker: null, fetched: false, decodeVerdict: null };
  }

  // The durable copy before any purchase. A build sheet missing from
  // mc_attributes does NOT mean we never decoded this VIN.
  try {
    const { data: snaps } = await admin.from("neovin_snapshots")
      .select("payload, endpoint").eq("tenant_id", tenantId).eq("vin", vin)
      .order("fetched_at", { ascending: false }).limit(3);
    for (const snap of (snaps || []) as Array<{ payload?: Record<string, unknown>; endpoint?: string }>) {
      if (!snap.payload || !String(snap.endpoint || "").includes("/neovin/")) continue;
      const p = snap.payload;
      const rebuilt = structuredSheet((p.build as Record<string, unknown> | undefined) ?? p) ?? structuredSheet(p);
      if (!isUsableBuildSheet(rebuilt)) continue;
      const tier = String(snap.endpoint).includes("include_generic=true") ? "neovin_include_generic" : "neovin_strict";
      const { error: upErr } = await admin.from("vehicle_listings")
        .update({ mc_attributes: { ...mc, build_sheet: { ...rebuilt, request_tier: tier }, specs_source: "neovin" } })
        .eq("id", vehicleId).eq("tenant_id", tenantId);
      const after = upErr ? null : await reread(admin, vehicleId);
      if (after && isUsableBuildSheet(after.build_sheet)) {
        return { sheet: after.build_sheet as Record<string, unknown>, mc: after, source: "snapshot", blocker: null, fetched: false, decodeVerdict: null };
      }
      return {
        sheet: null, mc, source: null, fetched: false, decodeVerdict: null,
        blocker: { code: "persist_failed", detail: `the saved NeoVIN response could not be written to this listing${upErr ? ` (${String(upErr.message ?? upErr)})` : ""}` },
      };
    }
  } catch { /* the paid path below is the fallback, not the other way round */ }

  // May this run buy a decode?
  if (input.mode === "none") {
    return {
      sheet: null, mc, source: null, fetched: false, decodeVerdict: null,
      blocker: { code: "missing_factory_data", detail: "no saved NeoVIN build sheet on this listing yet; the factory-sticker sweep retrieves it under the MarketCheck policy" },
    };
  }
  if (input.mode === "manual") {
    const d = shouldDecodeVin(mc, MAX_SPEC_ATTEMPTS);
    if (!d.decode) {
      return { sheet: null, mc, source: null, fetched: false, decodeVerdict: null, blocker: { code: "missing_factory_data", detail: `attempt_cap_reached: ${d.reason}` } };
    }
  } else {
    const scope = await loadInventoryScope(admin, tenantId, listing);
    if (!scope.primary) {
      return {
        sheet: null, mc, source: null, fetched: false, decodeVerdict: null,
        blocker: { code: "not_primary_inventory", detail: `this listing is ${scope.scope.replace(/_/g, " ")} inventory; automatic decodes are bought for primary inventory only` },
      };
    }
    const d = autoFetchDecision(mc, nowMs, MAX_SPEC_ATTEMPTS);
    if (!d.fetch) {
      const last = String(((mc.specs_last_outcome || {}) as { code?: unknown }).code ?? "");
      const blocker = d.reason === "refusal_cooldown"
        ? { code: decodeErrorCode(last), detail: `waiting out the last refusal (${last || "unknown"}) before asking MarketCheck again` }
        : { code: "missing_factory_data" as StickerBlockerCode, detail: d.reason === "attempt_cap_reached"
          ? `MarketCheck was asked ${MAX_SPEC_ATTEMPTS} times and returned no usable build sheet`
          : "MarketCheck was asked within the last day and returned no usable build sheet" };
      return { sheet: null, mc, source: null, fetched: false, decodeVerdict: null, blocker };
    }
  }

  let verdict: StepVerdict;
  try {
    verdict = classifyDecodeResponse(await input.fetchDecode());
  } catch (e) {
    verdict = { status: "parked", code: "timeout", detail: String((e as Error)?.message || e).slice(0, 200) };
  }
  // A refusal never reached the provider and is not an attempt; everything
  // else counts toward the cap and starts the cooldown.
  const billable = verdict.code === "ok" || verdict.code === "missing_factory_data" || verdict.code === "timeout" || verdict.code === "persist_failed";
  if (billable) {
    try {
      const fresh = (await reread(admin, vehicleId)) ?? mc;
      await admin.from("vehicle_listings").update({
        mc_attributes: {
          ...fresh,
          specs_attempts: (Number(fresh.specs_attempts) || 0) + 1,
          specs_attempted_at: new Date(nowMs).toISOString(),
        },
      }).eq("id", vehicleId).eq("tenant_id", tenantId);
    } catch { /* the cap is the backstop */ }
  }
  // Verified on the listing itself, never on the decoder's word.
  const after = await reread(admin, vehicleId);
  if (after) mc = after;
  if (after && isUsableBuildSheet(after.build_sheet)) {
    return {
      sheet: after.build_sheet as Record<string, unknown>, mc, source: "provider", blocker: null, fetched: true,
      decodeVerdict: verdict.code === "ok" ? verdict : { status: "succeeded", code: "ok", detail: "usable factory build sheet verified on the listing" },
    };
  }
  if (verdict.code === "ok") verdict = { status: "parked", code: "persist_failed", detail: "the decode reported a saved sheet that is not on this listing" };
  return {
    sheet: null, mc, source: null, fetched: true, decodeVerdict: verdict,
    blocker: { code: verdict.code as StickerBlockerCode, detail: verdict.detail },
  };
}
