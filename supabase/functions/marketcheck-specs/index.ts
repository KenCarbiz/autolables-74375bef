// ──────────────────────────────────────────────────────────────────────
// marketcheck-specs — on-demand VIN specs/options decode. The nightly
// inventory sync carries only a partial option set; this pulls the full
// factory build sheet (installed options + standard equipment + features)
// for a single VIN from MarketCheck's VIN Decoder, then merges the result
// into vehicle_listings.mc_attributes so the vehicle file and the window
// sticker can list every option.
//
// Body: { vin, tenant_id?, vehicle_id? }
// ──────────────────────────────────────────────────────────────────────
import { json, preflight } from "../_shared/http.ts";
import { adminClient, SERVICE_KEY } from "../_shared/supabase.ts";
import { schedulerSecretValid } from "../_shared/schedulerAuth.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { flat, structuredSheet } from "../_shared/neovinSheet.ts";
import { describeShape, detectDrift, detectExtractionLoss, shapeHash, type DriftFinding } from "../_shared/payloadShape.ts";
import { isUsableBuildSheet } from "../_shared/factorySticker/lib/autoGeneration.ts";
import { loadInventoryScope } from "../_shared/stickerScope.ts";
import {
  captureNeovinResponse, raiseVehicleException, redactSecrets, requestTierOf, sanitizeEndpoint, sourceSnapshotOf,
  type CaptureResult,
} from "../_shared/neovinCapture.ts";
import { decodedFactsFrom, liftedFromSheet, listingCountryOf, recoverListingFromSnapshots } from "../_shared/neovinRecovery.ts";
import { NEOVIN_PARSER_VERSION } from "../_shared/neovinExtract.ts";

const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const MC_BASE = "https://api.marketcheck.com/v2";

const validVin = (vin: string) => /^[A-HJ-NPR-Z0-9]{17}$/i.test(vin);

// Extraction-loss reasons that mean our parser dropped what the provider
// sent. installed_code_without_detail is the provider's gap, not ours.
const PARSER_LOSS_REASONS = new Set(["installed_code_lost", "package_not_routed", "warranty_lost", "base_msrp_lost"]);

// What the shape ledger and the drift exception keep of a finding: reason
// codes, paths and counts. `detail` can name option codes, so it stays out.
const ledgerFinding = (f: DriftFinding) => ({
  kind: f.kind, ...(f.reason ? { reason: f.reason } : {}), ...(f.path ? { path: f.path } : {}),
  ...(f.count != null ? { count: f.count } : {}),
});

// Pull every array that looks like an option/equipment/feature list out of a
// decode payload, wherever MarketCheck nests it (the shape varies by plan).
// deno-lint-ignore no-explicit-any
function extractLists(raw: any): { options: string[]; features: string[] } {
  const options = new Set<string>();
  const features = new Set<string>();
  const OPTION_KEYS = /(^|_)(installed_options|options|optional_equipment|installed_equipment|packages|accessories)($|_)/i;
  const FEATURE_KEYS = /(^|_)(standard_equipment|standard_features|features|high_value_features|equipment|specifications)($|_)/i;

  // deno-lint-ignore no-explicit-any
  const walk = (node: any, keyHint = "") => {
    if (node == null) return;
    if (Array.isArray(node)) {
      const isOpt = OPTION_KEYS.test(keyHint);
      const isFeat = FEATURE_KEYS.test(keyHint);
      for (const item of node) {
        const name = flat(item);
        if (name) {
          if (isOpt) options.add(name);
          else if (isFeat) features.add(name);
          else features.add(name); // unlabeled list → treat as a feature
        } else if (item && typeof item === "object") {
          walk(item, keyHint);
        }
      }
      return;
    }
    if (typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        // Options/equipment sometimes arrive as a single delimited string
        // (e.g. "Heated Seats, Sunroof, …") rather than an array — split those.
        if (typeof v === "string" && v.trim() && (OPTION_KEYS.test(k) || FEATURE_KEYS.test(k))) {
          const isOpt = OPTION_KEYS.test(k);
          v.split(/[,;|]/).map((s) => s.trim()).filter(Boolean).forEach((s) => (isOpt ? options : features).add(s));
        } else if (Array.isArray(v) || (v && typeof v === "object")) walk(v, k);
      }
    }
  };
  walk(raw);
  return { options: [...options], features: [...features] };
}

