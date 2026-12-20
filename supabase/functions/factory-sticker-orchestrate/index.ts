// ─────────────────────────────────────────────────────────────────────
// factory-sticker-orchestrate — the Factory Window Sticker lifecycle
// engine. Composable server-side operations behind one entry point:
//
//   orchestrate     — load saved data → normalize → reconcile → render →
//                     QA → file → (auto-)publish. Fired from ingest and
//                     resync; idempotent on the generation fingerprint.
//   regenerate      — forced re-run (manager roles), including reingest
//                     out of FAILED_PERMANENT / ARCHIVED.
//   approve_publish — manager approves a review-required sticker.
//   unpublish       — manager pulls a published sticker back to review.
//
// Hard rules:
//   * This function performs NO provider HTTP calls. Everything renders
//     from data already SAVED on vehicle_listings (mc_attributes /
//     build_sheet / epa_economy) and dealer_profiles.settings. Provider
//     pulls belong to marketcheck-specs; the raw capture belongs to
//     neovin_snapshots.
//   * Rendering goes through ONE interface (_shared/factorySticker/
//     render.ts). Until the renderer lands it throws "renderer_pending",
//     which parks the record READY_TO_GENERATE — not a failure.
//   * Fire-and-forget from ingest: failures are isolated into
//     factory_sticker_records (bounded to 3 retryable attempts) and
//     never propagate back into the inventory pipeline.
// ─────────────────────────────────────────────────────────────────────

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { constantTimeEquals } from "../_shared/functionAuth.ts";
import { normalizeForSticker } from "./normalize.ts";
import {
  renderFactorySticker, FACTORY_STICKER_RENDERER_VERSION,
  type FactoryStickerRenderResult,
  selectOemTemplate, validateTemplateOverride,
  listCompatibleTemplates,
  REFERENCE_VARIANT_REGISTRY_VERSION, DISCLOSURE_VERSION,
} from "../_shared/factorySticker/render.ts";
import { parseYmm } from "../_shared/factorySticker/lib/ymm.ts";
import { canonicalPassportUrl as passportUrlFor } from "../_shared/factorySticker/lib/reproduction.ts";
import { AUTO_PUBLISH_POLICY_VERSION } from "../_shared/factorySticker/lib/autoPublish.ts";
import { describeMsrpReasons } from "../_shared/factorySticker/lib/pricing.ts";
import {
  planGeneration, assessRenderedSticker, generationFingerprintPayload, sourceCaptureUnconfirmed, sourceProvenanceOf,
  staleSheetReasons,
} from "../_shared/factorySticker/lib/generationPlan.ts";
import { NEOVIN_PARSER_VERSION } from "../_shared/neovinExtract.ts";
import { REGENERATION_REASONS as REGENERATION_REASON_CODES } from "../_shared/factorySticker/lib/regenerationReason.ts";
import { planDocumentFiling, recordStatusFor } from "../_shared/factorySticker/lib/documentFiling.ts";
import {
  clampRefreshLimit, selectPublishedRefreshWorklist, SETTLED_REFRESH_STATUSES,
  type RefreshListingRow, type RefreshRecordRow,
} from "../_shared/factorySticker/lib/publishedRefresh.ts";
import { recordSourcePayload, refreshVehicleTruth } from "./truth.ts";
import {
  AUTOMATIC_REASONS, blockerText, stickerOutcome, type StickerBlockerCode, type StepVerdict,
} from "../_shared/factorySticker/lib/autoGeneration.ts";
import { approvedTemplateRoute, templateBlocker } from "../_shared/factorySticker/lib/render/contract.ts";
import { resolveMarketpassBranding } from "../_shared/factorySticker/lib/render/marketpassBranding/resolve.ts";
import { resolveFactoryData } from "../_shared/factoryDataResolver.ts";
import { enrichEpaRecord, epaEnrichmentDue, epaLookupDue, lookupEpa, verifiedEpaRecord } from "../_shared/epaLookup.ts";
import { lookupNhtsaSafety, nhtsaLookupDue } from "../_shared/nhtsaSafety.ts";
import {
  countByStickerStatus, parseTruthRefreshMode, selectTruthRefreshWorklist,
  TRUTH_REFRESH_MIN_AGE_MS,
  type TruthRefreshCandidate, type TruthRefreshMode,
} from "../_shared/factorySticker/lib/vehicleTruth/refreshPolicy.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const BUCKET = "vehicle-docs";
const TEMPLATE_VERSION = "1.0.0";
const MAX_RETRYABLE_ATTEMPTS = 3;

// ── Nightly sweep policy ─────────────────────────────────────────────
// Statuses whose record is unfinished work: the pipeline stopped short of a
// filed, decided document and would move forward the moment the missing data
// or the renderer arrives.
const SWEEP_RETRYABLE_STATUSES = new Set(["PENDING_DATA", "FAILED_RETRYABLE", "READY_TO_GENERATE"]);
// Mid-pipeline statuses. A function timeout or a killed invocation between
// NORMALIZING and the final write leaves the record parked in one of these
// with no document, reading "Generating..." and "Needs review" forever: they
// were in neither the retryable set nor the never-rerun set, so the sweep
// filtered them out and nothing else ever looked at them. Only rescued once
// the row has genuinely gone stale, so a live run is never re-entered.
const SWEEP_INFLIGHT_STATUSES = new Set(["NORMALIZING", "VALIDATING", "GENERATING", "RUNNING_QA"]);
const SWEEP_INFLIGHT_STALE_MS = 15 * 60_000;
// Statuses a sweep must never touch. PUBLISHED / APPROVED / SUPERSEDED are
// settled documents — regenerating one behind the dealer's back can replace
// what a customer is already looking at. FAILED_PERMANENT and ARCHIVED only
// re-enter through an explicitly forced regeneration.
//
// This set bounds STICKER GENERATION only. It must never be consulted by the
// truth refresh: truth belongs to the vehicle, a sticker is one downstream
// consumer of it, and letting a settled document decide whether the vehicle
// may re-resolve is what froze Vehicle Truth at publication. See
// vehicleTruth/refreshPolicy.ts for the other half of that separation.
const SWEEP_NEVER_RERUN_STATUSES = new Set([
  "PUBLISHED", "APPROVED", "SUPERSEDED", "ARCHIVED", "FAILED_PERMANENT",
]);
// Cross-tenant sweeps: the nightly cron has no tenant to name.
const ALL_TENANT_SWEEP_ACTIONS = new Set(["orchestrate_sweep", "refresh_truth_sweep"]);
const SWEEP_LOCK_KEY = "factory_sticker_sweep";
// Just over the 90s budget: a worker the runtime stops early never releases
// the lock, and a 300s TTL then refused the next cron tick five minutes later.
const SWEEP_LOCK_TTL_SECONDS = 120;
const SWEEP_BUDGET_MS = 90_000;
const SWEEP_MAX_ROWS = 2000;
const PER_CAR_TIMEOUT_MS = 60_000;
const REFRESH_BUDGET_MS = 75_000;
const REFRESH_LOCK_TTL_SECONDS = 150;

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

// Regeneration is always a recorded decision. "other" additionally demands a
// written explanation so the version history never says only "regenerated".
const REGENERATION_REASONS: ReadonlySet<string> = new Set<string>(REGENERATION_REASON_CODES);

// Decision authority mirrors generate-vehicle-forms MANAGER_ROLES.
const MANAGER_ROLES = new Set([
  "owner", "general_manager", "gsm", "admin", "manager",
  "sales_manager", "used_car_manager", "inventory_manager",
]);

// Granular window-sticker authority, mirroring
// src/lib/permissions/windowStickerPermissions.ts. The UI hides what a
// role cannot do; this table is what actually enforces it. Requesting a
// regeneration is deliberately separated from authorizing a billable
// provider pull and from publishing to the customer passport.
const VIEWER_PERMS = ["view", "download"];
const REQUESTER_PERMS = [...VIEWER_PERMS, "view_history", "regenerate"];
const OPERATOR_PERMS = [
  ...REQUESTER_PERMS, "create", "edit_permitted_fields", "refresh_neovin",
  "approve", "publish", "unpublish", "restore_version",
];
const FULL_PERMS = [...OPERATOR_PERMS, "override_source_data"];

const STICKER_ROLE_PERMS: Record<string, string[]> = {
  owner: FULL_PERMS, admin: FULL_PERMS, general_manager: FULL_PERMS, gsm: FULL_PERMS,
  manager: OPERATOR_PERMS, used_car_manager: OPERATOR_PERMS, inventory_manager: OPERATOR_PERMS,
  sales_manager: REQUESTER_PERMS,
  salesperson: VIEWER_PERMS, finance: VIEWER_PERMS, office: VIEWER_PERMS,
  compliance: [...VIEWER_PERMS, "view_history"], biller: VIEWER_PERMS, readonly: VIEWER_PERMS,
  service_manager: VIEWER_PERMS, service_advisor: VIEWER_PERMS,
  detail: [], third_party_vendor: [],
};

async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// deno-lint-ignore no-explicit-any
type Admin = any;

/**
 * Effective MarketPASS Branding design for one vehicle: its rooftop's choice,
 * else the dealer group's, else the platform default. A read failure (for
 * example before the settings table exists) keeps every template's own panel
 * rather than guessing. select("*") so the read works before and after the
 * store_id column is added.
 */
async function effectiveMarketpassBranding(admin: Admin, tenantId: string, storeId: string | null): Promise<string | null> {
  const { data, error } = await admin.from("marketpass_branding_settings")
    .select("*")
    .or(`tenant_id.eq.${tenantId},tenant_id.is.null`);
  if (error || !Array.isArray(data)) return null;
  return resolveMarketpassBranding(data, tenantId, storeId).variantId;
}

async function audit(admin: Admin, tenantId: string, action: string, recordId: string, details: Record<string, unknown>) {
  try {
    await admin.from("audit_log").insert({
      action, entity_type: "factory_sticker_record", entity_id: recordId,
      store_id: tenantId, details,
    });
  } catch { /* audit must never break the pipeline */ }
}

// Guard-tolerant record write: the SQL transition guard may reject a status
// One verdict per step in the per-VIN intake ledger, the record staff read
// to see why a sticker is pending. Best-effort: the trace never fails a run.
async function ledger(
  admin: Admin, tenantId: string, vin: string, step: "vin_decode" | "factory_sticker",
  v: StepVerdict, vehicleId: string, detail: Record<string, unknown> = {},
) {
  if (v.status === "skipped") return;
  try {
    await admin.rpc("record_ingest_step", {
      p_tenant_id: tenantId, p_vin: vin, p_step: step, p_status: v.status,
      p_reason: (v.code === "ok" ? v.detail : blockerText(v.code, v.detail)).slice(0, 1000),
      p_vehicle_id: vehicleId, p_detail: { code: v.code, ...detail },
    });
  } catch { /* best-effort */ }
}

// move (terminal states). Retry without generation_status so the rest of the
// patch (fingerprint, QA statuses, error text) is never lost to the guard.
async function setRecord(admin: Admin, recordId: string, patch: Record<string, unknown>) {
  const body = { ...patch, updated_at: new Date().toISOString() };
  const { error } = await admin.from("factory_sticker_records").update(body).eq("id", recordId);
  if (error && "generation_status" in patch) {
    console.error("setRecord rejected", recordId, error.message);
    const { generation_status: _drop, ...rest } = body as Record<string, unknown>;
    if (Object.keys(rest).length > 1) {
      await admin.from("factory_sticker_records").update(rest).eq("id", recordId);
    }
  } else if (error) {
    console.error("setRecord failed", recordId, error.message);
  }
}

interface RecordRow {
  id: string; tenant_id: string; vehicle_id: string; vin: string;
  generation_status: string; generation_fingerprint: string | null;
  current_document_id: string | null; attempt_count: number;
  qa_metadata: Record<string, unknown> | null;
}

async function loadOrCreateRecord(admin: Admin, tenantId: string, vehicleId: string, vin: string): Promise<{ record: RecordRow | null; created: boolean }> {
  const { data: existing } = await admin.from("factory_sticker_records")
    .select("*").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
  if (existing) return { record: existing as RecordRow, created: false };
  // insert-then-reselect: a concurrent orchestrate may win the unique key race
  await admin.from("factory_sticker_records").upsert(
    { tenant_id: tenantId, vehicle_id: vehicleId, vin, generation_status: "PENDING_DATA" },
    { onConflict: "tenant_id,vehicle_id", ignoreDuplicates: true },
  );
  const { data: row } = await admin.from("factory_sticker_records")
    .select("*").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
  return { record: (row as RecordRow) ?? null, created: true };
}

