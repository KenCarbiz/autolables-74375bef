// Offline stand-in for instant-vin and the inventory read, for the
// development fixture screen and the tests. Every answer is a file: the shared
// instant-vin/1 fixtures in data/instant-vin/v1 (the same bytes AutoFilm
// copies) and the phase 2 artifacts in ./phase2. The decode session
// (session, session_expires_at, session_reuse) and data_revision are added
// here, as the contract describes them. The session is an unsigned fixture
// token: the real one is sealed (AES-256-GCM) by the server and this screen
// never reads inside it.

import readyAnswer from "../../../../data/instant-vin/v1/response-ready.json";
import noBuildAnswer from "../../../../data/instant-vin/v1/response-unsupported-no-build.json";
import disabledAnswer from "../../../../data/instant-vin/v1/response-disabled.json";
import budgetAnswer from "../../../../data/instant-vin/v1/response-budget-refused.json";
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
import meta from "./phase2/meta.json";
import { INSTANT_VIN_CONTRACT, type InstantVinRequest, type InstantVinWireAnswer } from "@/lib/instantVin";
import type { InstantVinPort, InventoryPort, InventoryResult } from "../contract";
import { NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS } from "./phase2/vins";

export { NO_BUILD_VIN, PARTIAL_VIN, READY_VIN, SCENARIO_VINS };

type Body = Record<string, unknown>;
interface Fixture { status: number; body: Body }

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const TEMPLATE_VERSION = "1.0.0";

const RESULTS: Record<string, { answer: Fixture; svg: string | null; pdf: string | null }> = {
  [READY_VIN]: { answer: readyAnswer as Fixture, svg: readySvg, pdf: readyPdf.trim() },
  [PARTIAL_VIN]: { answer: partialAnswer as Fixture, svg: partialSvg, pdf: partialPdf.trim() },
  [NO_BUILD_VIN]: { answer: noBuildAnswer as Fixture, svg: null, pdf: null },
};

const refusal = (status: number, state: string, reason: string, extra: Body = {}): Fixture =>
  ({ status, body: { contract: INSTANT_VIN_CONTRACT, state, reason, ...extra } });

