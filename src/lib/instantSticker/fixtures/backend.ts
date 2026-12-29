// Offline stand-in for instant-vin and the inventory read, for the
// development fixture screen and the tests. Every answer is a file: the shared
// instant-vin/1 fixtures in data/instant-vin/v1 (the same bytes AutoFilm
// copies) and the phase 2 artifacts in ./phase2, which are the service's own
// output on synthetic decodes. The decode session (session,
// session_expires_at, session_reuse), enrichment and data_revision are added
// here as the converged contract describes them. The session is an unsigned
// fixture token: the real one is sealed (AES-256-GCM) by the server and this
// screen never reads inside it.
//
// READY_VIN and PARTIAL_VIN answer like the live per-pull gate (every
// sessionless lookup is a new decode). LEDGER_VIN answers like the claims
// ledger: in flight on another scan first, then decoded recently, and sold
// again only with confirm_repurchase. As on the ledger, a request_id that was
// answered decode_in_flight gets duplicate_request if it is sent again: only a
// new request_id is a new question. DEFERRED_VIN's first answer leaves EPA
// deferred; want="enrich" with its session fills it in. With loseFirstAnswer
// the first decode is bought and its answer never arrives; the VIN then
// answers recently_decoded, as the ledger does for a decode it holds.
//
// With `stores` the stand-in answers like the store-level server
// (STORE-CONTRACT.md): store_required for a tenant with several stores and no
// store_id, store_not_in_tenant, store_not_enabled, sessions sealed for their
// store (session_wrong_store) and the store echoed on every result.

import readyAnswer from "../../../../data/instant-vin/v1/response-ready.json";
import noBuildAnswer from "../../../../data/instant-vin/v1/response-unsupported-no-build.json";
import disabledAnswer from "../../../../data/instant-vin/v1/response-disabled.json";
import budgetAnswer from "../../../../data/instant-vin/v1/response-budget-refused.json";
import claimCapAnswer from "../../../../data/instant-vin/v1/response-budget-refused-claim-cap.json";
import liveCapAnswer from "../../../../data/instant-vin/v1/response-budget-refused-live-cap.json";
import chargeUncertainAnswer from "../../../../data/instant-vin/v1/response-charge-uncertain.json";
import recentlyDecodedAnswer from "../../../../data/instant-vin/v1/response-recently-decoded.json";
import inFlightAnswer from "../../../../data/instant-vin/v1/response-decode-in-flight.json";
import sisterAppAnswer from "../../../../data/instant-vin/v1/response-sister-app-not-enabled.json";
import timeoutAnswer from "../../../../data/instant-vin/v1/response-provider-timeout.json";
import rateLimitedAnswer from "../../../../data/instant-vin/v1/response-provider-rate-limited.json";
import matchAnswer from "../../../../data/instant-vin/v1/response-match.json";
import ambiguousAnswer from "../../../../data/instant-vin/v1/response-ambiguous-match.json";
import lookupFailureAnswer from "../../../../data/instant-vin/v1/response-lookup-failure.json";
import unauthorizedAnswer from "../../../../data/instant-vin/v1/response-unauthorized.json";
import readySvg from "../../../../data/instant-vin/v1/sticker-preview-ready.svg?raw";
import partialAnswer from "./phase2/response-partial-lookup.json";
import partialSvg from "./phase2/sticker-preview-partial.svg?raw";
import readyPdf from "./phase2/sticker-ready.pdf.b64?raw";
import partialPdf from "./phase2/sticker-partial.pdf.b64?raw";
import deferredAnswer from "./phase2/response-deferred-preview.json";
import deferredSvg from "./phase2/sticker-preview-deferred.svg?raw";
import enrichedAnswer from "./phase2/response-deferred-enriched.json";
import enrichedSvg from "./phase2/sticker-preview-deferred-enriched.svg?raw";
import enrichedPdf from "./phase2/sticker-deferred-enriched.pdf.b64?raw";
import ledgerAnswer from "./phase2/response-ledger.json";
import ledgerSvg from "./phase2/sticker-preview-ledger.svg?raw";
import ledgerPdf from "./phase2/sticker-ledger.pdf.b64?raw";
import meta from "./phase2/meta.json";
import metaFlow from "./phase2/meta-flow.json";
import { INSTANT_VIN_CONTRACT, normalizeStoreId, type InstantVinRequest, type InstantVinWireAnswer } from "@/lib/instantVin";
import type { InstantVinPort, InventoryPort, InventoryResult } from "../contract";
import type { ScanStore, StoreList, StorePort } from "../store";
import { DEFERRED_VIN, LEDGER_VIN, NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS } from "./phase2/vins";