// Candidate MarketCheck VIN-decode endpoints — the specs/options path differs
// across API generations, so we try each until one answers.
const specEndpoints = (vin: string): string[] => {
  const k = encodeURIComponent(MC_KEY);
  const v = encodeURIComponent(vin);
  return [
    // NeoVIN carries the full installed options / equipment / features list —
    // the basic decoder returns core specs but no per-vehicle equipment.
    //
    // Ask for THIS VIN's build first. `include_generic=true` tells NeoVIN to
    // substitute typical-for-trim specs whenever it cannot fully decode the
    // VIN, so sending it on the first call means we never learn which VINs
    // were genuinely decodable — and a generic match can never carry real
    // base MSRP, destination charge or per-vehicle options. The generic
    // fallback is still tried, but only after the strict decode came back
    // empty, so a decodable VIN always yields real build data.
    `${MC_BASE}/decode/car/neovin/${v}/specs?api_key=${k}`,
    `${MC_BASE}/decode/car/neovin/${v}/specs?api_key=${k}&include_generic=true`,
    `${MC_BASE}/decode/car/${v}/specs?api_key=${k}`,
    `${MC_BASE}/decode/car/${v}?api_key=${k}`,
  ];
};

Deno.serve(async (req) => {
  const pf = preflight(req); if (pf) return pf;
  if (!MC_KEY) return json(200, { ok: false, error: "not_configured", note: "Set MARKETCHECK_API_KEY_1" });

  const admin = adminClient();

  const body = await req.json().catch(() => ({}));
  const vin = String(body.vin || "").toUpperCase().trim();
  const tenantId: string | null = body.tenant_id || null;
  const vehicleId: string | null = body.vehicle_id || null;
  if (!validVin(vin)) return json(400, { ok: false, error: "invalid_vin" });

  // ── Auth gate: service-role or the scheduler secret (launch dispatcher)
  // bypasses; otherwise require a signed-in tenant member or platform admin
  // for the requested tenant.
  const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const isServiceCaller = (!!SERVICE_KEY && auth === SERVICE_KEY) || (await schedulerSecretValid(req, admin));
  let isPlatformAdmin = false;
  if (!isServiceCaller) {
    const { data: ures, error: uerr } = await admin.auth.getUser(auth);
    const userId = ures?.user?.id;
    if (uerr || !userId) return json(401, { ok: false, error: "authentication required" });
    if (!tenantId) return json(400, { ok: false, error: "tenant_id required" });
    const { data: isAdmin } = await admin.from("user_roles")
      .select("role").eq("user_id", userId).eq("role", "admin").maybeSingle();
    isPlatformAdmin = !!isAdmin;
    if (!isAdmin) {
      const { data: membership } = await admin.from("tenant_members")
        .select("tenant_id").eq("user_id", userId).eq("tenant_id", tenantId).not("accepted_at", "is", null).maybeSingle();
      if (!membership) return json(403, { ok: false, error: "not a member of this tenant" });
      // Paid lookups need the dealership's AutoLabels plan to be active.
      const { data: ents } = await admin.from("app_entitlements")
        .select("status").eq("tenant_id", tenantId).eq("app_slug", "autolabels").in("status", ["active", "trial"]).limit(1);
      if (!(ents || []).length) return json(403, { ok: false, error: "plan_required" });
    }
    if (vehicleId) {
      const { data: ownedVehicle } = await admin.from("vehicle_listings")
        .select("id, tenant_id").eq("id", vehicleId).eq("tenant_id", tenantId).maybeSingle();
      if (!ownedVehicle && !isPlatformAdmin) {
        return json(403, { ok: false, error: "vehicle does not belong to this tenant" });
      }
    }
  }


  // ── The exact listing this decode belongs to ───────────────────────
  // Named by vehicle_id when the caller has one. Otherwise the tenant's
  // in-stock row for the VIN, never an arbitrary one: a build sheet saved on
  // an archived or duplicate row is invisible to the sticker that needs it.
  // deno-lint-ignore no-explicit-any
  let target: { id: string; mc_attributes: any; row?: any } | null = null;
  if (vehicleId || tenantId) {
    try {
      let sel = admin.from("vehicle_listings").select("id, tenant_id, vin, mc_attributes, archived_at, updated_at, status, owning_store_id, dealer_snapshot");
      if (vehicleId) {
        sel = sel.eq("id", vehicleId);
        if (tenantId) sel = sel.eq("tenant_id", tenantId);
      } else {
        sel = sel.eq("vin", vin).eq("tenant_id", tenantId);
      }
      const { data: rows } = await sel.order("archived_at", { ascending: false, nullsFirst: true })
        .order("updated_at", { ascending: false }).limit(1);
      // A row for another VIN is never this decode's target: its sheet and
      // its saved responses would describe a different vehicle.
      if (rows && rows[0] && String(rows[0].vin || vin).toUpperCase() === vin) {
        target = { id: rows[0].id, mc_attributes: rows[0].mc_attributes, row: rows[0] };
      }
    } catch { /* no target: the decode still answers, nothing is saved */ }
  }

  // Every read and write below is scoped to the listing's tenant: the
  // caller's tenant, or for a service call naming only the vehicle, the
  // listing's own.
  const scopeTenant: string | null = tenantId ?? (target?.row?.tenant_id as string | undefined) ?? null;
  const listingQuery = (cols: string) => {
    let q = admin.from("vehicle_listings").select(cols).eq("id", target!.id);
    if (scopeTenant) q = q.eq("tenant_id", scopeTenant);
    return q;
  };

  // Verifies the sheet is actually on the listing after the write, so a
  // caller never starts a sticker on data that never landed. With a hash, the
  // sheet must be the one extracted from that response.
  const verifySaved = async (expectedHash: string | null = null): Promise<boolean> => {
    if (!target) return false;
    const { data, error } = await listingQuery("mc_attributes").maybeSingle();
    const sheet = (data?.mc_attributes as Record<string, unknown> | null)?.build_sheet as Record<string, unknown> | undefined;
    if (error || !isUsableBuildSheet(sheet)) return false;
    return expectedHash === null || ((sheet?.source_snapshot ?? {}) as Record<string, unknown>).payload_hash === expectedHash;
  };

  // Records why this VIN has no sheet yet, so the automatic paths can wait
  // out a refusal instead of asking again on every pass.
  const stampOutcome = async (code: string) => {
    if (!target) return;
    try {
      const { data } = await listingQuery("mc_attributes").maybeSingle();
      const fresh = ((data?.mc_attributes ?? target.mc_attributes) || {}) as Record<string, unknown>;
      let upd = admin.from("vehicle_listings").update({
        mc_attributes: { ...fresh, specs_last_outcome: { code, at: new Date().toISOString() } },
      }).eq("id", target.id);
      if (scopeTenant) upd = upd.eq("tenant_id", scopeTenant);
      await upd;
    } catch { /* the cooldown is a courtesy; the policy gates still hold */ }
  };

  // ── Reuse before buying ─────────────────────────────────────────────
  // reuse_saved: an automatic caller wants a usable sheet, not a new
  // purchase. The listing's own sheet answers first; a sheet from an older
  // parser, or one that names no saved response, is rebuilt from the best
  // saved response for the same tenant and VIN (neovinRecovery.ts), and the
  // old sheet stays when the rebuild is unusable or does not land.
  if (body.reuse_saved === true && target) {
    const savedSheet = (target.mc_attributes || {})?.build_sheet;
    const captured = (sheet: unknown) => {
      const ss = ((sheet as Record<string, unknown> | null)?.source_snapshot ?? null) as Record<string, unknown> | null;
      return !!ss?.id && ss.capture_status !== "failed";
    };
    if (scopeTenant) {
      const rec = await recoverListingFromSnapshots(admin, {
        tenantId: scopeTenant, vehicleId: target.id, vin, mc: (target.mc_attributes || {}) as Record<string, unknown>,
        listingCountry: listingCountryOf(target.row ?? {}),
      });
      if (rec.sheet) {
        const source = rec.status === "rebuilt" ? "snapshot" : "listing";
        return json(200, {
          ok: true, vin, reused: source,
          factory_data: { usable: true, saved: true, persisted: captured(rec.sheet), source, listing_id: target.id },
          source_evidence: rec.evidence,
        });
      }
      if (rec.status === "persistence_failed") {
        return json(200, {
          ok: false, vin, reused: "snapshot", error: "persist_failed", retryable: true,
          factory_data: { usable: true, saved: false, persisted: false, source: "snapshot", listing_id: target.id, detail: rec.evidence.detail },
          source_evidence: rec.evidence,
        });
      }
    } else if (isUsableBuildSheet(savedSheet)) {
      return json(200, {
        ok: true, vin, reused: "listing",
        factory_data: { usable: true, saved: true, persisted: captured(savedSheet), source: "listing", listing_id: target.id },
      });
    }
  }

  // Automatic callers (reuse_saved) buy decodes for primary inventory only.
  // Secondary, shared and competitor inventory never starts this spend, and
  // an automatic decode with no listing to save to is pointless spend.
  if (body.reuse_saved === true) {
    if (!target || !tenantId) return json(200, { ok: false, error: "not_primary_inventory", policy_reason: "no_listing", retryable: false });
    const scope = await loadInventoryScope(admin, tenantId, target.row ?? {});
    if (!scope.primary) {
      return json(200, { ok: false, error: "not_primary_inventory", policy_reason: scope.scope, retryable: false });
    }
  }

  const tried: { url: string; status: number | string }[] = [];
  // deno-lint-ignore no-explicit-any
  let payload: any = null;
  let endpoint = "";
  // Every successful JSON response is archived as soon as it is parsed, before
  // it is probed or chosen, so a response that loses the selection is still
  // kept. `selectedCapture` is the archive of the response that was chosen.
  const captures: Array<CaptureResult & { http_status: number }> = [];
  let selectedCapture: CaptureResult | null = null;
  // NeoVIN (endpoint 0) carries the equipment breakout but is the slow, heavy
  // call — a tight timeout makes it fall through to the basic decoder that
  // returns core specs with ZERO equipment, which then writes options=null and
  // finalizes the car with no features. Give NeoVIN 30s; keep the basic
  // fallbacks short. And never let an equipment-less payload win while a later
  // endpoint might still carry equipment: only break early when the payload
  // actually has options/features; otherwise keep it as a fallback and try the
  // next endpoint, settling for the specs-only payload only if nothing better answers.
  const endpoints = specEndpoints(vin);
  // Whether this VIN was actually asked for its OWN build. A timeout is not
  // an answer, so it does not count — otherwise a slow call would retire the
  // VIN to the generic fallback permanently.
  let strictAttempted = false;
  // A provider REFUSAL is not an answer about the VIN. 401/403/429 mean the
  // account is out of quota, unauthorized or throttled — the same VIN would
  // decode perfectly tomorrow. Collapsing that into "no_endpoint_matched"
  // makes it indistinguishable from "this VIN has no build data", and the
  // sweeps then burn one of only MAX_SPEC_ATTEMPTS on it. Three quota days in
  // a row would retire a decodable VIN permanently.
  let providerRefused: number | null = null;
  // The month's budget said no: retryable, never an attempt spent on the VIN.
  let budgetDenied = false;
  let refusal: { error: string; policy_reason: string | null } | null = null;
  for (let i = 0; i < endpoints.length; i++) {
    const url = endpoints[i];
    const isNeovin = url.includes("/neovin/");
    try {
      // Both NeoVIN calls are the slow, heavy ones; only the basic decoder
      // fallbacks get the short timeout.
      const gate = await admitProviderCall(admin, { url, caller: "marketcheck-specs", tenantId, vin });
      if (!gate.admitted) {
        budgetDenied = true;
        // Named, not collapsed: a primary-store policy refusal, a budget cap
        // and an account reservation each need a different fix.
        refusal = gate.reason === "call_policy"
          ? { error: "policy_denied", policy_reason: gate.policyReason ?? null }
          : gate.reason === "store_policy"
            ? { error: "store_policy_denied", policy_reason: gate.policyReason ?? null }
            : gate.reason === "account_quota"
              ? { error: "account_quota", policy_reason: gate.accountReason ?? null }
              : { error: "budget_denied", policy_reason: String(gate.reason ?? "") || null };
        break;
      }
      const res = await fetch(url, { signal: AbortSignal.timeout(isNeovin ? 30000 : 12000) })
        .catch(async (e) => { await recordProviderCall(admin, gate.eventId, null); throw e; });
      await recordProviderCall(admin, gate.eventId, res.status, res.status === 429 ? await res.clone().text().catch(() => "") : null);
      tried.push({ url: sanitizeEndpoint(url), status: res.status });
      if (i === 0) strictAttempted = true;
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        providerRefused = res.status;
        continue;
      }
      if (!res.ok) continue;
      const responseText = await res.text().catch(() => null);
      let data: unknown = null;
      try { data = responseText ? JSON.parse(responseText) : null; } catch { data = null; }
      if (data == null) continue;
      const capture = await captureNeovinResponse(admin, {
        tenantId: scopeTenant, vehicleId: target?.id ?? vehicleId, vin, url,
        requestTier: requestTierOf(url), httpStatus: res.status, payload: data, responseText,
        fetchedAt: new Date().toISOString(), context: { caller: "marketcheck-specs", attempt: i },
      });
      captures.push({ ...capture, http_status: res.status });
      if (capture.status === "failed") {
        console.error(`neovin capture failed for ${vin} (${capture.endpoint}): ${capture.errorCode} ${capture.error ?? ""}`);
      }
      const probe = extractLists(data);
      if (probe.options.length || probe.features.length) { payload = data; endpoint = capture.endpoint; selectedCapture = capture; break; }
      if (!payload) { payload = data; endpoint = capture.endpoint; selectedCapture = capture; } // keep specs-only as a fallback, keep looking
    } catch (e) {
      tried.push({ url: sanitizeEndpoint(url), status: "timeout_or_network" });
      console.warn(`marketcheck-specs ${vin}: ${redactSecrets((e as Error)?.message ?? e)}`);
    }
  }

  if (!payload) {
    if (budgetDenied) {
      const r = refusal ?? { error: "budget_denied", policy_reason: null };
      await stampOutcome(r.error);
      return json(200, { ok: false, ...r, retryable: true, tried });
    }
    // Retryable: the caller must NOT spend a decode attempt on this, and must
    // not finalize the vehicle as having no equipment.
    if (providerRefused !== null) {
      // Name the actual status. Calling every refusal "quota exhausted" sent
      // us chasing a billing problem that did not exist: 401 is credentials,
      // 403 is plan scope on that endpoint, 429 is rate. They need different
      // responses and must never be reported as one thing.
      const kind = providerRefused === 429 ? "provider_rate_limited"
        : providerRefused === 401 ? "provider_unauthorized"
        : "provider_forbidden";
      await stampOutcome(kind);
      return json(200, {
        ok: false, error: kind, retryable: true,
        provider_status: providerRefused, tried,
      });
    }
    // Every endpoint timed out: the provider never answered about this VIN.
    if (tried.length && tried.every((t) => t.status === "timeout_or_network")) {
      await stampOutcome("provider_timeout");
      return json(200, { ok: false, error: "provider_timeout", retryable: true, tried });
    }
    return json(200, { ok: false, error: "no_endpoint_matched", tried });
  }

  // The selected response was archived in the loop above, before it was
  // probed or chosen (neovinCapture.ts). A failed archive is its own state:
  // the decode may still be saved, marked capture_status "failed" so the
  // sticker gate holds it for review, and it is never reported as persisted.
  const capture = selectedCapture!;
  const captureConfirmed = capture.status === "stored" || capture.status === "deduplicated";
  const failedCaptures = captures.filter((c) => c.status === "failed");

  const { options, features } = extractLists(payload);
  // Unwrap first: the merge below already knew the payload may be wrapped
  // (`payload.build || payload`), but structuredSheet was handed the outer
  // object, so on a wrapped response every key it reads was one level too
  // shallow and it returned null.
  // deno-lint-ignore no-explicit-any
  const build = (payload.build || payload) as any;
  const parsedSheet = structuredSheet(build) ?? structuredSheet(payload);
  // Which request produced this record, so a reader never takes a basic
  // decoder answer or an include_generic fallback for a strict NeoVIN decode.
  const requestTier = capture.requestTier ?? "basic_decoder";
  const sheet: Record<string, unknown> | null = parsedSheet
    ? {
      ...parsedSheet, request_tier: requestTier, ...(requestTier === "basic_decoder" ? { source: "basic_decode" } : {}),
      decoded_at: capture.fetchedAt,
      source_snapshot: sourceSnapshotOf(capture),
    }
    : null;
  const stickerSufficient = !!sheet && sheet.sticker_sufficient !== false;

  // Shape drift alarm. We have always captured the raw response and never
  // examined it, so the day NeoVIN changed shape we found out from a dealer
  // asking why a sticker said "no factory build data" for a car the provider
  // had answered 200 for. This asks the one question that separates the two
  // cases: did the provider send nothing (a coverage gap — stop retrying), or
  // did it send something we failed to read (our bug — never re-buy it)?
  // A sheet that kept only part of what was sent is the third case: those
  // findings go to the ledger and, when the loss is ours, to the exception.
  // Best-effort: an alarm must never fail the decode it is watching.
  try {
    const shape = describeShape(build);
    const hash = await shapeHash(shape);
    const loss = detectExtractionLoss(payload, sheet);
    const { data: seen } = await admin.rpc("record_provider_payload_shape", {
      _provider: "marketcheck_neovin",
      _endpoint: endpoint || "decode-neovin",
      _shape_hash: hash,
      _key_names: shape.keys,
      _dependency_types: shape.dependencyTypes,
      _findings: loss.map(ledgerFinding),
      _parse_failed: !sheet,
      _sample_vin: vin,
    });
    const row = Array.isArray(seen) ? seen[0] as { is_new?: boolean; prior_keys?: string[] } : null;
    const drift = detectDrift(shape, { parsedSheet: !!sheet, priorKeys: row?.prior_keys ?? null });
    const ourLoss = loss.filter((f) => PARSER_LOSS_REASONS.has(f.reason ?? ""));
    // A new shape raises once per shape, not once per vehicle; a parser loss
    // is about this vehicle's sheet and raises for it.
    if (scopeTenant && ((drift.length && row?.is_new) || ourLoss.length)) {
      const findings = [...drift, ...loss];
      await raiseVehicleException(admin, {
        tenant_id: scopeTenant, vin, vehicle_listing_id: target?.id ?? null, exception_type: "provider_payload_drift",
        severity: drift.some((f) => f.kind === "parse_failure") || ourLoss.length ? "high" : "medium",
        title: ourLoss.length ? "Decoded build sheet lost provider data" : "Provider response shape changed",
        explanation: (ourLoss.length
          ? "The NeoVIN response carried data the build sheet does not: "
          : "MarketCheck/NeoVIN returned a response shape this decoder has not seen before. ")
          + [...drift.map((f) => f.detail), ...loss.map((f) => `${f.reason} at ${f.path} (${f.count})`)].join(" · "),
        source_values: { shape_hash: hash, keys: shape.keys, findings: findings.map(ledgerFinding), endpoint, snapshot_id: capture.snapshotId },
        recommended_action: "Compare the stored neovin_snapshots payload for this VIN against the decoder's "
          + "expected keys. Equipment may be silently missing from window stickers until the decoder is updated.",
      });
      console.warn(`payload drift ${hash}: ${findings.map((f) => `${f.kind}${f.reason ? `/${f.reason}` : ""}`).join(" | ")}`);
    }
  } catch { /* the alarm is best-effort; it must never break the decode */ }

  if (failedCaptures.length && scopeTenant) {
    await raiseVehicleException(admin, {
      tenant_id: scopeTenant, vin, vehicle_listing_id: target?.id ?? null, exception_type: "neovin_capture_failed",
      severity: "high",
      title: "NeoVIN response was not archived",
      explanation: `The paid decode answered but ${failedCaptures.length} response(s) could not be saved to neovin_snapshots: `
        + failedCaptures.map((c) => `${c.requestTier ?? "unknown"} ${c.errorCode}: ${c.error ?? ""}`).join(" · "),
      source_values: {
        captures: failedCaptures.map((c) => ({ endpoint: c.endpoint, request_tier: c.requestTier, payload_hash: c.payloadHash, error_code: c.errorCode, http_status: c.http_status })),
        selected_capture_status: capture.status,
      },
      recommended_action: "Check that the neovin_snapshots capture migration is applied and the table accepts service-role "
        + "inserts. The window sticker for this VIN is held for review until its source response is archived; do not "
        + "re-buy the decode to fix this.",
    });
  }

  // Best-effort merge into mc_attributes so the file + sticker pick it up,
  // isolated so a missing column never fails the decode response.
  let persistError: string | null = null;
  let keptPrevious = false;
  const outcomeCode = !sheet ? "no_build_sheet" : !captureConfirmed ? "capture_failed" : !stickerSufficient ? "facts_only" : "ok";
  if (target) {
    try {
      // Re-read the exact row resolved above, so a feed write that landed
      // during the decode is merged rather than overwritten.
      const { data: freshRow, error: readErr } = await listingQuery("id, mc_attributes").maybeSingle();
      if (readErr) throw new Error(readErr.message);
      const row = freshRow ?? target;
      if (row) {
        const prev = (row.mc_attributes || {}) as Record<string, unknown>;
        // Backfill the decoded build fields (MPG, engine, drivetrain, …) too,
        // but only when present so we never null out good sync data.
        const fill: Record<string, unknown> = {};
        const setIf = (k: string, v: unknown) => { if (v != null && v !== "") fill[k] = v; };
        setIf("city_mpg", build.city_mpg);
        setIf("highway_mpg", build.highway_mpg);
        setIf("combined_mpg", build.combined_mpg);
        setIf("engine", build.engine);
        setIf("engine_size", build.engine_size);
        setIf("cylinders", build.cylinders);
        setIf("transmission", build.transmission_description ?? build.transmission);
        setIf("drivetrain", build.drivetrain);
        setIf("fuel_type", build.fuel_type);
        setIf("body_type", build.body_type);
        setIf("doors", build.doors);
        // NeoVIN exposes seating_capacity at the top level (basic decoder uses std_seating).
        setIf("std_seating", build.std_seating ?? build.seating_capacity);
        setIf("seating_capacity", build.seating_capacity);
        // When the equipment-capable NeoVIN endpoint actually answered, an empty
        // result means this vehicle genuinely has no decoded equipment — record
        // it as [] (decoded-empty) so it is distinguishable from null (never
        // decoded) and the backfill/sweep stop retrying it. If only the basic
        // decoder answered (NeoVIN timed out / 4xx'd), keep null so NeoVIN is
        // retried later rather than finalizing the car with no equipment.
        const neovinAnswered = endpoint.includes("neovin");
        // A usable sheet is never replaced by an unusable one (facts only,
        // generic, basic decoder); the new response is archived either way.
        const prevSheet = prev.build_sheet as Record<string, unknown> | null | undefined;
        keptPrevious = !!sheet && isUsableBuildSheet(prevSheet) && !isUsableBuildSheet(sheet);
        const nextSheet = sheet && !keptPrevious
          ? { ...sheet, ...(prevSheet && prevSheet.reviewed_overrides !== undefined ? { reviewed_overrides: prevSheet.reviewed_overrides } : {}) }
          : prevSheet ?? null;
        // Lift the extracted Monroney pricing and the extras NeoVIN has always
        // sent (warranty, options subtotal, MSRP variants, confidence,
        // dimensions, country, EV range, taxonomy) to the top level, where the
        // sticker normalizer and the truth layer read them.
        const lifted = keptPrevious ? {} : liftedFromSheet(sheet);
        const decodedFacts = neovinAnswered
          ? decodedFactsFrom(build, { snapshotId: capture.snapshotId, decodedAt: capture.fetchedAt, parserVersion: NEOVIN_PARSER_VERSION })
          : null;

        const merged = {
          ...prev,
          ...fill,
          ...lifted,
          ...(decodedFacts ? { decoded_facts: decodedFacts } : {}),
          options: options.length ? options : (neovinAnswered ? (prev.options ?? []) : (prev.options ?? null)),
          features: features.length ? features : (neovinAnswered ? (prev.features ?? []) : (prev.features ?? null)),
          build_sheet: nextSheet,
          // Records which decoder answered, so a generic match is never later
          // mistaken for manufacturer build data.
          ...(neovinAnswered ? { specs_source: "neovin" } : {}),
          // Records that this VIN was asked for its own build. Without it a
          // generic sheet would be re-decoded on every sweep forever; with
          // it, the retry happens exactly once.
          ...(strictAttempted ? { specs_strict_attempted: true } : {}),
          specs_decoded_at: new Date().toISOString(),
          specs_last_outcome: { code: outcomeCode, at: new Date().toISOString() },
        };
        let upd = admin.from("vehicle_listings").update({ mc_attributes: merged }).eq("id", row.id);
        if (scopeTenant) upd = upd.eq("tenant_id", scopeTenant);
        const { error: upErr } = await upd;
        if (upErr) persistError = redactSecrets(upErr.message).slice(0, 200);
      }
    } catch (e) { persistError = redactSecrets((e as Error)?.message || e).slice(0, 200); }
  }
  const usable = isUsableBuildSheet(sheet);
  const saved = usable && !keptPrevious && !persistError && await verifySaved(capture.payloadHash);
  // Fully persisted only when the raw response AND the listing write are both confirmed.
  const persisted = saved && captureConfirmed;
  if (persistError) console.error(`marketcheck-specs ${vin}: listing write failed: ${persistError}`);

  // Diagnostics: surface what the decoder actually returned so an empty result
  // can be told apart from an extraction miss (payloadKeys/buildKeys show the
  // shape; if these are rich but options/features are empty, the decode plan
  // simply doesn't include per-vehicle equipment for this VIN).
  return json(200, {
    ok: true, vin, endpoint, options, features,
    // What an automatic caller needs: is there a usable sheet, is it on the
    // listing, and is the response it came from archived. ok:true alone
    // never meant any of them.
    factory_data: {
      usable, saved, persisted, source: "provider", listing_id: target?.id ?? null,
      capture_status: capture.status,
      ...(usable ? {} : {
        reason: !sheet ? "no_build_sheet" : sheet.generic === true ? "generic_trim_match"
          : requestTier === "basic_decoder" ? "basic_decode_only" : !stickerSufficient ? "facts_only" : "not_usable",
      }),
      ...(keptPrevious ? { detail: "the saved usable sheet was kept; the new response is not usable" }
        : persistError ? { detail: persistError } : !target ? { detail: "no listing to save to" } : {}),
    },
    capture: {
      status: capture.status, snapshot_id: capture.snapshotId, payload_hash: capture.payloadHash,
      endpoint: capture.endpoint, request_tier: capture.requestTier, fetched_at: capture.fetchedAt,
      ...(capture.errorCode ? { error_code: capture.errorCode, error: capture.error } : {}),
    },
    captures: captures.map((c) => ({
      status: c.status, snapshot_id: c.snapshotId, payload_hash: c.payloadHash, endpoint: c.endpoint,
      request_tier: c.requestTier, http_status: c.http_status, ...(c.errorCode ? { error_code: c.errorCode } : {}),
    })),
    buildSheet: sheet ? {
      packages: (sheet.packages as unknown[]).length,
      options: (sheet.options as unknown[]).length,
      keyFeatureCategories: Object.keys(sheet.key_features as Record<string, unknown>).length,
      generic: sheet.generic,
      sticker_sufficient: stickerSufficient,
      parser_version: sheet.parser_version,
    } : null,
    optionCount: options.length + features.length, build,
    payloadKeys: payload && typeof payload === "object" ? Object.keys(payload) : [],
    buildKeys: build && typeof build === "object" ? Object.keys(build) : [],
  });
});