// Pull-ledger refusals are built here: the first release answers every one of
// them as budget_refused, and the ledger's own reason rides along as detail.
const REFUSALS: Record<string, Fixture | "not_deployed" | "network" | "slow"> = {
  [SCENARIO_VINS.disabled]: disabledAnswer as Fixture,
  [SCENARIO_VINS.budget]: budgetAnswer as Fixture,
  [SCENARIO_VINS.duplicate]: refusal(200, "disabled", "budget_refused", { detail: "pull_duplicate_recent_pull", retry_after_seconds: 2580 }),
  [SCENARIO_VINS.inFlight]: refusal(200, "disabled", "budget_refused", { detail: "pull_in_flight", retry_after_seconds: 90 }),
  [SCENARIO_VINS.emergencyStop]: refusal(200, "disabled", "budget_refused", { detail: "pull_emergency_stop" }),
  [SCENARIO_VINS.unsupported]: refusal(200, "unsupported", "provider_unsupported"),
  [SCENARIO_VINS.timeout]: timeoutAnswer as Fixture,
  [SCENARIO_VINS.rateLimited]: rateLimitedAnswer as Fixture,
  [SCENARIO_VINS.serverMatch]: matchAnswer as Fixture,
  [SCENARIO_VINS.serverAmbiguous]: ambiguousAnswer as Fixture,
  [SCENARIO_VINS.serverInventoryDown]: lookupFailureAnswer as Fixture,
  [SCENARIO_VINS.unauthorized]: unauthorizedAnswer as Fixture,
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

export const FIXTURE_SCENARIOS: readonly FixtureScenario[] = [
  { id: "ready", label: "Ready sticker", entry: READY_VIN, expects: "The shared ready fixture, drawn by the server" },
  { id: "partial", label: "Partial: EPA ambiguous", entry: PARTIAL_VIN, expects: "Sticker, with the missing EPA figures named" },
  { id: "noBuild", label: "Decoded, no build data", entry: NO_BUILD_VIN, expects: "Details only; no sticker is drawn" },
  { id: "unsupported", label: "Provider has no build", entry: SCENARIO_VINS.unsupported, expects: "Unsupported, no charge for a sticker" },
  { id: "inStock", label: "Already in inventory", entry: SCENARIO_VINS.inStock, expects: "Opens the in-stock sticker path" },
  { id: "serverMatch", label: "In the inventory feed", entry: SCENARIO_VINS.serverMatch, expects: "instant-vin found it in inventory" },
  { id: "ambiguousStock", label: "Two inventory matches", entry: SCENARIO_VINS.ambiguousStock, expects: "No lookup is made" },
  { id: "inventoryDown", label: "Inventory check fails", entry: SCENARIO_VINS.inventoryDown, expects: "No lookup is made" },
  { id: "disabled", label: "Switched off for rooftop", entry: SCENARIO_VINS.disabled, expects: "Disabled refusal" },
  { id: "budget", label: "Allowance used up", entry: SCENARIO_VINS.budget, expects: "Budget refusal" },
  { id: "duplicate", label: "Looked up recently", entry: SCENARIO_VINS.duplicate, expects: "Duplicate refusal with the retry time" },
  { id: "inFlight", label: "Lookup already running", entry: SCENARIO_VINS.inFlight, expects: "In-flight refusal" },
  { id: "emergencyStop", label: "Emergency stop", entry: SCENARIO_VINS.emergencyStop, expects: "Stopped by the owner" },
  { id: "timeout", label: "Provider timeout", entry: SCENARIO_VINS.timeout, expects: "Error with a retry" },
  { id: "rateLimited", label: "Provider rate limit", entry: SCENARIO_VINS.rateLimited, expects: "Error with a retry" },
  { id: "unauthorized", label: "Not authorized", entry: SCENARIO_VINS.unauthorized, expects: "Server refused the caller" },
  { id: "network", label: "Network failure", entry: SCENARIO_VINS.network, expects: "Error with a retry" },
  { id: "contractMismatch", label: "Contract mismatch", entry: SCENARIO_VINS.contractMismatch, expects: "Answer is not shown" },
  { id: "invalid", label: "Invalid check digit", entry: "5N1DL1FS5TC000017", expects: "Rejected before any lookup" },
  { id: "stockMiss", label: "Stock number", entry: "N90999", expects: "Checked against inventory only" },
  { id: "slow", label: "Slow lookup, for cancelling", entry: SCENARIO_VINS.slow, expects: "Stays in progress until cancelled" },
];

export interface FixtureBackendOptions {
  /** Artificial latency per step, so progressive states are visible. Zero in tests. */
  delays?: { inventory?: number; lookup?: number; render?: number };
  /** False answers like a server with no INSTANT_VIN_SESSION_KEY: no session is issued and none opens. */
  reuse?: boolean;
  ttlSeconds?: number;
  clock?: () => number;
}

export interface FixtureCalls { inventory: number; lookup: number; render: number; bodies: InstantVinRequest[] }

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

export function fixtureInstantVin(options: FixtureBackendOptions = {}, calls?: FixtureCalls): InstantVinPort {
  const clock = options.clock ?? (() => Date.now());
  const reuse = options.reuse !== false;
  const ttl = Math.min(3600, Math.max(60, options.ttlSeconds ?? 1800));
  const revisions = (meta as { revisions: Record<string, string> }).revisions;

  const dataRevision = (vin: string, body: Body) => {
    const result = body.result as { provenance?: { epa_source?: string | null; nhtsa_source?: string | null } } | undefined;
    return {
      decode: revisions[vin] ?? "none",
      // The fixtures were made with live lookups stubbed; the hosts are the ones their provenance names.
      epa: result?.provenance?.epa_source ? `live:${result.provenance.epa_source}` : "live:fueleconomy.gov",
      nhtsa: result?.provenance?.nhtsa_source ? `live:${result.provenance.nhtsa_source}` : "live:api.nhtsa.gov",
      templates: TEMPLATE_VERSION,
    };
  };

  const lookup = (vin: string, tenantId: string, want: "data" | "pdf"): InstantVinWireAnswer | "not_deployed" | "network" | "slow" => {
    const hit = RESULTS[vin];
    if (hit) {
      const body = clone(hit.answer.body);
      if (body.sticker && typeof body.sticker === "object") {
        const sticker = body.sticker as Body;
        sticker.preview_svg = hit.svg;
        if (want === "pdf" && hit.pdf) sticker.pdf_base64 = hit.pdf;
      }
      body.data_revision = dataRevision(vin, body);
      if (reuse) {
        const iat = Math.floor(clock() / 1000);
        const exp = iat + ttl;
        body.session = `${b64url(JSON.stringify({ v: 1, tid: tenantId, vin, iat, exp, fixture: true }))}.unsigned-fixture`;
        body.session_expires_at = new Date(exp * 1000).toISOString();
        body.session_reuse = "issued";
      } else {
        body.session = null;
        body.session_reuse = "unconfigured";
      }
      return { status: hit.answer.status, data: body };
    }
    const r = REFUSALS[vin];
    if (r === "not_deployed" || r === "network" || r === "slow") return r;
    if (r) return { status: r.status, data: clone(r.body) };
    return { status: 200, data: { contract: INSTANT_VIN_CONTRACT, state: "unsupported", reason: "provider_unsupported", detail: "no_fixture" } };
  };

  // The server's answers to a presented session, refusals included (session.ts openSession).
  const render = (tenantId: string, vin: string, token: string, want: "preview" | "pdf"): InstantVinWireAnswer => {
    const refuse = (reason: string) => ({ status: 200, data: { contract: INSTANT_VIN_CONTRACT, state: "unavailable", reason, want } });
    if (!reuse) return refuse("session_unconfigured");
    const [payloadPart, sig] = token.split(".");
    if (!payloadPart || sig !== "unsigned-fixture") return refuse("session_malformed");
    let payload: { v?: number; tid?: string; vin?: string; exp?: number };
    try { payload = JSON.parse(fromB64url(payloadPart)); } catch { return refuse("session_malformed"); }
    if (payload.v !== 1 || !payload.vin || !RESULTS[payload.vin] || payload.tid !== tenantId) return refuse("session_invalid");
    if (payload.vin !== vin) return refuse("session_wrong_vin");
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= clock()) return refuse("session_expired");
    const hit = RESULTS[payload.vin];
    const body = clone(hit.answer.body);
    return {
      status: 200,
      data: {
        contract: INSTANT_VIN_CONTRACT, state: body.state, want, result: body.result,
        sticker: { preview_svg: hit.svg, pages: 1, ...(want === "pdf" ? { pdf_base64: hit.pdf } : {}) },
        data_revision: dataRevision(payload.vin, body),
        session: token, session_expires_at: new Date(payload.exp * 1000).toISOString(), session_reuse: "reused",
      },
    };
  };

  return {
    origin: "fixture",
    async call(body, opts) {
      if (calls) calls.bodies.push(clone(body));
      if (typeof body.session === "string" && body.session) {
        if (calls) calls.render += 1;
        await wait(options.delays?.render ?? 0, opts?.signal);
        return render(body.tenant_id, body.vin.toUpperCase(), body.session, body.want === "pdf" ? "pdf" : "preview");
      }
      if (calls) calls.lookup += 1;
      const answer = lookup(body.vin, body.tenant_id, body.want === "pdf" ? "pdf" : "data");
      if (answer === "slow") { await wait(60_000, opts?.signal); return { status: 200, data: null }; }
      await wait(options.delays?.lookup ?? 0, opts?.signal);
      if (answer === "network") throw new TypeError("Failed to fetch");
      if (answer === "not_deployed") return { status: 404, data: null };
      return answer;
    },
  };
}

export function fixtureBackend(options: FixtureBackendOptions = {}) {
  const calls: FixtureCalls = { inventory: 0, lookup: 0, render: 0, bodies: [] };
  return { calls, inventory: fixtureInventory(options, calls), instantVin: fixtureInstantVin(options, calls) };
}

/** A dashboard-plate photo as an OCR engine might misread it: I and O where 1 and 0 belong, and a stray S. */
export const FIXTURE_OCR_TEXT = `INFINITI\nVIN ${READY_VIN.replace("1FS", "IFS").replace("C000", "COOO")}\n${"S" + READY_VIN.slice(1)}`;