export { DEFERRED_VIN, LEDGER_VIN, NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS };

type Body = Record<string, unknown>;
interface Fixture { status: number; body: Body }

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const TEMPLATE_VERSION = "1.0.0";

interface Drawing { answer: Fixture; svg: string | null; pdf: string | null }
const RESULTS: Record<string, Drawing & { enriched?: Drawing }> = {
  [READY_VIN]: { answer: readyAnswer as Fixture, svg: readySvg, pdf: readyPdf.trim() },
  [PARTIAL_VIN]: { answer: partialAnswer as Fixture, svg: partialSvg, pdf: partialPdf.trim() },
  [NO_BUILD_VIN]: { answer: noBuildAnswer as Fixture, svg: null, pdf: null },
  [DEFERRED_VIN]: {
    // The deferred preview has no PDF of its own: a PDF is drawn from the session after enrichment.
    answer: deferredAnswer as Fixture, svg: deferredSvg, pdf: null,
    enriched: { answer: enrichedAnswer as Fixture, svg: enrichedSvg, pdf: enrichedPdf.trim() },
  },
  [LEDGER_VIN]: { answer: ledgerAnswer as Fixture, svg: ledgerSvg, pdf: ledgerPdf.trim() },
};

const refusal = (status: number, state: string, reason: string, extra: Body = {}): Fixture =>
  ({ status, body: { contract: INSTANT_VIN_CONTRACT, state, reason, ...extra } });

const REFUSALS: Record<string, Fixture | "not_deployed" | "network" | "slow"> = {
  [SCENARIO_VINS.disabled]: disabledAnswer as Fixture,
  [SCENARIO_VINS.budget]: budgetAnswer as Fixture,
  // The first release's pull ledger shape, still read as recently decoded; the converged server answers recently_decoded (LEDGER_VIN).
  [SCENARIO_VINS.duplicate]: refusal(200, "disabled", "budget_refused", { detail: "pull_duplicate_recent_pull", retry_after_seconds: 2580 }),
  [SCENARIO_VINS.inFlight]: refusal(200, "provider_pending", "decode_in_flight", { detail: "claim_in_flight", retry_after_ms: 90_000, retry_after_seconds: 90 }),
  [SCENARIO_VINS.emergencyStop]: refusal(200, "disabled", "budget_refused", { detail: "pull_emergency_stop" }),
  [SCENARIO_VINS.unsupported]: refusal(200, "unsupported", "provider_unsupported"),
  [SCENARIO_VINS.timeout]: timeoutAnswer as Fixture,
  [SCENARIO_VINS.rateLimited]: rateLimitedAnswer as Fixture,
  [SCENARIO_VINS.providerError]: refusal(200, "unavailable", "provider_error"),
  [SCENARIO_VINS.serverMatch]: matchAnswer as Fixture,
  [SCENARIO_VINS.serverAmbiguous]: ambiguousAnswer as Fixture,
  [SCENARIO_VINS.serverInventoryDown]: lookupFailureAnswer as Fixture,
  [SCENARIO_VINS.unauthorized]: unauthorizedAnswer as Fixture,
  [SCENARIO_VINS.sisterApp]: sisterAppAnswer as Fixture,
  [SCENARIO_VINS.notConfigured]: refusal(200, "disabled", "not_configured"),
  [SCENARIO_VINS.claimDailyCap]: refusal(200, "disabled", "budget_refused", { detail: "claim_daily_cap" }),
  [SCENARIO_VINS.claimEmployeeCap]: claimCapAnswer as Fixture,
  [SCENARIO_VINS.claimRooftop]: refusal(200, "disabled", "budget_refused", { detail: "claim_rooftop_mismatch" }),
  [SCENARIO_VINS.liveMonthlyCap]: liveCapAnswer as Fixture,
  [SCENARIO_VINS.contractMismatch]: { status: 200, body: { contract: "instant-vin/2", state: "complete" } },
  [SCENARIO_VINS.notDeployed]: "not_deployed",
  [SCENARIO_VINS.network]: "network",
  [SCENARIO_VINS.slow]: "slow",
};