// fileForm-style filing (generate-vehicle-forms precedent): one mutable
// draft/pending row per (tenant, vehicle, type) overwritten in place; a
// locked row byte-identical → URL refresh; locked + changed → new immutable
// version + supersede.
async function fileStickerDocument(
  admin: Admin, tenantId: string, vehicleId: string, vin: string,
  pdfBytes: Uint8Array, previewSvg: string, snapExtra: Record<string, unknown>,
  publish: boolean, profileFamily: string, preservePublished = true,
): Promise<{ documentId: string | null; version: number; pdfUrl: string; previewUrl: string | null; supersededPublished: boolean }> {
  const hash = await sha256Hex(pdfBytes);

  const { data: all } = await admin.from("generated_documents")
    .select("id, version, document_status, data_snapshot")
    .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).eq("document_type", "factory_sticker")
    .order("version", { ascending: false });
  const rows = ((all || []) as { id: string; version: number; document_status: string; data_snapshot: Record<string, unknown> | null }[])
    .map((r) => ({
      id: r.id, version: r.version, document_status: r.document_status,
      content_hash: (r.data_snapshot as { content_hash?: string } | null)?.content_hash ?? null,
    }));
  const plan = planDocumentFiling(rows, hash, publish, preservePublished);
  const version = plan.version;

  const dir = `${tenantId}/vehicles/${vehicleId}/factory-stickers/v${version}`;
  const pdfPath = `${dir}/sticker.pdf`;
  const svgPath = `${dir}/preview.svg`;

  const { error: upErr } = await admin.storage.from(BUCKET)
    .upload(pdfPath, pdfBytes, { contentType: "application/pdf", upsert: true });
  if (upErr) throw new Error(`storage upload failed (${BUCKET}/${pdfPath}): ${upErr.message}`);
  let previewUrl: string | null = null;
  try {
    await admin.storage.from(BUCKET)
      .upload(svgPath, new TextEncoder().encode(previewSvg), { contentType: "image/svg+xml", upsert: true });
    const { data: sp } = await admin.storage.from(BUCKET).createSignedUrl(svgPath, 60 * 60 * 24 * 7);
    previewUrl = sp?.signedUrl || null;
  } catch { /* preview is best-effort; the PDF is the artifact of record */ }
  const { data: signed, error: signErr } = await admin.storage.from(BUCKET).createSignedUrl(pdfPath, 60 * 60 * 24 * 7);
  if (signErr || !signed?.signedUrl) throw new Error(`signed url failed (${BUCKET}/${pdfPath}): ${signErr?.message || "no url returned"}`);
  const url = signed.signedUrl as string;

  try {
    await admin.from("signed_document_archive").upsert({
      tenant_id: tenantId, doc_type: "factory_sticker", entity_id: vehicleId, vin,
      storage_path: pdfPath, storage_bucket: BUCKET, content_hash: hash, byte_size: pdfBytes.length,
    }, { onConflict: "tenant_id,doc_type,entity_id,content_hash", ignoreDuplicates: true });
  } catch { /* archive best-effort */ }

  const targetStatus = plan.targetStatus;
  const snap = {
    source: "factory-sticker-orchestrate", storage_path: pdfPath, storage_bucket: BUCKET,
    preview_path: svgPath, content_hash: hash, ...snapExtra,
  };

  if (plan.action === "update_in_place") {
    await admin.from("generated_documents").update({
      online_url: url, pdf_url: url, png_url: previewUrl, data_snapshot: snap,
      document_status: targetStatus, updated_at: new Date().toISOString(),
      ...(publish ? { published_at: new Date().toISOString() } : {}),
    }).eq("id", plan.documentId);
    if (plan.supersedeIds.length) {
      await admin.from("generated_documents")
        .update({ document_status: "superseded", superseded_by: plan.documentId, updated_at: new Date().toISOString() })
        .in("id", plan.supersedeIds);
    }
    await recordAssets(admin, tenantId, vehicleId, plan.documentId, version, pdfPath, svgPath, BUCKET, hash, pdfBytes.length);
    return { documentId: plan.documentId, version, pdfUrl: url, previewUrl, supersededPublished: false };
  }

  if (plan.action === "reuse_identical") {
    await admin.from("generated_documents").update({ online_url: url, pdf_url: url, png_url: previewUrl, updated_at: new Date().toISOString() }).eq("id", plan.documentId);
    await recordAssets(admin, tenantId, vehicleId, plan.documentId, version, pdfPath, svgPath, BUCKET, hash, pdfBytes.length);
    return { documentId: plan.documentId, version, pdfUrl: url, previewUrl, supersededPublished: false };
  }

  const { data: inserted, error: insErr } = await admin.from("generated_documents").insert({
    tenant_id: tenantId, vehicle_id: vehicleId, template_id: profileFamily,
    document_type: "factory_sticker", document_status: targetStatus, version,
    template_version: 1, online_url: url, pdf_url: url, png_url: previewUrl, data_snapshot: snap,
    ...(publish ? { published_at: new Date().toISOString() } : {}),
  }).select("id").maybeSingle();
  if (insErr) throw new Error(`generated_documents insert failed: ${insErr.message}`);
  const newId = (inserted as { id?: string } | null)?.id ?? null;
  if (newId && plan.supersedeIds.length) {
    await admin.from("generated_documents")
      .update({ document_status: "superseded", superseded_by: newId, updated_at: new Date().toISOString() })
      .in("id", plan.supersedeIds);
  }
  await recordAssets(admin, tenantId, vehicleId, newId, version, pdfPath, svgPath, BUCKET, hash, pdfBytes.length);
  return {
    documentId: newId, version, pdfUrl: url, previewUrl,
    supersededPublished: plan.supersededPublished,
  };
}

// The durable address of every filed asset. Signed URLs expire; these
// coordinates do not, so a published document keeps working long after
// the URL that was minted alongside it has died.
async function recordAssets(
  admin: Admin, tenantId: string, vehicleId: string, documentId: string | null,
  version: number, pdfPath: string, previewPath: string, bucket: string,
  checksum: string, byteSize: number,
): Promise<void> {
  if (!documentId) return;
  try {
    await admin.from("document_assets").upsert([
      {
        tenant_id: tenantId, vehicle_id: vehicleId, document_id: documentId,
        document_type: "factory_sticker", document_version: version,
        asset_type: "pdf", storage_bucket: bucket, storage_path: pdfPath,
        mime_type: "application/pdf", checksum, byte_size: byteSize,
        updated_at: new Date().toISOString(),
      },
      {
        tenant_id: tenantId, vehicle_id: vehicleId, document_id: documentId,
        document_type: "factory_sticker", document_version: version,
        asset_type: "thumbnail", storage_bucket: bucket, storage_path: previewPath,
        mime_type: "image/svg+xml", checksum, byte_size: null,
        updated_at: new Date().toISOString(),
      },
    ], { onConflict: "document_id,asset_type" });
  } catch (e) {
    // Asset bookkeeping must never fail a filed document; the backfill
    // in the migration and the next regeneration both repair it.
    console.error("document_assets upsert failed", String((e as Error)?.message || e));
  }
}


// Year + make from the trusted vehicle record, for the case where the
// pipeline has not normalized yet. The listing's own year/make/model come
// from the structured inventory feed, not from dealer prose, so they are a
// legitimate selector — and without this the studio can only ever offer the
// neutral template on a vehicle whose build sheet has not arrived.
async function identityFromListing(
  admin: Admin, tenantId: string, vehicleId: string,
): Promise<{ make: string | null; year: number | null }> {
  const { data } = await admin.from("vehicle_listings")
    .select("ymm, mc_attributes").eq("tenant_id", tenantId).eq("id", vehicleId).maybeSingle();
  const row = (data || {}) as { ymm?: string | null; mc_attributes?: Record<string, unknown> | null };
  const mc = (row.mc_attributes || {}) as Record<string, unknown>;
  const mcMake = typeof mc.make === "string" ? mc.make : null;
  const mcYear = Number(mc.year);
  const parsed = parseYmm(row.ymm);
  const year = Number(parsed.year);
  return {
    make: mcMake || parsed.make || null,
    year: Number.isFinite(mcYear) && mcYear > 1900
      ? mcYear
      : (Number.isFinite(year) && year > 1900 ? year : null),
  };
}

