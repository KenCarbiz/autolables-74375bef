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
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { flat, structuredSheet } from "../_shared/neovinSheet.ts";
import { describeShape, detectDrift, shapeHash } from "../_shared/payloadShape.ts";
import { isUsableBuildSheet } from "../_shared/factorySticker/lib/autoGeneration.ts";
import { loadInventoryScope } from "../_shared/stickerScope.ts";

const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const MC_BASE = "https://api.marketcheck.com/v2";

const validVin = (vin: string) => /^[A-HJ-NPR-Z0-9]{17}$/i.test(vin);
const redact = (u: string) => u.replace(/api_key=[^&]+/, "api_key=***");

const sha256Hex = async (text: string): Promise<string> => {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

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

  // ── Auth gate: service-role bypasses; otherwise require a signed-in
  // tenant member or platform admin for the requested tenant.
  const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const isServiceCaller = !!SERVICE_KEY && auth === SERVICE_KEY;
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
      let sel = admin.from("vehicle_listings").select("id, vin, mc_attributes, archived_at, updated_at, status, owning_store_id");
      if (vehicleId) {
        sel = sel.eq("id", vehicleId);
        if (tenantId) sel = sel.eq("tenant_id", tenantId);
      } else {
        sel = sel.eq("vin", vin).eq("tenant_id", tenantId);
      }
      const { data: rows } = await sel.order("archived_at", { ascending: false, nullsFirst: true })
        .order("updated_at", { ascending: false }).limit(1);
      if (rows && rows[0]) target = { id: rows[0].id, mc_attributes: rows[0].mc_attributes, row: rows[0] };
    } catch { /* no target: the decode still answers, nothing is saved */ }
  }

  // Verifies the sheet is actually on the listing after the write, so a
  // caller never starts a sticker on data that never landed.
  const verifySaved = async (): Promise<boolean> => {
    if (!target) return false;
    const { data, error } = await admin.from("vehicle_listings").select("mc_attributes").eq("id", target.id).maybeSingle();
    return !error && isUsableBuildSheet((data?.mc_attributes as Record<string, unknown> | null)?.build_sheet);
  };

  // Records why this VIN has no sheet yet, so the automatic paths can wait
  // out a refusal instead of asking again on every pass.
  const stampOutcome = async (code: string) => {
    if (!target) return;
    try {
      const { data } = await admin.from("vehicle_listings").select("mc_attributes").eq("id", target.id).maybeSingle();
      const fresh = ((data?.mc_attributes ?? target.mc_attributes) || {}) as Record<string, unknown>;
      await admin.from("vehicle_listings").update({
        mc_attributes: { ...fresh, specs_last_outcome: { code, at: new Date().toISOString() } },
      }).eq("id", target.id);
    } catch { /* the cooldown is a courtesy; the policy gates still hold */ }
  };

  // ── Reuse before buying ─────────────────────────────────────────────
  // reuse_saved: an automatic caller wants a usable sheet, not a new
  // purchase. The listing's own sheet answers first, then the saved raw
  // NeoVIN response for the same tenant and VIN.
  if (body.reuse_saved === true && target) {
    const savedSheet = (target.mc_attributes || {})?.build_sheet;
    if (isUsableBuildSheet(savedSheet)) {
      return json(200, {
        ok: true, vin, reused: "listing",
        factory_data: { usable: true, saved: true, source: "listing", listing_id: target.id },
      });
    }
    if (tenantId) {
      try {
        const { data: snaps } = await admin.from("neovin_snapshots")
          .select("payload, endpoint").eq("tenant_id", tenantId).eq("vin", vin)
          .order("fetched_at", { ascending: false }).limit(3);
        for (const snap of (snaps || []) as Array<{ payload?: Record<string, unknown>; endpoint?: string }>) {
          if (!snap.payload || !String(snap.endpoint || "").includes("/neovin/")) continue;
          // deno-lint-ignore no-explicit-any
          const p = snap.payload as any;
          const rebuilt = structuredSheet(p.build || p) ?? structuredSheet(p);
          if (!isUsableBuildSheet(rebuilt)) continue;
          const tier = String(snap.endpoint).includes("include_generic=true") ? "neovin_include_generic" : "neovin_strict";
          const prev = (target.mc_attributes || {}) as Record<string, unknown>;
          const pricing = ((rebuilt as Record<string, unknown>).pricing ?? {}) as Record<string, number>;
          const { error: upErr } = await admin.from("vehicle_listings").update({
            mc_attributes: {
              ...prev,
              ...(pricing.base_msrp ? { base_msrp: pricing.base_msrp } : {}),
              ...(pricing.destination_charge ? { delivery_charges: pricing.destination_charge } : {}),
              ...(pricing.total_msrp ? { total_msrp: pricing.total_msrp } : {}),
              build_sheet: { ...rebuilt, request_tier: tier },
              specs_source: "neovin",
              specs_decoded_at: prev.specs_decoded_at ?? new Date().toISOString(),
            },
          }).eq("id", target.id);
          const saved = !upErr && await verifySaved();
          return json(200, {
            ok: saved, vin, reused: "snapshot",
            ...(saved ? {} : { error: "persist_failed", retryable: true }),
            factory_data: { usable: true, saved, source: "snapshot", listing_id: target.id, ...(upErr ? { detail: upErr.message } : {}) },
          });
        }
      } catch { /* fall through to the provider under its own policy */ }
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
  let payloadStatus = 0;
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
      tried.push({ url: redact(url), status: res.status });
      if (i === 0) strictAttempted = true;
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        providerRefused = res.status;
        continue;
      }
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      if (data == null) continue;
      const probe = extractLists(data);
      if (probe.options.length || probe.features.length) { payload = data; endpoint = redact(url); payloadStatus = res.status; break; }
      if (!payload) { payload = data; endpoint = redact(url); payloadStatus = res.status; } // keep specs-only as a fallback, keep looking
    } catch (_e) {
      tried.push({ url: redact(url), status: "timeout_or_network" });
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

  // ── Complete provider capture: capture FIRST, extract SECOND ─────────
  // The FULL raw decode response is persisted to neovin_snapshots before any
  // extraction runs, so an extractor bug or coverage gap can never lose
  // provider data (the raw payload is otherwise discarded when this request
  // ends). Best-effort + error-swallowing: capture must never fail the
  // decode. Identical re-pulls dedupe on (tenant_id, vin, payload_hash).
  try {
    const hash = await sha256Hex(JSON.stringify(payload));
    await admin.from("neovin_snapshots").upsert({
      tenant_id: tenantId, vehicle_id: vehicleId, vin,
      endpoint, payload, payload_hash: hash,
      http_status: payloadStatus || null,
      raw_key_count: payload && typeof payload === "object" ? Object.keys(payload).length : null,
    }, { onConflict: "tenant_id,vin,payload_hash", ignoreDuplicates: true });
  } catch { /* capture is best-effort; the table may not be migrated yet */ }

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
  const requestTier = !endpoint.includes("/neovin/") ? "basic_decoder"
    : endpoint.includes("include_generic=true") ? "neovin_include_generic" : "neovin_strict";
  const sheet = parsedSheet
    ? { ...parsedSheet, request_tier: requestTier, ...(requestTier === "basic_decoder" ? { source: "basic_decode" } : {}) }
    : null;

  // Shape drift alarm. We have always captured the raw response and never
  // examined it, so the day NeoVIN changed shape we found out from a dealer
  // asking why a sticker said "no factory build data" for a car the provider
  // had answered 200 for. This asks the one question that separates the two
  // cases: did the provider send nothing (a coverage gap — stop retrying), or
  // did it send something we failed to read (our bug — never re-buy it)?
  // Best-effort: an alarm must never fail the decode it is watching.
  try {
    const shape = describeShape(build);
    const hash = await shapeHash(shape);
    const { data: seen } = await admin.rpc("record_provider_payload_shape", {
      _provider: "marketcheck_neovin",
      _endpoint: endpoint || "decode-neovin",
      _shape_hash: hash,
      _key_names: shape.keys,
      _dependency_types: shape.dependencyTypes,
      _findings: [],
      _parse_failed: !sheet,
      _sample_vin: vin,
    });
    const row = Array.isArray(seen) ? seen[0] as { is_new?: boolean; prior_keys?: string[] } : null;
    const findings = detectDrift(shape, { parsedSheet: !!sheet, priorKeys: row?.prior_keys ?? null });
    // Raise once per NEW shape, not once per vehicle — otherwise a schema
    // change would open one exception per car in the fleet.
    if (findings.length && row?.is_new && tenantId) {
      await admin.from("vehicle_exceptions").upsert({
        tenant_id: tenantId, vin, exception_type: "provider_payload_drift",
        severity: findings.some((f) => f.kind === "parse_failure") ? "high" : "medium",
        title: "Provider response shape changed",
        explanation: "MarketCheck/NeoVIN returned a response shape this decoder has not seen before. "
          + findings.map((f) => f.detail).join(" · "),
        source_values: { shape_hash: hash, keys: shape.keys, findings, endpoint },
        recommended_action: "Compare the stored neovin_snapshots payload for this VIN against the decoder's "
          + "expected keys. Equipment may be silently missing from window stickers until the decoder is updated.",
        status: "open",
      }, { onConflict: "tenant_id,vin,exception_type", ignoreDuplicates: true });
      console.warn(`payload drift ${hash}: ${findings.map((f) => `${f.kind} — ${f.detail}`).join(" | ")}`);
    }
  } catch { /* the alarm is best-effort; it must never break the decode */ }

  // Best-effort merge into mc_attributes so the file + sticker pick it up,
  // isolated so a missing column never fails the decode response.
  let persistError: string | null = null;
  if (target) {
    try {
      // Re-read the exact row resolved above, so a feed write that landed
      // during the decode is merged rather than overwritten.
      const { data: freshRow } = await admin.from("vehicle_listings").select("id, mc_attributes").eq("id", target.id).maybeSingle();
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
        // Lift the extracted Monroney pricing to the top level of
        // mc_attributes. Every consumer — the sticker normalizer, the truth
        // layer — reads mc.base_msrp there, so leaving it only inside
        // build_sheet.pricing filed the numbers where nothing looks and the
        // sticker rendered with no MSRP.
        const sheetPricing = (sheet?.pricing ?? {}) as Record<string, number>;
        const liftedPricing: Record<string, unknown> = {};
        if (sheetPricing.base_msrp) liftedPricing.base_msrp = sheetPricing.base_msrp;
        if (sheetPricing.destination_charge) liftedPricing.delivery_charges = sheetPricing.destination_charge;
        if (sheetPricing.total_msrp) liftedPricing.total_msrp = sheetPricing.total_msrp;
        // The fields NeoVIN has always sent and nothing read (warranty, the
        // options subtotal, labelled MSRP variants, provider confidence,
        // dimensions, country, EV range, taxonomy). Lifted beside the pricing
        // so the same consumers find them; every key here must also be in
        // marketcheck-sync's DECODE_OWNED_KEYS or the nightly rebuild deletes it.
        const extras = (sheet ?? {}) as Record<string, unknown>;
        if (extras.installed_options_msrp != null) liftedPricing.installed_options_msrp = extras.installed_options_msrp;
        if (extras.warranty) liftedPricing.factory_warranty = extras.warranty;
        if (extras.msrp_variants) liftedPricing.msrp_variants = extras.msrp_variants;
        if (extras.msrp_label) liftedPricing.msrp_label = extras.msrp_label;
        if (extras.confidence) liftedPricing.neovin_confidence = extras.confidence;
        if (extras.dimensions_raw) liftedPricing.dimensions_raw = extras.dimensions_raw;
        if (extras.country) liftedPricing.country = extras.country;
        if (extras.electric_range != null) liftedPricing.electric_range = extras.electric_range;
        if (extras.taxonomy) liftedPricing.taxonomy = extras.taxonomy;

        const merged = {
          ...prev,
          ...fill,
          ...liftedPricing,
          options: options.length ? options : (neovinAnswered ? (prev.options ?? []) : (prev.options ?? null)),
          features: features.length ? features : (neovinAnswered ? (prev.features ?? []) : (prev.features ?? null)),
          build_sheet: sheet ?? prev.build_sheet ?? null,
          // Records which decoder answered, so a generic match is never later
          // mistaken for manufacturer build data.
          ...(neovinAnswered ? { specs_source: "neovin" } : {}),
          // Records that this VIN was asked for its own build. Without it a
          // generic sheet would be re-decoded on every sweep forever; with
          // it, the retry happens exactly once.
          ...(strictAttempted ? { specs_strict_attempted: true } : {}),
          specs_decoded_at: new Date().toISOString(),
          specs_last_outcome: { code: sheet ? "ok" : "no_build_sheet", at: new Date().toISOString() },
        };
        let upd = admin.from("vehicle_listings").update({ mc_attributes: merged }).eq("id", row.id);
        if (tenantId) upd = upd.eq("tenant_id", tenantId);
        const { error: upErr } = await upd;
        if (upErr) persistError = upErr.message;
      }
    } catch (e) { persistError = String((e as Error)?.message || e).slice(0, 200); }
  }
  const usable = isUsableBuildSheet(sheet);
  const saved = usable && !persistError && await verifySaved();

  // Diagnostics: surface what the decoder actually returned so an empty result
  // can be told apart from an extraction miss (payloadKeys/buildKeys show the
  // shape; if these are rich but options/features are empty, the decode plan
  // simply doesn't include per-vehicle equipment for this VIN).
  return json(200, {
    ok: true, vin, endpoint, options, features,
    // What an automatic caller needs: is there a usable sheet, and is it on
    // the listing. ok:true alone never meant either.
    factory_data: {
      usable, saved, source: "provider", listing_id: target?.id ?? null,
      ...(usable ? {} : { reason: !sheet ? "no_build_sheet" : (sheet as Record<string, unknown>).generic === true ? "generic_trim_match" : "basic_decode_only" }),
      ...(persistError ? { detail: persistError } : !target ? { detail: "no listing to save to" } : {}),
    },
    buildSheet: sheet ? {
      packages: (sheet.packages as unknown[]).length,
      options: (sheet.options as unknown[]).length,
      keyFeatureCategories: Object.keys(sheet.key_features as Record<string, unknown>).length,
      generic: sheet.generic,
    } : null,
    optionCount: options.length + features.length, build,
    payloadKeys: payload && typeof payload === "object" ? Object.keys(payload) : [],
    buildKeys: build && typeof build === "object" ? Object.keys(build) : [],
  });
});