export interface FixtureScenario {
  id: string;
  label: string;
  /** What to type or scan to reach this scenario. */
  entry: string;
  expects: string;
}

/** The converged contract's cases, for the scanner flow. */
export const FLOW_SCENARIOS: readonly FixtureScenario[] = [
  { id: "ready", label: "Ready sticker", entry: READY_VIN, expects: "Preview first; PDF, print and share from its session" },
  { id: "deferred", label: "EPA answers late", entry: DEFERRED_VIN, expects: "Preview now, fuel economy filled in after" },
  { id: "partial", label: "Partial: EPA ambiguous", entry: PARTIAL_VIN, expects: "Sticker, with the missing EPA figures named" },
  { id: "noBuild", label: "Decoded, no build data", entry: NO_BUILD_VIN, expects: "Details only; no sticker is drawn" },
  { id: "ledger", label: "Being looked up elsewhere", entry: LEDGER_VIN, expects: "Waits, retries once, then asks before buying again" },
  { id: "chargeUncertain", label: "Charge uncertain", entry: SCENARIO_VINS.chargeUncertain, expects: "Asks before buying again" },
  { id: "inFlight", label: "Lookup still running", entry: SCENARIO_VINS.inFlight, expects: "Countdown, one automatic retry" },
  { id: "inStock", label: "Already in inventory", entry: SCENARIO_VINS.inStock, expects: "Opens the in-stock sticker path" },
  { id: "serverMatch", label: "In the inventory feed", entry: SCENARIO_VINS.serverMatch, expects: "instant-vin found it in inventory" },
  { id: "ambiguousStock", label: "Two inventory matches", entry: SCENARIO_VINS.ambiguousStock, expects: "No lookup is made" },
  { id: "inventoryDown", label: "Inventory check fails", entry: SCENARIO_VINS.inventoryDown, expects: "No lookup is made" },
  { id: "disabled", label: "Switched off for rooftop", entry: SCENARIO_VINS.disabled, expects: "Disabled refusal" },
  { id: "notConfigured", label: "Provider not configured", entry: SCENARIO_VINS.notConfigured, expects: "Nothing looked up" },
  { id: "budget", label: "Allowance refused", entry: SCENARIO_VINS.budget, expects: "Budget refusal" },
  { id: "claimDailyCap", label: "Daily allowance used", entry: SCENARIO_VINS.claimDailyCap, expects: "claim_daily_cap" },
  { id: "claimEmployeeCap", label: "Your daily allowance used", entry: SCENARIO_VINS.claimEmployeeCap, expects: "claim_employee_daily_cap" },
  { id: "claimRooftop", label: "Rooftop mismatch", entry: SCENARIO_VINS.claimRooftop, expects: "claim_rooftop_mismatch" },
  { id: "liveMonthlyCap", label: "Monthly allowance used", entry: SCENARIO_VINS.liveMonthlyCap, expects: "pull_tenant_monthly_cap" },
  { id: "emergencyStop", label: "Emergency stop", entry: SCENARIO_VINS.emergencyStop, expects: "Stopped by the owner" },
  { id: "unsupported", label: "Provider has no build", entry: SCENARIO_VINS.unsupported, expects: "Unsupported, nothing drawn" },
  { id: "timeout", label: "Provider timeout", entry: SCENARIO_VINS.timeout, expects: "Error with a retry" },
  { id: "rateLimited", label: "Provider rate limit", entry: SCENARIO_VINS.rateLimited, expects: "Error with a retry" },
  { id: "unauthorized", label: "Not authorized", entry: SCENARIO_VINS.unauthorized, expects: "Server refused the caller" },
  { id: "network", label: "Network failure", entry: SCENARIO_VINS.network, expects: "Try again asks about the same request" },
  { id: "contractMismatch", label: "Contract mismatch", entry: SCENARIO_VINS.contractMismatch, expects: "Answer is not shown" },
  { id: "invalid", label: "Invalid check digit", entry: "5N1DL1FS5TC000017", expects: "Rejected before any lookup" },
  { id: "stockMiss", label: "Stock number", entry: "N90999", expects: "Checked against inventory only" },
  { id: "slow", label: "Slow lookup, for cancelling", entry: SCENARIO_VINS.slow, expects: "Cancel, or no answer after 15 seconds" },
];