// ── The pipeline for a single vehicle ────────────────────────────────
async function orchestrateVehicle(
  admin: Admin, req: Request, tenantId: string, vehicleId: string,
  opts: {
    force?: boolean; reason?: string;
    /** Permission-gated: retrieve provider data when none is saved. */
    allowSourceFetch?: boolean;
    /**
     * Automatic (service or cron) run for primary inventory: may ask
     * MarketCheck for a missing build sheet, under every existing policy
     * gate plus the cooldowns in autoGeneration.ts. Never set for a person.
     */
    autoFetch?: boolean;
    regeneration?: {
      reasonCode: string; reasonNotes: string | null;
      dataSource: "reuse" | "refresh"; userId: string | null;
    };
  } = {},
): Promise<Record<string, unknown>> {
  const { data: listing } = await admin.from("vehicle_listings").select("*").eq("id", vehicleId).maybeSingle();
  if (!listing) return { vehicle_id: vehicleId, skipped: "listing_not_found" };
  // A NULL-tenant listing must never be adopted by whoever asks first.
  if (listing.tenant_id !== tenantId) return { vehicle_id: vehicleId, skipped: "tenant_mismatch" };

  const vin = String(listing.vin || "").toUpperCase().trim();
  const { record } = await loadOrCreateRecord(admin, tenantId, vehicleId, vin);
  if (!record) return { vehicle_id: vehicleId, skipped: "record_not_initialized" };

  if (listing.status === "archived") {
    // The SQL trigger normally handles this; belt-and-suspenders for records
    // orchestrated after an archive raced past it.
    if (!["ARCHIVED", "SUPERSEDED"].includes(record.generation_status)) {
      await setRecord(admin, record.id, { generation_status: "ARCHIVED" });
    }
    return { vehicle_id: vehicleId, record_id: record.id, skipped: "archived" };
  }

  // Terminal-state handling: SUPERSEDED never re-runs; FAILED_PERMANENT and
  // ARCHIVED only re-enter via an explicit force (the guard allows exactly
  // the → PENDING_DATA edge).
  if (record.generation_status === "SUPERSEDED") {
    return { vehicle_id: vehicleId, record_id: record.id, skipped: "superseded" };
  }
  // A vehicle back in stock re-enters the pipeline. The archive trigger
  // parked its record when it left; nothing ever revived it, so a car that
  // came back (or was promoted into primary inventory) never got a sticker.
  if (record.generation_status === "ARCHIVED" && !listing.archived_at) {
    await setRecord(admin, record.id, {
      generation_status: "PENDING_DATA", attempt_count: 0, last_error: null,
      review_required: false, review_reason: null,
    });
    await audit(admin, tenantId, "factory_sticker.revived", record.id, { vin, reason: opts.reason || "ingest" });
    record.generation_status = "PENDING_DATA";
    record.attempt_count = 0;
  }
  if (["FAILED_PERMANENT", "ARCHIVED"].includes(record.generation_status)) {
    if (!opts.force) return { vehicle_id: vehicleId, record_id: record.id, skipped: record.generation_status.toLowerCase() };
    await setRecord(admin, record.id, {
      generation_status: "PENDING_DATA", attempt_count: 0, last_error: null,
      review_required: false, review_reason: null,
    });
    record.attempt_count = 0;
  }
  if (record.generation_status === "FAILED_RETRYABLE" && record.attempt_count >= MAX_RETRYABLE_ATTEMPTS && !opts.force) {
    await setRecord(admin, record.id, {
      generation_status: "FAILED_PERMANENT",
      review_required: true, review_reason: "retry_budget_exhausted",
    });
    return { vehicle_id: vehicleId, record_id: record.id, skipped: "retry_budget_exhausted" };
  }

  await audit(admin, tenantId, "factory_sticker.ingest_triggered", record.id,
    { vin, reason: opts.reason || "ingest", force: !!opts.force });

  // ── VIN validation: a bad or drifted VIN is deterministic — it would fail
  // identically on every retry, so it is FAILED_PERMANENT, not retryable.
  if (!VIN_RE.test(vin) || (record.vin && record.vin.toUpperCase() !== vin)) {
    const reason = !VIN_RE.test(vin)
      ? `invalid_vin: listing VIN ${JSON.stringify(vin)} is not a valid 17-character VIN`
      : `vin_mismatch: record VIN ${record.vin} does not match listing VIN ${vin}`;
    await setRecord(admin, record.id, {
      generation_status: "FAILED_PERMANENT",
      review_required: true, review_reason: reason, last_error: reason,
    });
    await audit(admin, tenantId, "factory_sticker.review_required", record.id, { vin, reason });
    return { vehicle_id: vehicleId, record_id: record.id, status: "FAILED_PERMANENT", error: reason };
  }

  try {
    // ── Load SAVED data. The nightly path never calls a provider; an
    // operator pressing Generate on a vehicle that has no build sheet is
    // the one case where fetching is the only way forward, and that is an
    // explicit, permissioned, audited request rather than an implicit one.
    // Factory data, in order: saved on this listing, saved NeoVIN response,
    // then MarketCheck under policy (factoryDataResolver.ts).
    const resolved = await resolveFactoryData(admin, {
      tenantId, vehicleId, vin, listing,
      mode: opts.allowSourceFetch ? "manual" : opts.autoFetch ? "auto" : "none",
      fetchDecode: async () => {
        await setRecord(admin, record.id, { generation_status: "PENDING_DATA", last_error: null });
        await audit(admin, tenantId, "factory_sticker.source_fetch_requested", record.id,
          { vin, reason: "no_build_sheet", automatic: !opts.allowSourceFetch, user_id: opts.regeneration?.userId ?? null });
        const res = await fetch(`${SUPABASE_URL}/functions/v1/marketcheck-specs`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}` },
          body: JSON.stringify({ vin, tenant_id: tenantId, vehicle_id: vehicleId, reuse_saved: !opts.allowSourceFetch }),
          // NeoVIN is asked strictly and then generically, 30s each.
          signal: AbortSignal.timeout(70_000),
        });
        return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})), rateLimited: res.status === 429 };
      },
    });
    const mc = resolved.mc;
    const sheet = resolved.sheet;
    const blocker = resolved.blocker;
    const sourceFetchAttempted = resolved.fetched;
    listing.mc_attributes = mc;
    if (resolved.source === "snapshot") {
      await audit(admin, tenantId, "factory_sticker.source_rehydrated", record.id, { vin, from: "neovin_snapshots" });
    }
    if (resolved.decodeVerdict) {
      await audit(admin, tenantId, "factory_sticker.source_fetch_completed", record.id,
        { vin, ok: resolved.decodeVerdict.code === "ok", code: resolved.decodeVerdict.code, detail: resolved.decodeVerdict.detail });
      await ledger(admin, tenantId, vin, "vin_decode", resolved.decodeVerdict, vehicleId);
    }

    if (!sheet) {
      const b = blocker ?? { code: "missing_factory_data" as StickerBlockerCode, detail: "no usable build sheet" };
      // NOT review_required: nothing was produced to review, and a human
      // cannot make the provider answer. The reason names the blocker.
      await setRecord(admin, record.id, {
        generation_status: "PENDING_DATA",
        last_error: blockerText(b.code, b.detail),
        review_required: false, review_reason: null,
      });
      return {
        vehicle_id: vehicleId, record_id: record.id, status: "PENDING_DATA", skipped: "no_build_sheet",
        blocker_code: b.code, blocker_detail: b.detail, source_fetch_attempted: sourceFetchAttempted,
      };
    }

    // ── EPA fuel economy. Every factory sticker carries the EPA figures, and
    // the template choice needs the EPA fuel type, so a car without a verified
    // record is looked up here (fueleconomy.gov: public, no key, no cost)
    // using the decoded engine, drive and fuel facts. A miss leaves the
    // stored row alone and names the refusal; it is retried after a day or
    // as soon as a new decode lands.
    if (epaLookupDue(listing, sourceFetchAttempted ? new Date().toISOString() : null)) {
      const epa = await lookupEpa({ ymm: listing.ymm ?? null, trim: listing.trim ?? null, mc });
      const checkedAt = new Date().toISOString();
      if ("error" in epa) {
        // A definite refusal clears a record the current matcher no longer
        // stands behind (as epa-fuel-economy does), so a variant it now calls
        // ambiguous is held instead of printing the old pick. A network
        // failure keeps the stored row.
        const clear = epa.error !== "timeout_or_network" && !!listing.epa_economy
          && !verifiedEpaRecord(listing.epa_economy as Record<string, unknown>);
        await admin.from("vehicle_listings")
          .update(clear ? { epa_economy: null, epa_checked_at: checkedAt } : { epa_checked_at: checkedAt }).eq("id", vehicleId);
        if (clear) listing.epa_economy = null;
        listing.epa_checked_at = checkedAt;
        await audit(admin, tenantId, "factory_sticker.epa_unavailable", record.id, { vin, reason: epa.error });
      } else {
        await admin.from("vehicle_listings").update({ epa_economy: epa, epa_checked_at: epa.checkedAt }).eq("id", vehicleId);
        listing.epa_economy = epa;
        listing.epa_checked_at = epa.checkedAt;
        await audit(admin, tenantId, "factory_sticker.epa_matched", record.id,
          { vin, combined: epa.combined, fuel_type: epa.fuelType, matched: epa.matchedOption });
      }
    }

    // A record matched before the emissions enrichment gains its smog rating
    // and 5-year comparison from two reads by EPA id (no re-match).
    if (epaEnrichmentDue(listing.epa_economy)) {
      const enriched = await enrichEpaRecord(listing.epa_economy as { vehicleId: number });
      const { error: epaSaveErr } = await admin.from("vehicle_listings").update({ epa_economy: enriched }).eq("id", vehicleId);
      listing.epa_economy = enriched;
      await audit(admin, tenantId, "factory_sticker.epa_enriched", record.id,
        { vin, smog_status: enriched.smogStatus, saved: !epaSaveErr });
    }

    // ── NHTSA 5-Star Safety Ratings (api.nhtsa.gov: public, no key). Seat
    // values print only for a proven tested configuration (nhtsaSafety.ts).
    // The result is used for this render even when the cache column is not
    // yet in the database; the save error is recorded, not fatal.
    if (nhtsaLookupDue(listing.nhtsa_safety)) {
      const parts = String(listing.ymm || "").trim().split(/\s+/);
      const safety = await lookupNhtsaSafety({
        year: parts[0] || "", make: parts[1] || "", model: parts.slice(2).join(" "),
        drive: String(mc.drivetrain ?? mc.drive_type ?? "") || null,
      });
      const { error: nhtsaSaveErr } = await admin.from("vehicle_listings").update({ nhtsa_safety: safety }).eq("id", vehicleId);
      listing.nhtsa_safety = safety;
      await audit(admin, tenantId, "factory_sticker.nhtsa_" + safety.status, record.id,
        { vin, evidence: safety.matchEvidence, vehicle_ids: safety.vehicleIds, saved: !nhtsaSaveErr });
    }

    // ── Shared truth snapshot ────────────────────────────────────────
    // Resolved BEFORE the sticker is normalized, so the sticker, the
    // description and the Passport all describe the same vehicle rather
    // than each re-deriving it from the same blob. A vehicle that has not
    // materially changed reuses its current snapshot and costs nothing.
    let truth: Awaited<ReturnType<typeof refreshVehicleTruth>> | null = null;
    try {
      const sourceKind = String(mc.specs_source || "") === "neovin" ? "neovin" : "marketcheck";
      const sourceRecordId = await recordSourcePayload(admin, {
        tenantId, vehicleId, vin,
        sourceKind,
        sourceName: sourceKind === "neovin" ? "neovin_build_sheet" : "marketcheck_listing",
        payload: mc,
        billable: !!opts.allowSourceFetch,
        requestReason: opts.reason || "ingest",
      });
      truth = await refreshVehicleTruth(admin, tenantId, listing, {
        sourceRecordIds: sourceRecordId ? { [sourceKind]: sourceRecordId } : {},
      });
      if (truth.created) {
        await audit(admin, tenantId, "vehicle_truth.snapshot_recorded", record.id, {
          vin, version: truth.version, reason: truth.reason,
          affected_families: truth.affected_families,
        });
      }
    } catch (e) {
      // The truth layer informs generation; it does not gate it. A failure
      // here must not stop a dealer getting a sticker off data we already
      // hold, so it is recorded and the pipeline continues.
      await audit(admin, tenantId, "vehicle_truth.snapshot_failed", record.id,
        { vin, error: String((e as Error)?.message || e).slice(0, 300) });
    }

    const { data: prof } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", tenantId).maybeSingle();
    const dealerSettings = (prof?.settings || {}) as Record<string, unknown>;

    // ── Normalize
    await setRecord(admin, record.id, { generation_status: "NORMALIZING" });
    const slug = String(listing.slug || "").trim();
    const canonicalPassportUrl = slug ? passportUrlFor(slug) : null;

    const condRaw = String(listing.condition || "used").toLowerCase();
    const title = condRaw === "new"
      ? "Factory Window Sticker — Configuration & MSRP"
      : "Original Factory Build & MSRP Record";

    const normalized = normalizeForSticker(listing, dealerSettings, canonicalPassportUrl || "", title);
    // MarketPASS Branding: the rooftop's choice, else the dealer group's, else
    // the system default. Set only when a catalog design is in force, so a
    // sticker without one keeps its existing fingerprint and is not regenerated.
    const listingStore = String(listing.owning_store_id || listing.store_id || "").trim() || null;
    const brandingVariant = await effectiveMarketpassBranding(admin, tenantId, listingStore);
    if (brandingVariant) {
      normalized.data.marketpassBranding = {
        variantId: brandingVariant,
        dealerName: String(dealerSettings.dealer_name || "").trim() || null,
      };
    }
    await audit(admin, tenantId, "factory_sticker.normalized", record.id,
      { vin, confidence: normalized.confidence, missing: normalized.missing });

    // ── Eligibility, template selection, override gate and MSRP
    // reconciliation: one pure plan (_shared/factorySticker/lib/
    // generationPlan.ts) so the same code is run by the acceptance harness.
    // Used and CPO inventory stays in the Used Car Sticker workflow unless the
    // dealership explicitly enabled reproductions. An ineligible vehicle is
    // parked, never rendered — a document that should not exist is not a
    // failure to retry.
    const stickerSettings = (dealerSettings.factory_sticker || {}) as Record<string, unknown>;
    const storedOverride = (record.qa_metadata?.template_override || null) as
      { template_key?: string; layout_family?: string; theme_version?: string; reason?: string } | null;
    const genPlan = planGeneration({
      vin,
      condition: condRaw,
      corroboratingCondition: typeof (mc as Record<string, unknown>).condition === "string"
        ? String((mc as Record<string, unknown>).condition) : null,
      corroboratingMake: typeof (mc as Record<string, unknown>).make === "string"
        ? String((mc as Record<string, unknown>).make) : null,
      manufacturer: typeof sheet.manufacturer === "string" ? sheet.manufacturer : null,
      stickerSettings, dealerSettings, normalized,
      templateVersion: TEMPLATE_VERSION, storedOverride,
    });
    if (genPlan.kind === "ineligible") {
      const eligibility = genPlan.eligibility;
      await setRecord(admin, record.id, {
        generation_status: "REVIEW_REQUIRED",
        review_required: true,
        review_reason: `${eligibility.status}: ${eligibility.reasons.join("; ") || "not eligible"}`,
        last_error: null,
        qa_metadata: {
          ...(record.qa_metadata || {}),
          eligibility: {
            status: eligibility.status,
            condition_class: eligibility.conditionClass,
            blocker_code: eligibility.blockerCode,
            reasons: eligibility.reasons,
          },
        },
      });
      await audit(admin, tenantId, "factory_sticker.ineligible", record.id,
        { vin, status: eligibility.status, blocker: eligibility.blockerCode, reasons: eligibility.reasons });
      return {
        vehicle_id: vehicleId, record_id: record.id, status: "REVIEW_REQUIRED",
        eligibility: eligibility.status, blocker: eligibility.blockerCode,
        reasons: eligibility.reasons,
        blocker_code: "not_eligible", blocker_detail: `${eligibility.status}: ${eligibility.reasons.join("; ") || "not eligible"}`,
        source_fetch_attempted: sourceFetchAttempted,
      };
    }

    // The selection engine is the only thing allowed to name a template.
    // A corporate parent, a dealer name or a description never selects;
    // disagreement between trusted sources blocks outright.
    const selection = genPlan.selection;
    const referenceVariant = genPlan.referenceVariant;
    const make = normalized.data.identity.make;
    // Exact reference-variant match is recorded for review and for the
    // dedicated layouts to come; it does not change which template renders.
    await audit(admin, tenantId, "factory_sticker.template_selected", record.id, {
      vin, template_key: selection.templateKey, status: selection.selectionStatus,
      confidence: selection.confidence, reasons: selection.reasons,
      conflicting_fields: selection.conflictingFields,
      reference_variant: {
        registry_version: REFERENCE_VARIANT_REGISTRY_VERSION,
        status: referenceVariant.status,
        key: referenceVariant.variant?.key ?? null,
        candidates: referenceVariant.candidates,
        rendering: referenceVariant.rendering,
        reasons: referenceVariant.reasons,
      },
      disclosure_version: DISCLOSURE_VERSION,
    });
    if (genPlan.kind === "selection_blocked") {
      const reason = genPlan.reason;
      await setRecord(admin, record.id, {
        generation_status: "REVIEW_REQUIRED",
        review_required: true, review_reason: reason, last_error: null,
        detected_make_value: make || null,
        oem_resolution_confidence: selection.selectionStatus.toUpperCase(),
        qa_metadata: {
          ...(record.qa_metadata || {}),
          selection: {
            status: selection.selectionStatus, confidence: selection.confidence,
            reasons: selection.reasons, conflicting_fields: selection.conflictingFields,
          },
        },
      });
      await audit(admin, tenantId, "factory_sticker.review_required", record.id, { vin, reason });
      return {
        vehicle_id: vehicleId, record_id: record.id, status: "REVIEW_REQUIRED",
        selection: selection.selectionStatus, reasons: selection.reasons,
        blocker_code: "template_unavailable", blocker_detail: reason,
        source_fetch_attempted: sourceFetchAttempted,
      };
    }
    const { appliedOverride, canonicalOemId, profileFamily, theme, reconciliation } = genPlan;
    const templateRouting = genPlan.templateRouting;
    if (templateRouting.flags.length) {
      await audit(admin, tenantId, "factory_sticker.template_routing_flag", record.id, {
        vin, flags: templateRouting.flags, status: templateRouting.status,
        candidates: templateRouting.candidates, reasons: templateRouting.reasons,
        matched_template: templateRouting.template?.id ?? null,
      });
    }
    if (genPlan.overrideDiscarded) {
      await audit(admin, tenantId, "factory_sticker.template_override_discarded", record.id, {
        vin, requested: genPlan.overrideDiscarded.requested, reason: genPlan.overrideDiscarded.reason,
      });
    }

    // Approved manufacturer template, or nothing. The generic layout and
    // another make's design never count as a factory sticker. An authorized
    // manual override is a person's recorded decision and is honoured.
    const manualOverride = !!appliedOverride && !appliedOverride.isAutomatic;
    const approvedRoute = manualOverride ? null : approvedTemplateRoute(normalized.data, theme);
    if (!manualOverride && !approvedRoute) {
      const tb = templateBlocker(normalized.data);
      await setRecord(admin, record.id, {
        generation_status: "REVIEW_REQUIRED",
        review_required: false, review_reason: blockerText("template_unavailable", tb.detail), last_error: null,
        detected_make_value: make || null,
        qa_metadata: { ...(record.qa_metadata || {}), template_blocker: { missing: tb.missing, routing: templateRouting.status } },
      });
      await audit(admin, tenantId, "factory_sticker.template_unavailable", record.id, { vin, missing: tb.missing });
      return {
        vehicle_id: vehicleId, record_id: record.id, status: "REVIEW_REQUIRED",
        blocker_code: "template_unavailable", blocker_detail: tb.detail, missing_templates: tb.missing,
        source_fetch_attempted: sourceFetchAttempted,
      };
    }

    // Reconciliation is integer cents throughout — see reconcileMsrp.
    await setRecord(admin, record.id, { generation_status: "VALIDATING" });
    const reconciliationStatus = reconciliation.status;
    const reconciliationDifference = reconciliation.difference;
    // Provisional, for the row written before the render. The authoritative
    // decision is evaluateAutoPublish (via assessRenderedSticker) below, once
    // QA has actually run.
    const preRenderBlocking = reconciliationStatus === "REVIEW_REQUIRED" || !canonicalPassportUrl;
    // The reason codes are the actionable part: which figure disagrees, which
    // item has no price, which reference total the itemization does not reach.
    const msrpReviewReason = reconciliationStatus === "REVIEW_REQUIRED"
      ? `msrp_review_required: ${describeMsrpReasons(reconciliation.audit).join("; ")}`
      : null;
    if (preRenderBlocking) {
      await audit(admin, tenantId, "factory_sticker.review_required", record.id,
        { vin, reconciliation: reconciliationStatus, reasons: reconciliation.audit.reasons, has_passport_url: !!canonicalPassportUrl });
    }

    // A new sticker must be traceable to the saved provider response it was
    // read from. One already published keeps its document either way.
    const { data: publishedDocs } = await admin.from("generated_documents")
      .select("id").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
      .eq("document_type", "factory_sticker").eq("document_status", "published").limit(1);
    const captureUnconfirmed = sourceCaptureUnconfirmed(sheet as Record<string, unknown>, (publishedDocs || []).length > 0);

    // ── Existing OEM provider sticker: recorded as the original-document
    // reference, but per §25 the generated record is still produced — the
    // two artifacts serve different classifications.
    const oemOriginalUrl = String(listing.oem_sticker_url || "").trim() || null;

    // ── Fingerprint: stable inputs + every version knob + the passport URL
    // + the policy version + the parser and saved response behind the sheet.
    const fingerprint = await sha256Hex(JSON.stringify(generationFingerprintPayload({
      data: normalized.data,
      templateFamilyId: profileFamily,
      templateVersion: TEMPLATE_VERSION,
      rendererVersion: FACTORY_STICKER_RENDERER_VERSION,
      theme,
      passportUrl: canonicalPassportUrl,
      templateOverride: appliedOverride?.templateKey ?? null,
      sheet: sheet as Record<string, unknown>,
    })));

    const basePatch: Record<string, unknown> = {
      vin,
      source_provider: String(sheet.source || "neovin"),
      source_classification: "REGENERATED_RECORD",
      confidence_level: normalized.confidence,
      verification_status: normalized.data.generic ? "UNVERIFIED_GENERIC" : "PROVIDER_DECODED",
      reconciliation_status: reconciliationStatus,
      reconciliation_difference: reconciliationDifference,
      review_required: preRenderBlocking,
      review_reason: msrpReviewReason,
      normalized_data_json: normalized.data,
      canonical_oem_id: canonicalOemId,
      detected_make_value: make || null,
      oem_resolution_confidence: selection.selectionStatus === "selected"
        ? (selection.confidence >= 1 ? "EXACT" : "ALIAS")
        : selection.selectionStatus.toUpperCase(),
      oem_theme_id: theme.oemThemeId,
      oem_theme_version: theme.oemThemeVersion,
      template_family_id: profileFamily,
      template_version: TEMPLATE_VERSION,
      renderer_version: FACTORY_STICKER_RENDERER_VERSION,
      logo_asset_id: theme.logoAssetId,
      logo_asset_version: theme.logoAssetVersion,
      passport_slug: slug || null,
      canonical_passport_url: canonicalPassportUrl,
      qr_payload: canonicalPassportUrl,
      barcode_payload: vin,
      generation_fingerprint: fingerprint,
      qa_metadata: {
        ...(record.qa_metadata || {}),
        ...(oemOriginalUrl ? { oem_original_url: oemOriginalUrl, oem_original_classification: "ORIGINAL_OEM_DOCUMENT" } : {}),
        // The feed's own value is kept next to any manufacturer-rule correction.
        source_corrections: normalized.sourceCorrections,
        // Every comparison, reason code and listed item behind reconciliation_status.
        msrp_reconciliation: reconciliation.audit,
        dealer_installed_items: normalized.dealerInstalledItems,
        source_provenance: { ...sourceProvenanceOf(sheet as Record<string, unknown>), capture_unconfirmed: captureUnconfirmed },
      },
    };

    // ── Idempotency: identical inputs with a live document → reuse.
    if (!opts.force && record.generation_fingerprint === fingerprint && record.current_document_id) {
      const { data: doc } = await admin.from("generated_documents")
        .select("id, document_status").eq("id", record.current_document_id).maybeSingle();
      if (doc && !["superseded", "archived", "rejected"].includes(String(doc.document_status))) {
        await audit(admin, tenantId, "factory_sticker.existing_document_reused", record.id,
          { vin, document_id: doc.id, fingerprint });
        return {
          vehicle_id: vehicleId, record_id: record.id, document_id: doc.id,
          status: record.generation_status, reused: true,
        };
      }
    }

    // ── Render through the one interface. "renderer_pending" is NOT a
    // failure: everything upstream is durable and the record waits
    // READY_TO_GENERATE for the renderer to land.
    await setRecord(admin, record.id, { ...basePatch, generation_status: "GENERATING" });
    let rendered: FactoryStickerRenderResult;
    try {
      rendered = await renderFactorySticker(normalized.data, theme);
    } catch (e) {
      const msg = String((e as Error)?.message || e);
      if (msg === "renderer_pending") {
        await setRecord(admin, record.id, { generation_status: "READY_TO_GENERATE", last_error: "renderer_pending" });
        return {
          vehicle_id: vehicleId, record_id: record.id, status: "READY_TO_GENERATE",
          renderer: "pending", reconciliation: reconciliationStatus, confidence: normalized.confidence,
          blocker_code: "render_failed", blocker_detail: "renderer_pending",
        };
      }
      throw e;
    }

    // ── QA: identity invariants the sticker must never violate.
    await setRecord(admin, record.id, { generation_status: "RUNNING_QA" });
    const assessment = assessRenderedSticker({
      vin, hasBuildSheet: !!sheet, normalized, plan: genPlan, canonicalPassportUrl,
      sourceCaptureUnconfirmed: captureUnconfirmed,
      staleSheetReasons: staleSheetReasons(sheet as Record<string, unknown>, NEOVIN_PARSER_VERSION),
      layout: {
        pages: Number(rendered.layout?.pages ?? 0),
        widthPt: Number(rendered.layout?.widthPt ?? 0),
        heightPt: Number(rendered.layout?.heightPt ?? 0),
        drawnStrings: rendered.layout?.drawnStrings || [],
        printedEquipment: rendered.layout?.printedEquipment || [],
        fit: rendered.layout?.fit,
      },
    });
    const { qaChecks, qaPass, geometry, completeness, decision } = assessment;
    if (rendered.layout?.marketpassBranding) {
      await audit(admin, tenantId, "factory_sticker.marketpass_branding", record.id,
        { vin, ...rendered.layout.marketpassBranding });
    }

    // A brand-wide catalog route falls back to the generic layout when its
    // content does not fit the template. For automatic generation that is
    // not a factory sticker: nothing is filed and the blocker is named.
    if (approvedRoute?.masterRouted && rendered.layout?.fit?.ok && !rendered.layout.fit.figmaMaster) {
      const detail = `verified content did not fit the approved ${approvedRoute.key} template, and the generic layout is not used for factory stickers`;
      await setRecord(admin, record.id, {
        generation_status: "REVIEW_REQUIRED",
        review_required: false, review_reason: blockerText("template_unavailable", detail), last_error: null,
      });
      await audit(admin, tenantId, "factory_sticker.template_unavailable", record.id, { vin, template: approvedRoute.key, fallback: "generic" });
      return {
        vehicle_id: vehicleId, record_id: record.id, status: "REVIEW_REQUIRED",
        blocker_code: "template_unavailable", blocker_detail: detail, source_fetch_attempted: sourceFetchAttempted,
      };
    }

    // A sticker is exactly one page. Verified content that cannot fit one
    // readable page parks the record for an approved one-page layout
    // adjustment: no PDF exists, nothing is filed, and any document already
    // published for this VIN stays exactly as it is.
    if (rendered.layout?.fit && !rendered.layout.fit.ok) {
      const reason = decision.reviewReason;
      await setRecord(admin, record.id, {
        ...basePatch,
        generation_status: "REVIEW_REQUIRED",
        review_required: true, review_reason: reason, last_error: null,
        qa_metadata: {
          ...(basePatch.qa_metadata as Record<string, unknown>),
          one_page_fit: rendered.layout.fit,
          auto_publish: {
            policy_version: AUTO_PUBLISH_POLICY_VERSION,
            published: false,
            blockers: decision.blockers,
          },
        },
      });
      await audit(admin, tenantId, "factory_sticker.review_required", record.id, {
        vin, reason, code: "one_page_review_required", fit: rendered.layout.fit,
      });
      return {
        vehicle_id: vehicleId, record_id: record.id, status: "REVIEW_REQUIRED",
        reason: "one_page_review_required", fit: rendered.layout.fit,
        blocker_code: "render_failed", blocker_detail: `one_page_review_required: ${rendered.layout.fit.detail ?? "content does not fit one page"}`,
        source_fetch_attempted: sourceFetchAttempted,
      };
    }
    const qaPatch = {
      qr_identity_qa_status: qaChecks.qr_is_canonical_passport ? "PASS" : "FAIL",
      barcode_identity_qa_status: qaChecks.barcode_is_vin ? "PASS" : "FAIL",
      visual_qa_status: qaChecks.vin_drawn && qaChecks.page_count_ok ? "PASS" : "FAIL",
      qa_metadata: {
        ...(basePatch.qa_metadata as Record<string, unknown>),
        checks: qaChecks,
        pages: rendered.layout?.pages ?? null,
        completeness: {
          code: completeness.code,
          checked: completeness.checked,
          missing: completeness.missing.map((m) => ({ label: m.label, category: m.category })),
          miscounted: completeness.miscounted,
        },
        geometry: {
          code: geometry.code, reasons: geometry.reasons,
          width_pt: rendered.layout?.widthPt ?? null,
          height_pt: rendered.layout?.heightPt ?? null,
        },
        selection: {
          status: selection.selectionStatus, confidence: selection.confidence,
          template_key: selection.templateKey, reasons: selection.reasons,
          downgrades: selection.downgrades,
        },
      },
    };
    await audit(admin, tenantId, qaPass ? "factory_sticker.qa_passed" : "factory_sticker.qa_failed",
      record.id, { vin, checks: qaChecks });

    // ── File + publish decision. One pure, unit-tested policy (see
    // _shared/factorySticker/lib/autoPublish.ts), evaluated above with the QA
    // result: the same evaluation produces both the verdict and the reason a
    // dealer reads, so a record can never sit in review under a reason that
    // does not correspond to what actually blocked it.
    const autoPublish = decision.autoPublish;
    const filed = await fileStickerDocument(admin, tenantId, vehicleId, vin,
      rendered.pdfBytes, rendered.previewSvg, {
        title, condition: normalized.data.condition, vin,
        template_family_id: profileFamily, template_version: TEMPLATE_VERSION,
        renderer_version: FACTORY_STICKER_RENDERER_VERSION,
        oem_theme_id: theme.oemThemeId, generation_fingerprint: fingerprint,
        equipment_scope: rendered.layout?.fit?.ok ? rendered.layout.fit.equipmentScope ?? "full" : "full",
        equipment_printed: rendered.layout?.fit?.ok ? rendered.layout.fit.equipmentCounts?.printed ?? null : null,
        equipment_total: rendered.layout?.fit?.ok ? rendered.layout.fit.equipmentCounts?.total ?? null : null,
        reconciliation_status: reconciliationStatus, confidence_level: normalized.confidence,
        template_key: selection.templateKey, selection_status: selection.selectionStatus,
        selection_confidence: selection.confidence,
        generated_by: opts.regeneration ? "user" : "system",
        generated_by_user_id: opts.regeneration?.userId ?? null,
        ...(opts.regeneration
          ? {
            regeneration_reason_code: opts.regeneration.reasonCode,
            regeneration_reason_notes: opts.regeneration.reasonNotes,
            regeneration_data_source: opts.regeneration.dataSource,
          }
          : {}),
        ...(oemOriginalUrl ? { oem_original_url: oemOriginalUrl } : {}),
      }, autoPublish, profileFamily);

    await audit(admin, tenantId, "factory_sticker.generated", record.id, {
      vin, document_id: filed.documentId, version: filed.version, auto_publish: autoPublish,
      blockers: decision.blockers.map((b) => b.code),
      generated_by: opts.regeneration ? "user" : "system",
      ...(opts.regeneration ? { reason_code: opts.regeneration.reasonCode } : {}),
    });

    const finalStatus = recordStatusFor(autoPublish);
    await setRecord(admin, record.id, {
      ...qaPatch,
      qa_metadata: {
        ...(qaPatch.qa_metadata as Record<string, unknown>),
        auto_publish: {
          policy_version: AUTO_PUBLISH_POLICY_VERSION,
          published: autoPublish,
          blockers: decision.blockers,
        },
      },
      generation_status: finalStatus,
      current_document_id: filed.documentId,
      review_required: !autoPublish,
      review_reason: decision.reviewReason,
      attempt_count: 0, last_error: null,
      ...(autoPublish ? { published_at: new Date().toISOString(), approved_at: new Date().toISOString() } : {}),
    });
    if (autoPublish) {
      await audit(admin, tenantId, "factory_sticker.published", record.id,
        { vin, document_id: filed.documentId, mode: "auto" });
    }

    return {
      vehicle_id: vehicleId, record_id: record.id, document_id: filed.documentId,
      status: finalStatus, version: filed.version, qa: qaChecks,
      reconciliation: reconciliationStatus, confidence: normalized.confidence, published: autoPublish,
      truth,
    };
  } catch (e) {
    const msg = blockerText("render_failed", String((e as Error)?.message || e));
    const attempts = (record.attempt_count || 0) + 1;
    const permanent = attempts >= MAX_RETRYABLE_ATTEMPTS;
    await setRecord(admin, record.id, {
      generation_status: permanent ? "FAILED_PERMANENT" : "FAILED_RETRYABLE",
      attempt_count: attempts, last_error: msg,
      ...(permanent ? { review_required: true, review_reason: "retry_budget_exhausted" } : {}),
    });
    await audit(admin, tenantId, "factory_sticker.generation_failed", record.id,
      { vin, error: msg, attempts, permanent });
    return { vehicle_id: vehicleId, record_id: record.id, error: msg, retryable: !permanent };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const isService = !!SERVICE_KEY && await constantTimeEquals(jwt, SERVICE_KEY);
    // Require managed LOVABLE_CRON_SECRET bearer auth for scheduled sweeps;
    // legacy x-cron-secret headers exposed in historical migrations are rejected.
    const isCron = authenticateCronRequest(req) === null;

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "orchestrate");

    // Interactive callers must be an accepted member of the tenant; decisions
    // (regenerate / approve / unpublish) additionally need manager authority.
    let callerTenants: string[] | null = null;
    let callerIsPlatformAdmin = false;
    let callerUserId: string | null = null;
    const callerRoles = new Map<string, string>();
    if (!isService && !isCron) {
      if (!jwt) return json({ error: "missing bearer token" }, 401);
      const { data: userRes, error } = await admin.auth.getUser(jwt);
      if (error || !userRes?.user) return json({ error: "invalid token" }, 401);
      callerUserId = userRes.user.id;
      const { data: mems } = await admin.from("tenant_members")
        .select("tenant_id, role").eq("user_id", userRes.user.id).not("accepted_at", "is", null);
      callerTenants = (mems || []).map((m: { tenant_id: string }) => m.tenant_id);
      for (const m of mems || []) callerRoles.set(m.tenant_id, String(m.role || ""));
      const { data: pa } = await admin.from("user_roles")
        .select("role").eq("user_id", userRes.user.id).eq("role", "admin").maybeSingle();
      callerIsPlatformAdmin = !!pa;
      if (!callerTenants.length && !callerIsPlatformAdmin) {
        return json({ error: "no tenant membership" }, 403);
      }
    }
    const allowed = (t: string) => !callerTenants || callerIsPlatformAdmin || callerTenants.includes(t);
    const isManager = (t: string) =>
      !callerTenants || callerIsPlatformAdmin || MANAGER_ROLES.has((callerRoles.get(t) || "").trim().toLowerCase());
    const can = (t: string, permission: string): boolean => {
      // Service role and cron run the pipeline itself; a platform admin has
      // full authority. Everyone else is bound by the table above.
      if (!callerTenants || callerIsPlatformAdmin) return true;
      const role = (callerRoles.get(t) || "").trim().toLowerCase();
      const perms = STICKER_ROLE_PERMS[role] ?? VIEWER_PERMS;
      return perms.includes(permission);
    };

    const tenantId = String(body.tenant_id || "");
    // The nightly cron has no tenant to name — it sweeps every dealer. Only a
    // service-role or cron caller may omit the scope; an interactive caller
    // still has to say which tenant it is acting for.
    const allTenantSweep = ALL_TENANT_SWEEP_ACTIONS.has(action) && !tenantId && (isService || isCron);
    if (!tenantId && !allTenantSweep) return json({ error: "tenant_id required" }, 400);
    if (tenantId && !allowed(tenantId)) return json({ error: "forbidden" }, 403);
    // Interactive callers need the dealership's AutoLabels plan to be active;
    // the pipeline's own service and cron runs are not plan-checked here.
    if (tenantId && callerTenants && !callerIsPlatformAdmin) {
      const { data: ents } = await admin.from("app_entitlements")
        .select("status").eq("tenant_id", tenantId).eq("app_slug", "autolabels").in("status", ["active", "trial"]).limit(1);
      if (!(ents || []).length) return json({ error: "plan_required" }, 403);
    }

    // vehicle_id or vin: the manual add paths only know the VIN.
    let vehicleId = String(body.vehicle_id || "");
    if (!vehicleId && body.vin) {
      const vin = String(body.vin).toUpperCase().trim();
      const { data: byVin } = await admin.from("vehicle_listings")
        .select("id").eq("tenant_id", tenantId).eq("vin", vin).maybeSingle();
      vehicleId = String(byVin?.id || "");
    }
    if (!vehicleId && action !== "refresh_truth_sweep" && action !== "orchestrate_sweep" && action !== "refresh_published") {
      return json({ error: "vehicle_id or vin required" }, 400);
    }

    if (action === "orchestrate" || action === "regenerate") {
      const force = action === "regenerate" || !!body.force;
      // A forced run overrides review decisions and terminal states — that is
      // a manager decision, not a membership privilege.
      if (force && !can(tenantId, "regenerate")) return json({ error: "insufficient_permission" }, 403);
      // An unforced run can still file and publish a sticker, so a signed-in
      // caller needs create authority; view-only roles cannot start one.
      if (!force && !can(tenantId, "create")) return json({ error: "insufficient_permission" }, 403);

      let reasonCode: string | null = null;
      let reasonNotes: string | null = null;
      let dataSource: "reuse" | "refresh" = "reuse";
      let refresh: Record<string, unknown> | null = null;

      if (action === "regenerate") {
        // An operator-initiated regeneration is a recorded decision: the
        // reason travels with the version so the history explains itself.
        reasonCode = String(body.reason_code || "").trim();
        reasonNotes = String(body.reason_notes || "").trim() || null;
        if (!REGENERATION_REASONS.has(reasonCode)) {
          return json({ error: "reason_required", allowed: [...REGENERATION_REASONS] }, 400);
        }
        if (reasonCode === "other" && !reasonNotes) {
          return json({ error: "reason_notes_required" }, 400);
        }
        dataSource = body.data_source === "refresh" ? "refresh" : "reuse";

        const { data: priorRecord } = await admin.from("factory_sticker_records")
          .select("id, vin, current_document_id").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
        let priorVersion: number | null = null;
        if (priorRecord?.current_document_id) {
          const { data: pd } = await admin.from("generated_documents")
            .select("version").eq("id", priorRecord.current_document_id).maybeSingle();
          priorVersion = (pd as { version?: number } | null)?.version ?? null;
        }
        if (priorRecord?.id) {
          await audit(admin, tenantId, "factory_sticker.regeneration_requested", priorRecord.id, {
            vin: priorRecord.vin, reason_code: reasonCode, reason_notes: reasonNotes,
            data_source: dataSource, prior_version: priorVersion, user_id: callerUserId,
          });
        }

        // Refreshing provider data is a separate, explicitly authorized act:
        // it may incur a charge, so it never happens implicitly on a
        // presentation-only regeneration.
        if (dataSource === "refresh") {
          if (!can(tenantId, "refresh_neovin")) return json({ error: "insufficient_permission" }, 403);
          const { data: veh } = await admin.from("vehicle_listings")
            .select("vin").eq("id", vehicleId).eq("tenant_id", tenantId).maybeSingle();
          const refreshVin = String((veh as { vin?: string } | null)?.vin || "").toUpperCase().trim();
          if (!VIN_RE.test(refreshVin)) return json({ error: "invalid_vin_for_refresh" }, 400);
          if (priorRecord?.id) {
            await audit(admin, tenantId, "factory_sticker.neovin_refresh_authorized", priorRecord.id, {
              vin: refreshVin, user_id: callerUserId, reason_code: reasonCode,
            });
          }
          try {
            const res = await fetch(`${SUPABASE_URL}/functions/v1/marketcheck-specs`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}` },
              body: JSON.stringify({ vin: refreshVin, tenant_id: tenantId, vehicle_id: vehicleId }),
              signal: AbortSignal.timeout(60_000),
            });
            const payload = await res.json().catch(() => ({}));
            refresh = { ok: res.ok && payload?.ok !== false, detail: payload?.error ?? null };
          } catch (e) {
            refresh = { ok: false, detail: String((e as Error)?.message || e).slice(0, 200) };
          }
          if (priorRecord?.id) {
            await audit(admin, tenantId, "factory_sticker.neovin_refresh_completed", priorRecord.id,
              { vin: refreshVin, ...(refresh || {}) });
          }
        } else {
          const { data: pr } = await admin.from("factory_sticker_records")
            .select("id, vin").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
          if (pr?.id) {
            await audit(admin, tenantId, "factory_sticker.stored_source_reused", pr.id,
              { vin: pr.vin, user_id: callerUserId, reason_code: reasonCode });
          }
        }
      }

      // Fetching provider data is opt-in per request and needs the same
      // permission a refresh does. The nightly sweep never sets it.
      const allowSourceFetch = body.allow_source_fetch === true
        || (action === "regenerate" && dataSource === "refresh");
      if (allowSourceFetch && !can(tenantId, "refresh_neovin")) {
        return json({ error: "insufficient_permission", detail: "retrieving provider data needs manager authority" }, 403);
      }
      const runReason = action === "regenerate" ? `manual_regenerate:${reasonCode}` : String(body.reason || "ingest");
      const result = await orchestrateVehicle(admin, req, tenantId, vehicleId, {
        force,
        allowSourceFetch,
        // Only the pipeline itself (service role or cron) runs automatically.
        autoFetch: !callerTenants && action === "orchestrate" && AUTOMATIC_REASONS.has(runReason),
        reason: runReason,
        regeneration: action === "regenerate"
          ? { reasonCode: reasonCode as string, reasonNotes, dataSource, userId: callerUserId }
          : undefined,
      });
      return json({
        success: !result.error,
        generated: !result.error && !result.skipped && !result.reused,
        ...(refresh ? { source_refresh: refresh } : {}),
        ...result,
        // The verdict a caller records: a 200 is not a sticker.
        outcome: stickerOutcome(result),
      });
    }

    if (action === "approve_publish") {
      if (!can(tenantId, "approve") || !can(tenantId, "publish")) {
        return json({ error: "insufficient_permission" }, 403);
      }
      const { data: record } = await admin.from("factory_sticker_records")
        .select("id, generation_status, current_document_id, vin")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
      if (!record) return json({ error: "record_not_found" }, 404);
      if (!record.current_document_id) return json({ error: "nothing_to_publish" }, 409);
      const now = new Date().toISOString();
      // The approved draft supersedes whichever version was public — the
      // prior version is retired, never deleted, and stays readable to
      // authorized users through the version history.
      const { data: priorPublished } = await admin.from("generated_documents")
        .select("id, version")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
        .eq("document_type", "factory_sticker").eq("document_status", "published")
        .neq("id", record.current_document_id);
      const priorIds = ((priorPublished || []) as { id: string }[]).map((r) => r.id);
      if (priorIds.length) {
        await admin.from("generated_documents").update({
          document_status: "superseded", superseded_by: record.current_document_id, updated_at: now,
        }).in("id", priorIds);
        await audit(admin, tenantId, "factory_sticker.version_superseded", record.id, {
          vin: record.vin, superseded_ids: priorIds,
          superseded_by: record.current_document_id, user_id: callerUserId,
        });
      }
      await admin.from("generated_documents").update({
        document_status: "published", published_at: now, updated_at: now,
      }).eq("id", record.current_document_id);
      await setRecord(admin, record.id, {
        generation_status: "PUBLISHED", review_required: false,
        reviewed_by: callerUserId, reviewed_at: now,
        approved_by: callerUserId, approved_at: now, published_at: now,
      });
      await audit(admin, tenantId, "factory_sticker.published", record.id,
        { vin: record.vin, document_id: record.current_document_id, mode: "manual", user_id: callerUserId });
      return json({ success: true, record_id: record.id, document_id: record.current_document_id, status: "PUBLISHED" });
    }

    if (action === "version_history") {
      if (!can(tenantId, "view_history")) return json({ error: "insufficient_permission" }, 403);
      const { data: record } = await admin.from("factory_sticker_records")
        .select("id, vin, current_document_id").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
      const { data: versions } = await admin.from("generated_documents")
        .select("id, version, document_status, pdf_url, online_url, published_at, created_at, updated_at, superseded_by, data_snapshot")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).eq("document_type", "factory_sticker")
        .order("version", { ascending: false });
      const rows = ((versions || []) as Array<Record<string, unknown>>).map((r) => {
        const snap = (r.data_snapshot || {}) as Record<string, unknown>;
        return {
          id: r.id, version: r.version, status: r.document_status,
          pdf_url: r.pdf_url ?? r.online_url ?? null,
          published_at: r.published_at, created_at: r.created_at, updated_at: r.updated_at,
          superseded_by: r.superseded_by,
          generated_by: snap.generated_by ?? "system",
          generated_by_user_id: snap.generated_by_user_id ?? null,
          reason_code: snap.regeneration_reason_code ?? null,
          reason_notes: snap.regeneration_reason_notes ?? null,
          data_source: snap.regeneration_data_source ?? null,
          template_key: snap.template_key ?? null,
          template_family_id: snap.template_family_id ?? null,
          template_version: snap.template_version ?? null,
          renderer_version: snap.renderer_version ?? null,
          content_hash: snap.content_hash ?? null,
          reconciliation_status: snap.reconciliation_status ?? null,
        };
      });
      return json({
        success: true, record_id: record?.id ?? null,
        current_document_id: record?.current_document_id ?? null, versions: rows,
      });
    }

    if (action === "restore_version") {
      if (!can(tenantId, "restore_version")) return json({ error: "insufficient_permission" }, 403);
      const documentId = String(body.document_id || "");
      if (!documentId) return json({ error: "document_id required" }, 400);
      const { data: record } = await admin.from("factory_sticker_records")
        .select("id, vin, current_document_id").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
      if (!record) return json({ error: "record_not_found" }, 404);
      const { data: target } = await admin.from("generated_documents")
        .select("id, version, document_status")
        .eq("id", documentId).eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
        .eq("document_type", "factory_sticker").maybeSingle();
      if (!target) return json({ error: "version_not_found" }, 404);
      const now = new Date().toISOString();
      // Restoring reactivates a preserved version as the draft awaiting
      // approval. It does not republish on its own — the publish decision
      // stays a separate, audited act.
      await admin.from("generated_documents").update({
        document_status: "pending_approval", superseded_by: null, updated_at: now,
      }).eq("id", documentId);
      await setRecord(admin, record.id, {
        current_document_id: documentId,
        generation_status: "REVIEW_REQUIRED",
        review_required: true,
        review_reason: `restored_version_${(target as { version?: number }).version ?? "?"}`,
      });
      await audit(admin, tenantId, "factory_sticker.version_restored", record.id, {
        vin: record.vin, document_id: documentId,
        version: (target as { version?: number }).version ?? null,
        previous_current: record.current_document_id, user_id: callerUserId,
      });
      return json({ success: true, record_id: record.id, document_id: documentId, status: "REVIEW_REQUIRED" });
    }

    if (action === "document_assets") {
      // Fresh signed URLs for a filed version. The thumbnail is the vector
      // first page of the SAME immutable snapshot the PDF was realized
      // from — never a stock graphic and never another vehicle's document.
      //
      // Any document type this vehicle has filed, not just the factory
      // sticker: generated_documents.*_url is a seven-day credential for
      // every writer, and the Buyers Guide and K-208 live in a bucket no
      // browser client may sign against, so this is the only seam a dealer
      // surface has for re-minting them. Authority is unchanged — the caller
      // is already an accepted member of this tenant and the row is still
      // pinned to (tenant_id, vehicle_id, document_id).
      const documentId = String(body.document_id || "");
      if (!documentId) return json({ error: "document_id required" }, 400);
      const { data: doc } = await admin.from("generated_documents")
        .select("id, version, document_type, document_status, data_snapshot")
        .eq("id", documentId).eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
        .maybeSingle();
      if (!doc) return json({ error: "document_not_found" }, 404);
      const snap = ((doc as { data_snapshot?: Record<string, unknown> }).data_snapshot || {}) as Record<string, unknown>;
      // Prefer the durable asset rows; fall back to the snapshot for
      // documents filed before document_assets existed.
      const { data: assetRows } = await admin.from("document_assets")
        .select("asset_type, storage_bucket, storage_path")
        .eq("tenant_id", tenantId).eq("document_id", documentId);
      const byType = new Map(((assetRows || []) as Array<{ asset_type: string; storage_bucket: string; storage_path: string }>)
        .map((r) => [r.asset_type, r]));
      const fallbackBucket = String(byType.get("pdf")?.storage_bucket || snap.storage_bucket || BUCKET);
      // Each asset is signed against ITS OWN bucket: a compliance PDF is filed
      // in signed-archives while its sticker sibling is in vehicle-docs, and
      // signing one against the other's bucket yields a URL that resolves to
      // nothing.
      const sign = async (path: unknown, bucket?: string): Promise<string | null> => {
        if (typeof path !== "string" || !path) return null;
        const { data } = await admin.storage.from(String(bucket || fallbackBucket)).createSignedUrl(path, 60 * 60);
        return (data as { signedUrl?: string } | null)?.signedUrl ?? null;
      };
      const pdfRow = byType.get("pdf");
      const thumbRow = byType.get("thumbnail");
      const pdfUrl = await sign(pdfRow?.storage_path ?? snap.storage_path, pdfRow?.storage_bucket);
      const previewUrl = await sign(thumbRow?.storage_path ?? snap.preview_path, thumbRow?.storage_bucket);
      return json({
        success: true, document_id: documentId,
        version: (doc as { version?: number }).version ?? null,
        document_type: (doc as { document_type?: string }).document_type ?? null,
        status: (doc as { document_status?: string }).document_status ?? null,
        pdf_url: pdfUrl, preview_url: previewUrl,
        content_hash: snap.content_hash ?? null,
      });
    }

    // The shared read contract, surfaced to the client. Every generator and
    // every panel reads the vehicle from here rather than assembling its own
    // view of mc_attributes, which is what keeps one VIN from printing
    // different truth on different documents.
    if (action === "vehicle_truth") {
      const { data: snap } = await admin.from("vehicle_snapshots")
        .select("id, snapshot_version, snapshot_json, content_checksum, material_changes, affected_families, source_kinds, has_unresolved_conflicts, created_at")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
        .order("snapshot_version", { ascending: false }).limit(1).maybeSingle();
      const { data: facts } = await admin.from("vehicle_facts")
        .select("fact_key, fact_value, source_kind, confidence, authority, usable_in_copy, evidence, observed_at, overridden_by")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId);
      const { data: conflicts } = await admin.from("vehicle_fact_conflicts")
        .select("id, fact_key, authority, candidates, status, blocks_generation, created_at")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).eq("status", "open");
      const { data: sources } = await admin.from("vehicle_source_records")
        .select("id, source_kind, source_name, retrieved_at, billable")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
        .order("retrieved_at", { ascending: false }).limit(20);
      return json({
        success: true,
        snapshot: snap ?? null,
        facts: facts ?? [],
        conflicts: conflicts ?? [],
        sources: sources ?? [],
      });
    }

    // Re-resolve the vehicle, not the document.
    //
    // TRUTH REFRESH is separate from STICKER GENERATION and PUBLICATION, and
    // this is the whole of the separated path: it reads only saved data — no
    // provider call, so it cannot spend money however often it runs — and it
    // writes only truth. A material change appends a NEW snapshot version
    // (vehicle_snapshots is append-only; nothing here edits a stored one) and
    // raises stale_document_flags on the documents built from the previous
    // one. Nothing is regenerated and nothing is republished: what to do
    // about a stale sticker stays a downstream decision, made by the human
    // reading that queue.
    //
    // Bounded by a wall-clock budget rather than a row count so it cannot
    // exceed the function timeout on a large inventory; the worklist is
    // ordered oldest-truth-first, so re-invoking resumes where the previous
    // pass stopped instead of re-resolving the same head of the list.
    if (action === "refresh_truth_sweep") {
      if (tenantId && !can(tenantId, "regenerate")) return json({ error: "insufficient_permission" }, 403);
      // `mode` is the current vocabulary: due (age-based, what the nightly
      // job runs), only_missing (never resolved), all. `only_missing` is the
      // older boolean and still decides when no mode is named, so the admin
      // button and any saved curl keep the behaviour they had.
      const mode: TruthRefreshMode = parseTruthRefreshMode(
        body.mode,
        body.only_missing === false ? "all" : "only_missing",
      );
      const limit = Math.min(Math.max(Number(body.limit) || 500, 1), SWEEP_MAX_ROWS);
      const minAgeHours = Number(body.min_age_hours);
      const minAgeMs = body.min_age_hours !== undefined && body.min_age_hours !== null
          && Number.isFinite(minAgeHours) && minAgeHours >= 0
        ? minAgeHours * 3_600_000
        : TRUTH_REFRESH_MIN_AGE_MS;

      // One row per vehicle carrying its last resolution time, which lives in
      // vehicle_facts and cannot be aggregated over PostgREST without pulling
      // every fact row for every vehicle.
      const { data: candidateRows, error: candidateError } = await admin.rpc("truth_refresh_candidates", {
        _tenant_id: tenantId || null,
        _limit: SWEEP_MAX_ROWS,
      });
      if (candidateError) {
        return json({
          error: "truth_refresh_candidates_unavailable",
          detail: String(candidateError.message || candidateError).slice(0, 300),
        }, 500);
      }
      const candidates = ((candidateRows || []) as Array<{
        vehicle_id: string; tenant_id: string | null; listing_status: string | null;
        sticker_status: string | null; last_resolved_at: string | null; has_snapshot: boolean | null;
      }>).map((r): TruthRefreshCandidate => ({
        vehicleId: r.vehicle_id,
        tenantId: r.tenant_id,
        listingStatus: r.listing_status,
        stickerStatus: r.sticker_status,
        lastResolvedAt: r.last_resolved_at,
        hasSnapshot: r.has_snapshot === true,
      }));
      const worklist = selectTruthRefreshWorklist(candidates, { mode, limit, minAgeMs });

      const listingById = new Map<string, Record<string, unknown>>();
      for (let i = 0; i < worklist.length; i += 200) {
        const ids = worklist.slice(i, i + 200).map((c) => c.vehicleId);
        const { data: chunk } = await admin.from("vehicle_listings").select("*").in("id", ids);
        for (const row of (chunk || []) as Array<Record<string, unknown>>) {
          listingById.set(String(row.id), row);
        }
      }
      const rows = worklist
        .map((c) => ({ candidate: c, listing: listingById.get(c.vehicleId) }))
        .filter((r): r is { candidate: TruthRefreshCandidate; listing: Record<string, unknown> } => !!r.listing);

      // Callers (the admin curl tool, the app button) have short client-side
      // deadlines that a 90s inline sweep blows past. Ack immediately and let
      // EdgeRuntime.waitUntil finish the work; re-invoke to see remaining.
      const sync = !!body.sync;
      const worker = async () => {
        const deadline = Date.now() + SWEEP_BUDGET_MS;
        let created = 0, reused = 0, failed = 0, processed = 0, factsWritten = 0;
        const conflicts: string[] = [];
        const refreshed: TruthRefreshCandidate[] = [];
        for (const { candidate, listing } of rows) {
          if (Date.now() >= deadline) break;
          processed++;
          try {
            const res = await refreshVehicleTruth(admin, String(listing.tenant_id || candidate.tenantId || ""), listing);
            if (res.created) created++; else reused++;
            factsWritten += res.facts_written;
            refreshed.push(candidate);
            if (res.blocking_conflicts > 0) conflicts.push(String(listing.vin || ""));
          } catch { failed++; }
        }
        // pg_cron's `succeeded` says the request returned. This says what the
        // run did, and which sticker states its vehicles were in — the
        // evidence that a settled document no longer freezes its vehicle.
        try {
          await admin.from("audit_log").insert({
            action: "vehicle_truth_refresh_sweep",
            entity_type: "system",
            entity_id: "truth-refresh-sweep",
            store_id: tenantId || null,
            details: {
              mode, scope: tenantId || "all_tenants",
              total: rows.length, processed, created, reused, failed,
              facts_written: factsWritten,
              sticker_status_refreshed: countByStickerStatus(refreshed),
            },
          });
        } catch { /* audit must never break the sweep */ }
        return {
          created, reused, failed, processed,
          facts_written: factsWritten,
          conflicts,
          sticker_status_refreshed: countByStickerStatus(refreshed),
        };
      };
      if (sync) {
        const r = await worker();
        return json({ success: true, mode, total: rows.length, ...r, remaining: Math.max(0, rows.length - r.processed) });
      }
      // deno-lint-ignore no-explicit-any
      const er = (globalThis as any).EdgeRuntime;
      if (er && typeof er.waitUntil === "function") er.waitUntil(worker());
      else worker();
      return json({
        success: true, started: true, mode, total: rows.length,
        scope: tenantId || "all_tenants",
        note: "Sweep running in background; re-invoke to see remaining.",
      });
    }

    // Nightly self-heal for the sticker itself. A factory_sticker_record is
    // otherwise only ever created by a live orchestrate call, so a vehicle that
    // arrived from autocurb-sync, the DMS webhook, a CSV import or a manual add
    // got exactly one attempt at ingest and was never retried — and a vehicle
    // that was parked PENDING_DATA before its build sheet landed stayed parked
    // forever. Bounded by a wall-clock budget rather than a row count so it
    // cannot exceed the function timeout; re-invoke until `remaining` is 0.
    if (action === "orchestrate_sweep") {
      if (tenantId && !can(tenantId, "regenerate")) return json({ error: "insufficient_permission" }, 403);
      // `only_missing` (the default) is the worklist: vehicles with no record
      // at all plus records the pipeline left unfinished. Pass false to also
      // re-run records wedged mid-pipeline by a crashed run and drafts sitting
      // in review; the never-re-run terminal states are excluded either way.
      const onlyMissing = body.only_missing !== false;
      // Opt-in: re-run REVIEW_REQUIRED records that already have a filed
      // document waiting on a human. See the default rule below.
      const includeReview = body.include_review === true;
      const limit = Math.min(Math.max(Number(body.limit) || 500, 1), SWEEP_MAX_ROWS);

      // NOT `status = 'published'`. A vehicle held back by the recall gate or
      // the prep sign-off is exactly the one whose sticker the dealership needs
      // ready for the moment it clears; filtering on published made every such
      // vehicle permanently invisible to this sweep.
      let listingQuery = admin.from("vehicle_listings")
        .select("id, tenant_id, vin")
        .neq("status", "archived")
        .order("updated_at", { ascending: false })
        .limit(limit);
      if (tenantId) listingQuery = listingQuery.eq("tenant_id", tenantId);
      const { data: listings } = await listingQuery;
      let rows = ((listings || []) as Array<{ id: string; tenant_id: string | null; vin: string | null }>)
        .filter((r) => !!r.tenant_id);

      if (rows.length) {
        // Chunked: a single `in` over a whole inventory builds a URL long
        // enough to be rejected, and PostgREST caps an unfiltered select.
        const existing = new Map<string, { status: string; documentId: string | null; updatedAt: string | null }>();
        for (let i = 0; i < rows.length; i += 200) {
          const ids = rows.slice(i, i + 200).map((r) => r.id);
          let recordQuery = admin.from("factory_sticker_records")
            .select("vehicle_id, generation_status, current_document_id, updated_at").in("vehicle_id", ids);
          if (tenantId) recordQuery = recordQuery.eq("tenant_id", tenantId);
          const { data: recs } = await recordQuery;
          for (const r of (recs || []) as Array<{ vehicle_id: string; generation_status: string; current_document_id: string | null; updated_at: string | null }>) {
            existing.set(r.vehicle_id, {
              status: String(r.generation_status || ""),
              documentId: r.current_document_id ?? null,
              updatedAt: r.updated_at ?? null,
            });
          }
        }
        rows = rows.filter((r) => {
          const rec = existing.get(r.id);
          if (!rec) return true;
          // Every row here is an in-stock listing, so an ARCHIVED record means
          // the car came back or was promoted: it re-enters, it is not settled.
          if (rec.status === "ARCHIVED") return true;
          if (SWEEP_NEVER_RERUN_STATUSES.has(rec.status)) return false;
          if (rec.status === "REVIEW_REQUIRED") {
            // A REVIEW_REQUIRED record with no filed document is not a pending
            // human decision — nothing was ever produced to decide on. It is a
            // pipeline blocked upstream (ineligible, template unresolved, no
            // passport slug), which is precisely the population that can never
            // self-heal once the underlying data is fixed. Those are swept. One
            // that DOES hold a document is a manager's draft, and re-rendering
            // it under them is a decision the sweep does not get to make.
            return includeReview || !onlyMissing || !rec.documentId;
          }
          if (SWEEP_INFLIGHT_STATUSES.has(rec.status)) {
            const age = Date.now() - Date.parse(rec.updatedAt || "");
            return !Number.isFinite(age) ? false : age > SWEEP_INFLIGHT_STALE_MS;
          }
          return onlyMissing ? SWEEP_RETRYABLE_STATUSES.has(rec.status) : true;
        });
        // Least recently attempted first. A run can stop before it reaches
        // the end of the list, and a car that lands back in review without a
        // document stays on the list, so newest-listing-first order spent
        // every run on the same blocked cars and never reached the rest.
        const attemptedAt = (id: string) => {
          const t = Date.parse(existing.get(id)?.updatedAt || "");
          return Number.isFinite(t) ? t : 0;
        };
        rows = rows.map((r, i) => ({ r, i, t: attemptedAt(r.id) }))
          .sort((a, b) => a.t - b.t || a.i - b.i)
          .map((x) => x.r);
      }

      if (!rows.length) {
        return json({ success: true, total: 0, processed: 0, remaining: 0, note: "Nothing to sweep." });
      }

      // Single-runner. The pipeline this drives files documents, writes
      // storage objects and can reach a paid provider, so two overlapping
      // sweeps would do — and be billed for — the same work twice. Taken only
      // once the worklist is known, so a failed query can never leak the lock.
      const { data: acquired } = await admin.rpc("try_acquire_service_lock", {
        _key: SWEEP_LOCK_KEY,
        _ttl_seconds: SWEEP_LOCK_TTL_SECONDS,
        _holder: tenantId || "all_tenants",
      });
      if (acquired === false) {
        return json({ success: true, skipped: "already_running", total: rows.length });
      }
      const releaseSweepLock = async () => {
        try { await admin.rpc("release_service_lock", { _key: SWEEP_LOCK_KEY }); }
        catch { /* the TTL expiry is the backstop */ }
      };

      const sync = !!body.sync;
      const worker = async () => {
        const deadline = Date.now() + SWEEP_BUDGET_MS;
        let processed = 0, generated = 0, published = 0, skipped = 0, failed = 0;
        // Bounded provider spend per sweep run. Explicitly overridable so an
        // admin can drain a backlog deliberately.
        let fetchBudget = Math.max(0, Number(body.fetch_limit ?? 25));
        const statuses: Record<string, number> = {};
        try {
          for (const row of rows) {
            if (Date.now() >= deadline) break;
            processed++;
            try {
              // A sweep that may never fetch could not make a PENDING_DATA
              // record progress: it re-entered the same "awaiting_build_sheet"
              // branch four times a night, forever, for every undecoded car.
              // The decode is now durable (the feed sync no longer wipes it),
              // so acquiring a missing sheet is a one-time cost per VIN rather
              // than a nightly one — but it is still money, so it is bounded
              // per run and never forces, so no review decision is overridden.
              // Automatic, not operator, fetching: primary inventory only,
              // every policy gate, and the per-VIN cooldowns. The run budget
              // is charged for every provider attempt, fruitful or not.
              const mayFetch = fetchBudget > 0 && (!callerTenants || can(String(row.tenant_id), "refresh_neovin"));
              const res = await orchestrateVehicle(admin, req, String(row.tenant_id), row.id, {
                reason: String(body.reason || "nightly_sweep"),
                autoFetch: mayFetch,
              });
              if (res.source_fetch_attempted === true) fetchBudget--;
              // The sweep has no caller to record its verdict, so it files it.
              if (row.vin && !res.skipped?.toString().match(/^(archived|superseded|failed_permanent|listing_not_found|tenant_mismatch|retry_budget_exhausted)$/)) {
                await ledger(admin, String(row.tenant_id), String(row.vin).toUpperCase(), "factory_sticker", stickerOutcome(res), row.id, { via: "orchestrate_sweep" });
              }
              const outcome = String(res.status || res.skipped || (res.error ? "error" : "unknown"));
              statuses[outcome] = (statuses[outcome] || 0) + 1;
              if (res.error) failed++;
              else if (res.skipped) skipped++;
              else {
                generated++;
                if (res.published === true) published++;
              }
            } catch { failed++; }
          }
        } finally {
          await releaseSweepLock();
        }
        return { processed, generated, published, skipped, failed, statuses };
      };

      if (sync) {
        const r = await worker();
        return json({ success: true, total: rows.length, ...r, remaining: Math.max(0, rows.length - r.processed) });
      }
      // Callers (cron's http_post, the admin button) have short deadlines a 90s
      // inline sweep blows past. Ack immediately and finish in the background.
      // deno-lint-ignore no-explicit-any
      const er = (globalThis as any).EdgeRuntime;
      if (er && typeof er.waitUntil === "function") er.waitUntil(worker());
      else worker();
      return json({
        success: true, started: true, total: rows.length,
        scope: tenantId || "all_tenants",
        note: "Sweep running in background; re-invoke to see remaining.",
      });
    }

    // Operator-run refresh of settled stickers (the nightly sweep never
    // re-renders them). Preview unless dry_run is false; saved data only; a
    // version that fails auto-publish waits for review, the old one stays live.
    if (action === "refresh_published") {
      if (!can(tenantId, "regenerate")) return json({ error: "insufficient_permission" }, 403);
      const dryRun = body.dry_run !== false;
      const limit = clampRefreshLimit(body.limit);
      const includeReview = body.include_review === true;
      const statuses: string[] = [...SETTLED_REFRESH_STATUSES, ...(includeReview ? ["REVIEW_REQUIRED"] : [])];

      const records: RefreshRecordRow[] = [];
      for (let from = 0; from < SWEEP_MAX_ROWS; from += 1000) {
        const { data, error } = await admin.from("factory_sticker_records")
          .select("id, vehicle_id, tenant_id, vin, generation_status, renderer_version, current_document_id, updated_at")
          .eq("tenant_id", tenantId).in("generation_status", statuses)
          .order("updated_at", { ascending: true }).range(from, from + 999);
        if (error) return json({ error: "records_unavailable", detail: String(error.message).slice(0, 300) }, 500);
        records.push(...((data || []) as RefreshRecordRow[]));
        if ((data || []).length < 1000) break;
      }
      const listings: RefreshListingRow[] = [];
      for (let i = 0; i < records.length; i += 200) {
        const ids = records.slice(i, i + 200).map((r) => r.vehicle_id);
        const { data, error } = await admin.from("vehicle_listings")
          .select("id, status, archived_at").eq("tenant_id", tenantId).in("id", ids);
        if (error) return json({ error: "listings_unavailable", detail: String(error.message).slice(0, 300) }, 500);
        listings.push(...((data || []) as RefreshListingRow[]));
      }
      const work = selectPublishedRefreshWorklist(records, listings, {
        currentRenderer: FACTORY_STICKER_RENDERER_VERSION, limit, includeReview,
      });
      const summary = {
        renderer: FACTORY_STICKER_RENDERER_VERSION,
        total: work.total, by_status: work.byStatus, by_renderer: work.byRenderer,
      };
      if (dryRun) {
        return json({
          success: true, dry_run: true, ...summary,
          next_batch: work.batch.map((r) => ({ vin: r.vin, status: r.generation_status, renderer_version: r.renderer_version })),
        });
      }
      if (!work.batch.length) return json({ success: true, dry_run: false, ...summary, processed: 0, remaining: 0, results: [] });

      const { data: acquired } = await admin.rpc("try_acquire_service_lock", {
        _key: SWEEP_LOCK_KEY, _ttl_seconds: REFRESH_LOCK_TTL_SECONDS, _holder: `refresh_published:${tenantId}`,
      });
      if (acquired === false) return json({ success: false, skipped: "already_running" }, 409);

      const deadline = Date.now() + REFRESH_BUDGET_MS;
      const notes = `Batch refresh to renderer ${FACTORY_STICKER_RENDERER_VERSION}`;
      const results: Array<Record<string, unknown>> = [];
      try {
        for (const row of work.batch) {
          if (Date.now() >= deadline) break;
          try {
            if (row.id) await audit(admin, tenantId, "factory_sticker.batch_refresh_requested", row.id, {
              vin: row.vin, reason_notes: notes, prior_renderer: row.renderer_version,
              user_id: callerUserId, via: "refresh_published",
            });
            // One car per invocation: ten renders in one call hit the CPU cap (546).
            const resp = await fetch(`${SUPABASE_URL}/functions/v1/factory-sticker-orchestrate`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}` },
              body: JSON.stringify({
                action: "regenerate", tenant_id: tenantId, vehicle_id: row.vehicle_id,
                reason_code: "other", reason_notes: notes, data_source: "reuse",
              }),
              signal: AbortSignal.timeout(PER_CAR_TIMEOUT_MS),
            });
            const res = await resp.json().catch(() => ({})) as Record<string, unknown>;
            results.push({
              vin: row.vin, before: row.generation_status, http: resp.status,
              status: res.status ?? res.skipped ?? null,
              published: res.published === true, blocker: res.blocker_code ?? null,
              error: res.error ? String(res.error).slice(0, 200) : (resp.ok ? null : `http_${resp.status}`),
              outcome: res.outcome ?? null,
            });
          } catch (e) {
            results.push({ vin: row.vin, before: row.generation_status, error: String((e as Error)?.message || e).slice(0, 200) });
          }
        }
      } finally {
        try { await admin.rpc("release_service_lock", { _key: SWEEP_LOCK_KEY }); } catch { /* TTL backstop */ }
      }
      return json({
        success: true, dry_run: false, ...summary,
        processed: results.length, remaining: Math.max(0, work.total - results.length), results,
      });
    }

    if (action === "refresh_truth") {
      const { data: listing } = await admin.from("vehicle_listings")
        .select("*").eq("tenant_id", tenantId).eq("id", vehicleId).maybeSingle();
      if (!listing) return json({ error: "listing_not_found" }, 404);
      // Reads what is already saved; it never calls a provider, so it can
      // never spend money.
      const result = await refreshVehicleTruth(admin, tenantId, listing);
      return json({ success: true, ...result });
    }

    if (action === "template_options") {
      const { data: record } = await admin.from("factory_sticker_records")
        .select("id, canonical_oem_id, normalized_data_json, qa_metadata")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
      const normalized = (record?.normalized_data_json || {}) as { identity?: { make?: string; year?: string } };
      // Fall back to the vehicle record when the pipeline has not normalized
      // yet, so a vehicle awaiting its build sheet still shows its real brand.
      const fallback = await identityFromListing(admin, tenantId, vehicleId);
      const normalizedYear = Number(normalized.identity?.year);
      const year = Number.isFinite(normalizedYear) ? normalizedYear : fallback.year;
      const sel = selectOemTemplate({
        canonicalMake: normalized.identity?.make ?? fallback.make,
        modelYear: year ?? null,
      });
      const meta = (record?.qa_metadata || {}) as Record<string, unknown>;
      return json({
        success: true,
        canonical_make: sel.canonicalMake,
        automatic_template_key: sel.templateKey,
        current_override: (meta.template_override as Record<string, unknown> | undefined) ?? null,
        options: listCompatibleTemplates(sel.canonicalMake, year ?? null),
        resolved_from: normalized.identity?.make ? "normalized_data" : "vehicle_record",
      });
    }

    if (action === "set_template") {
      if (!can(tenantId, "edit_permitted_fields")) return json({ error: "insufficient_permission" }, 403);
      const requested = String(body.template_key || "").trim();
      const overrideReason = String(body.reason_notes || "").trim();
      if (!overrideReason) return json({ error: "reason_notes_required" }, 400);
      const { data: record } = await admin.from("factory_sticker_records")
        .select("id, vin, canonical_oem_id, normalized_data_json, qa_metadata")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
      if (!record) return json({ error: "record_not_found" }, 404);
      const normalized = (record.normalized_data_json || {}) as { identity?: { make?: string; year?: string } };
      const fallbackIdentity = await identityFromListing(admin, tenantId, vehicleId);
      const normalizedYear = Number(normalized.identity?.year);
      const modelYear = Number.isFinite(normalizedYear) ? normalizedYear : fallbackIdentity.year;
      const sel = selectOemTemplate({
        canonicalMake: normalized.identity?.make ?? fallbackIdentity.make,
        modelYear,
      });
      // The canonical make governs, never the operator's pick: a request
      // for another manufacturer's template is refused here, server-side,
      // regardless of what the UI offered.
      const verdict = validateTemplateOverride(sel.canonicalMake, requested, modelYear);
      if (!verdict.allowed) {
        await audit(admin, tenantId, "factory_sticker.template_override_refused", record.id, {
          vin: record.vin, requested, reason: verdict.reason, user_id: callerUserId,
        });
        return json({ error: "incompatible_template", detail: verdict.reason }, 400);
      }
      const isAutomatic = verdict.option?.isAutomatic === true;
      await setRecord(admin, record.id, {
        qa_metadata: {
          ...(record.qa_metadata || {}),
          // Clearing the override restores automatic selection rather than
          // pinning the same value forever.
          template_override: isAutomatic ? null : {
            template_key: requested,
            layout_family: verdict.option?.layoutFamily ?? null,
            theme_version: verdict.option?.themeVersion ?? null,
            reason: overrideReason,
            set_by: callerUserId,
            set_at: new Date().toISOString(),
          },
        },
      });
      await audit(admin, tenantId, "factory_sticker.template_manually_changed", record.id, {
        vin: record.vin, requested, automatic_template_key: sel.templateKey,
        cleared: isAutomatic, reason: overrideReason, user_id: callerUserId,
      });
      return json({
        success: true, record_id: record.id, template_key: requested,
        cleared: isAutomatic,
        note: "Regenerate the sticker to apply the template change as a new version.",
      });
    }

    if (action === "unpublish") {
      if (!can(tenantId, "unpublish")) return json({ error: "insufficient_permission" }, 403);
      const { data: record } = await admin.from("factory_sticker_records")
        .select("id, generation_status, current_document_id, vin")
        .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).maybeSingle();
      if (!record) return json({ error: "record_not_found" }, 404);
      const now = new Date().toISOString();
      if (record.current_document_id) {
        await admin.from("generated_documents").update({
          document_status: "pending_approval", updated_at: now,
        }).eq("id", record.current_document_id);
      }
      await setRecord(admin, record.id, {
        generation_status: "REVIEW_REQUIRED", review_required: true,
        review_reason: "manual_unpublish", published_at: null,
        reviewed_by: callerUserId, reviewed_at: now,
      });
      await audit(admin, tenantId, "factory_sticker.unpublished", record.id,
        { vin: record.vin, document_id: record.current_document_id, user_id: callerUserId });
      return json({ success: true, record_id: record.id, status: "REVIEW_REQUIRED" });
    }

    return json({ error: `unknown action: ${action}` }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || "unknown error" }, 500);
  }
});