/** Six made-up stores of one dealer group, for the store picker. */
export const FIXTURE_STORES: readonly ScanStore[] = [
  { id: "00000000-0000-4000-8000-0000000005a1", name: "Sample INFINITI store" },
  { id: "00000000-0000-4000-8000-0000000005a2", name: "Sample Nissan store" },
  { id: "00000000-0000-4000-8000-0000000005a3", name: "Sample Honda store" },
  { id: "00000000-0000-4000-8000-0000000005a4", name: "Sample Toyota store" },
  { id: "00000000-0000-4000-8000-0000000005a5", name: "Sample Subaru store" },
  { id: "00000000-0000-4000-8000-0000000005a6", name: "Sample pre-owned store" },
];

export interface FixtureStores {
  /** The tenant's active stores. */
  list: readonly ScanStore[];
  /** Store ids activated for Instant VIN; absent means every active store. */
  enabled?: readonly string[];
  /** The store list itself cannot be read. */
  read?: "failed" | "unauthorized";
}

export interface FixtureBackendOptions {
  /** Artificial latency per step, so progressive states are visible. Zero in tests. */
  delays?: { inventory?: number; lookup?: number; render?: number; enrich?: number };
  /** False answers like a server with no INSTANT_VIN_SESSION_KEY: no session is issued and none opens. */
  reuse?: boolean;
  /** With reuse off, whether the first answer carries the PDF as well (the server's eager PDF). Default true. */
  eagerPdf?: boolean;
  ttlSeconds?: number;
  clock?: () => number;
  /** The tenant's stores; absent answers like a server before store-level activation (no store checks). */
  stores?: FixtureStores;
  /** Echo this store_id on results instead of the one asked for (a mixed-up answer). */
  echoStore?: string;
  /** The first decode is bought and its answer is lost on the way back; the ledger then holds that VIN as recently decoded. */
  loseFirstAnswer?: boolean;
}

export interface FixtureCalls {
  inventory: number;
  /** Sessionless lookups received. */
  lookup: number;
  /** Requests that presented a session (any want). */
  render: number;
  /** Decodes this stand-in "bought": sessionless lookups answered with a result. */
  decodes: number;
  enrich: number;
  pdf: number;
  /** Reads of the store list. */
  stores: number;
  bodies: InstantVinRequest[];
}

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    if (ms <= 0) { resolve(); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });

const b64url = (s: string): string => {
  let bin = "";
  for (const byte of new TextEncoder().encode(s)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string): string => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

const IN_STOCK = { id: "fixture-vehicle-0101", vin: SCENARIO_VINS.inStock, label: "2026 INFINITI QX60 SPORT, stock N90101" };

export function fixtureInventory(options: FixtureBackendOptions = {}, calls?: FixtureCalls): InventoryPort {
  const delay = options.delays?.inventory ?? 0;
  return {
    origin: "fixture",
    async byVin(vin, { signal }): Promise<InventoryResult> {
      if (calls) calls.inventory += 1;
      await wait(delay, signal);
      if (vin === SCENARIO_VINS.inStock) return { status: "in_stock", vehicle: IN_STOCK };
      if (vin === SCENARIO_VINS.ambiguousStock) return { status: "ambiguous", count: 2 };
      if (vin === SCENARIO_VINS.inventoryDown) return { status: "failed" };
      return { status: "miss" };
    },
    async byStockNumber(stock, { signal }): Promise<InventoryResult> {
      if (calls) calls.inventory += 1;
      await wait(delay, signal);
      return stock === "N90101" ? { status: "in_stock", vehicle: IN_STOCK } : { status: "miss" };
    },
  };
}

interface FixtureToken { v: 1; tid: string; sid: string | null; vin: string; iat: number; exp: number; enriched?: boolean; fixture: true }

export function fixtureInstantVin(options: FixtureBackendOptions = {}, calls?: FixtureCalls): InstantVinPort {
  const clock = options.clock ?? (() => Date.now());
  const reuse = options.reuse !== false;
  const eagerPdf = options.eagerPdf !== false;
  const ttl = Math.min(7200, Math.max(60, options.ttlSeconds ?? 1800));
  const revisions = { ...(meta as { revisions: Record<string, string> }).revisions, ...(metaFlow as { revisions: Record<string, string> }).revisions };
  // The claims ledger for LEDGER_VIN and the charge-uncertain VIN, per tenant: what it last answered.
  const ledger = new Map<string, { step: "in_flight" | "decoded"; requestId: string | null }>();
  // Request ids the ledger answered decode_in_flight: it replays that decision, which reads as duplicate_request.
  const refusedInFlight = new Set<string>();
  // loseFirstAnswer: the tenant and VIN whose decode was bought with its answer lost.
  let lost: string | null = options.loseFirstAnswer ? "" : null;

  const enrichmentOf = (body: Body) => (body.enrichment && typeof body.enrichment === "object" ? body.enrichment : { epa: "complete", nhtsa: "complete" });
  const dataRevision = (vin: string, body: Body) => {
    const own = body.data_revision as Record<string, string> | undefined;
    if (own && typeof own === "object") return { ...own, decode: revisions[vin] ?? own.decode ?? "none" };
    const result = body.result as { provenance?: { epa_source?: string | null; nhtsa_source?: string | null } } | undefined;
    return {
      decode: revisions[vin] ?? "none",
      // The fixtures were made with live lookups stubbed; the hosts are the ones their provenance names.
      epa: result?.provenance?.epa_source ? `live:${result.provenance.epa_source}` : "live:fueleconomy.gov",
      nhtsa: result?.provenance?.nhtsa_source ? `live:${result.provenance.nhtsa_source}` : "live:api.nhtsa.gov",
      templates: TEMPLATE_VERSION,
    };
  };

  const seal = (t: FixtureToken) => `${b64url(JSON.stringify(t))}.unsigned-fixture`;

  // One drawn answer, as of the decode time: generated_at is when the decode happened, as on the server.
  const drawn = (vin: string, d: Drawing, want: "preview" | "pdf" | "enrich", iat: number): Body => {
    const body = clone(d.answer.body);
    const result = body.result as Record<string, unknown> | undefined;
    if (result) result.generated_at = new Date(iat * 1000).toISOString();
    if (body.sticker && typeof body.sticker === "object") {
      const sticker = body.sticker as Body;
      sticker.preview_svg = d.svg;
      if (want === "pdf" && d.pdf) sticker.pdf_base64 = d.pdf;
      else delete sticker.pdf_base64;
    }
    delete body.timings_ms;
    return {
      ...body, want, enrichment: enrichmentOf(body), data_revision: dataRevision(vin, body),
    };
  };

  const echo = (storeId: string | null): Body => (options.stores ? { store_id: options.echoStore ?? storeId } : {});

  const issue = (vin: string, tenantId: string, storeId: string | null, want: "preview" | "pdf"): InstantVinWireAnswer => {
    const hit = RESULTS[vin];
    const iat = Math.floor(clock() / 1000);
    const body = { ...drawn(vin, hit, want, iat), ...echo(storeId) };
    if (reuse) {
      const exp = iat + ttl;
      body.session = seal({ v: 1, tid: tenantId, sid: storeId, vin, iat, exp, fixture: true });
      body.session_expires_at = new Date(exp * 1000).toISOString();
      body.session_reuse = "issued";
    } else {
      // No session can be issued, so the server draws the PDF with the first answer.
      if (eagerPdf && hit.pdf && body.sticker && typeof body.sticker === "object") (body.sticker as Body).pdf_base64 = hit.pdf;
      body.session = null;
      body.session_expires_at = null;
      body.session_reuse = "unconfigured";
    }
    if (calls) calls.decodes += 1;
    return { status: hit.answer.status, data: body };
  };

  type Request = InstantVinRequest & { request_id?: string; confirm_repurchase?: boolean };
  const lookup = (req: Request, storeId: string | null, want: "preview" | "pdf"): InstantVinWireAnswer | "not_deployed" | "network" | "slow" => {
    const vin = req.vin.toUpperCase();
    const tenantId = req.tenant_id;
    const confirm = req.confirm_repurchase === true;
    const requestId = typeof req.request_id === "string" ? req.request_id : null;
    if (requestId && refusedInFlight.has(requestId)) {
      return { status: 200, data: clone(refusal(200, "unavailable", "duplicate_request", { detail: "claim_duplicate_request" }).body) };
    }
    if (lost !== null && RESULTS[vin]) {
      const bought = `${tenantId}:${vin}`;
      if (lost === "") {
        lost = bought;
        if (calls) calls.decodes += 1;
        return "network";
      }
      if (lost === bought && !confirm) return { status: 200, data: clone(recentlyDecodedAnswer.body) };
    }
    if (vin === LEDGER_VIN) {
      const key = `${tenantId}:${storeId ?? "-"}:${vin}`;
      const was = ledger.get(key);
      if (!was) {
        ledger.set(key, { step: "in_flight", requestId });
        if (requestId) refusedInFlight.add(requestId);
        return { status: 200, data: clone({ ...inFlightAnswer.body, retry_after_ms: 1000, retry_after_seconds: 1 }) };
      }
      if (!confirm) {
        ledger.set(key, { step: "decoded", requestId });
        return { status: 200, data: clone(recentlyDecodedAnswer.body) };
      }
      return issue(vin, tenantId, storeId, want);
    }
    if (vin === SCENARIO_VINS.chargeUncertain) {
      // A confirmed repurchase can still be refused by the allowance.
      return confirm ? { status: 200, data: clone(refusal(200, "disabled", "budget_refused", { detail: "claim_daily_cap" }).body) } : { status: 200, data: clone(chargeUncertainAnswer.body) };
    }
    if (RESULTS[vin]) return issue(vin, tenantId, storeId, want);
    const r = REFUSALS[vin];
    if (r === "not_deployed" || r === "network" || r === "slow") return r;
    if (vin === SCENARIO_VINS.inFlight && requestId) refusedInFlight.add(requestId);
    if (r) return { status: r.status, data: clone(r.body) };
    return { status: 200, data: { contract: INSTANT_VIN_CONTRACT, state: "unsupported", reason: "provider_unsupported", detail: "no_fixture" } };
  };

  // The server's answers to a presented session, refusals included (session.ts openSession).
  const fromSession = (tenantId: string, storeId: string | null, vin: string, token: string, want: "preview" | "pdf" | "enrich"): InstantVinWireAnswer => {
    const refuse = (reason: string) => ({ status: 200, data: { contract: INSTANT_VIN_CONTRACT, state: "unavailable", reason, want } });
    if (!reuse) return refuse("session_unconfigured");
    const [payloadPart, sig] = token.split(".");
    if (!payloadPart || sig !== "unsigned-fixture") return refuse("session_malformed");
    let payload: Partial<FixtureToken>;
    try { payload = JSON.parse(fromB64url(payloadPart)); } catch { return refuse("session_malformed"); }
    if (payload.v !== 1 || !payload.vin || !RESULTS[payload.vin] || payload.tid !== tenantId) return refuse("session_invalid");
    if (payload.vin !== vin) return refuse("session_wrong_vin");
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= clock()) return refuse("session_expired");
    if (options.stores && (payload.sid ?? null) !== storeId) {
      return { status: 403, data: { contract: INSTANT_VIN_CONTRACT, state: "unauthorized", reason: "session_wrong_store", want } };
    }
    const hit = RESULTS[payload.vin];
    const enriched = want === "enrich" || payload.enriched === true;
    const d = enriched && hit.enriched ? hit.enriched : hit;
    const body = drawn(payload.vin, d, want, payload.iat ?? payload.exp - ttl);
    const next = want === "enrich" && hit.enriched && !payload.enriched ? seal({ ...(payload as FixtureToken), enriched: true }) : token;
    return {
      status: 200,
      data: { ...body, ...echo(storeId), session: next, session_expires_at: new Date(payload.exp * 1000).toISOString(), session_reuse: "reused" },
    };
  };

  // STORE-CONTRACT.md: the store a request is for, or the refusal for it.
  const storeScope = (raw: unknown): { storeId: string | null } | { refusal: Fixture } => {
    const stores = options.stores;
    if (!stores) return { storeId: null };
    const active = stores.list;
    const given = raw !== undefined && raw !== null;
    const id = normalizeStoreId(raw);
    if (!given) {
      if (active.length > 1) return { refusal: refusal(400, "unavailable", "store_required") };
      return { storeId: active[0]?.id ?? null };
    }
    if (!id || !active.some((s) => s.id === id)) return { refusal: refusal(403, "unauthorized", "store_not_in_tenant") };
    if (stores.enabled && !stores.enabled.includes(id)) return { refusal: refusal(403, "disabled", "store_not_enabled") };
    return { storeId: id };
  };

  return {
    origin: "fixture",
    async call(body, opts) {
      if (calls) calls.bodies.push(clone(body));
      const req = body as Request;
      // The server still reads mode "render" as another name for presenting a session.
      const mode = (body as { mode?: unknown }).mode;
      const rawWant = (body as { want?: unknown }).want;
      if (mode !== undefined && mode !== "lookup" && mode !== "render") {
        return { status: 400, data: { contract: INSTANT_VIN_CONTRACT, state: "unavailable", reason: "invalid_mode", want: rawWant === "pdf" || rawWant === "enrich" ? rawWant : "preview" } };
      }
      const want: "preview" | "pdf" | "enrich" = rawWant === "pdf" ? "pdf" : rawWant === "enrich" ? "enrich" : "preview";
      // The store is checked after the caller and before inventory, the ledger, a session or the provider.
      const scope = storeScope((body as { store_id?: unknown }).store_id);
      if ("refusal" in scope) return { status: scope.refusal.status, data: { ...scope.refusal.body, want } };
      if (typeof req.session === "string" && req.session) {
        if (calls) { calls.render += 1; if (want === "enrich") calls.enrich += 1; if (want === "pdf") calls.pdf += 1; }
        await wait((want === "enrich" ? options.delays?.enrich ?? options.delays?.lookup : options.delays?.render) ?? 0, opts?.signal);
        return fromSession(req.tenant_id, scope.storeId, req.vin.toUpperCase(), req.session, want);
      }
      if (mode === "render" || want === "enrich") {
        return { status: 400, data: { contract: INSTANT_VIN_CONTRACT, state: "unavailable", reason: "session_missing", want } };
      }
      if (calls) calls.lookup += 1;
      const answer = lookup(req, scope.storeId, want === "pdf" ? "pdf" : "preview");
      if (answer === "slow") { await wait(60_000, opts?.signal); return { status: 200, data: null }; }
      await wait(options.delays?.lookup ?? 0, opts?.signal);
      if (answer === "network") throw new TypeError("Failed to fetch");
      if (answer === "not_deployed") return { status: 404, data: null };
      return answer;
    },
  };
}

/** The tenant's stores as the scan screen reads them. Without `stores`, one active store, or none with `none`. */
export function fixtureStores(options: FixtureBackendOptions = {}, calls?: FixtureCalls): StorePort {
  const delay = options.delays?.inventory ?? 0;
  return {
    origin: "fixture",
    async list(_tenantId, { signal }): Promise<StoreList> {
      if (calls) calls.stores += 1;
      await wait(delay, signal);
      const s = options.stores;
      if (s?.read) return { status: s.read };
      return { status: "ok", stores: (s?.list ?? []).map((x) => ({ ...x })) };
    },
  };
}

export function fixtureBackend(options: FixtureBackendOptions = {}) {
  const calls: FixtureCalls = { inventory: 0, lookup: 0, render: 0, decodes: 0, enrich: 0, pdf: 0, stores: 0, bodies: [] };
  return { calls, inventory: fixtureInventory(options, calls), instantVin: fixtureInstantVin(options, calls), stores: fixtureStores(options, calls) };
}

/** A dashboard-plate photo as an OCR engine might misread it: I and O where 1 and 0 belong, and a stray S. */
export const FIXTURE_OCR_TEXT = `INFINITI\nVIN ${READY_VIN.replace("1FS", "IFS").replace("C000", "COOO")}\n${"S" + READY_VIN.slice(1)}`;
