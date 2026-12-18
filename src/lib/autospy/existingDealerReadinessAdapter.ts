import type { AutospyScope, StaffCapabilities } from "./contracts.ts";
import {
  assessExistingDealerReadiness, type ExistingDealerReadiness, type ExistingDealerReadinessInput,
  type ExistingInventoryReadinessRow,
} from "./existingDealerReadiness.ts";

// Authenticated server read for an EXISTING dealership's AutoSpy readiness.
// The browser supplies only the requested scope. Identity comes from the
// bearer, every record comes from one database statement, and the freshness
// policy and candidate commit come from deployment configuration.
export const READINESS_ENABLE_KEY = "AUTOSPY_EXISTING_DEALER_READINESS_ENABLED";
export const READINESS_COMMIT_KEY = "AUTOSPY_READINESS_CANDIDATE_COMMIT";
export const READINESS_MAX_AGE_KEY = "AUTOSPY_READINESS_MAX_SOURCE_AGE_SECONDS";
export const READINESS_CADENCE_KEY = "AUTOSPY_READINESS_OPERATOR_REPORTED_CADENCE_HOURS";
export const READINESS_RPC = "autospy_existing_dealer_readiness_read_candidate";

/**
 * Inputs no authoritative record supplies yet. They are reported as not
 * checked, never as passed and never as an invented failure.
 */
export const UNSOURCED_READS = [
  "retained_source_artifact", "price_receipts", "factory_evidence", "license_rate_certification", "hosted_acceptance",
] as const;
export type UnsourcedRead = (typeof UNSOURCED_READS)[number] | "oem_factory_certification";

type RequestedScope = { tenantId: string; rooftopId: string };
type Identity = RequestedScope & { userId: string; caps: StaffCapabilities };
export interface ExistingDealerReadinessDependencies {
  getEnv: (key: string) => string | undefined;
  authenticate: (bearer: string, scope: RequestedScope) => Promise<Identity | null>;
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
}
export interface ExistingDealerReadinessResponse {
  schema: "autospy-existing-dealer-readiness-response/1";
  /** Echoed so a client can discard a response for a store it has left. */
  requested: AutospyScope;
  asOf: string;
  readiness: ExistingDealerReadiness;
  unsourced: UnsourcedRead[];
}
export type ExistingDealerReadinessResult =
  | { status: 200; headers: Record<string, string>; body: ExistingDealerReadinessResponse }
  | { status: 404 | 503; headers: Record<string, string>; body: { error: "not_found" | "readiness_unavailable" } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noCache = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" };
const denied = (): ExistingDealerReadinessResult => ({ status: 404, headers: noCache, body: { error: "not_found" } });
const unavailable = (): ExistingDealerReadinessResult => ({ status: 503, headers: noCache, body: { error: "readiness_unavailable" } });

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Rec : null;
const str = (v: unknown): v is string => typeof v === "string";
const bool = (v: unknown): v is boolean => typeof v === "boolean";
const uuid = (v: unknown): v is string => str(v) && UUID.test(v);
const optStr = (v: unknown): v is string | null => v === null || str(v);
const optInt = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isSafeInteger(v));
class Malformed extends Error {}
function need<T>(ok: boolean, value: T): T { if (!ok) throw new Malformed(); return value; }
const has = (o: Rec, keys: string[]) => keys.every(k => Object.prototype.hasOwnProperty.call(o, k));

function config(get: ExistingDealerReadinessDependencies["getEnv"]) {
  if (get(READINESS_ENABLE_KEY) !== "true") return null;
  const commit = get(READINESS_COMMIT_KEY) ?? "", age = get(READINESS_MAX_AGE_KEY) ?? "", cadence = get(READINESS_CADENCE_KEY);
  if (!/^[0-9a-f]{40}$/.test(commit) || !/^[1-9]\d{0,4}$/.test(age) || +age > 86400) return null;
  if (cadence !== undefined && (!/^[1-9]\d{0,2}$/.test(cadence) || +cadence > 168)) return null;
  // The cadence is what the operator reported. It never sets the freshness policy.
  return { commit, maxAge: +age, cadence: cadence === undefined ? null : { hours: +cadence, basis: "operator_reported" as const } };
}

/** Strict request body: exactly the requested scope and nothing else. */
export function parseReadinessRequest(body: unknown): AutospyScope | null {
  const b = rec(body);
  if (!b || Object.keys(b).length !== 3 || !uuid(b.tenantId) || !uuid(b.rooftopId) ||
      !str(b.oem) || !/^[A-Z0-9][A-Z0-9 -]{1,39}$/.test(b.oem)) return null;
  return { tenantId: b.tenantId, rooftopId: b.rooftopId, oem: b.oem };
}

function allowed(identity: Identity | null, scope: AutospyScope): identity is Identity {
  return !!identity && uuid(identity.userId) && identity.tenantId === scope.tenantId && identity.rooftopId === scope.rooftopId &&
    identity.caps?.available === true && identity.caps.canViewReports === true &&
    Array.isArray(identity.caps.oems) && identity.caps.oems.includes(scope.oem);
}

/**
 * Maps the trusted SQL packet to the assessment input. Scopes are rebuilt
 * from each record's own tenant and store columns, so a record belonging to
 * another store stays visibly out of scope instead of inheriting the request.
 */
export function readinessInputFromPacket(
  raw: unknown, requested: AutospyScope, userId: string,
  policy: { commit: string; maxAge: number; cadence: { hours: number; basis: "operator_reported" } | null },
): { input: ExistingDealerReadinessInput; unsourced: UnsourcedRead[]; asOf: string } {
  const p = rec(raw);
  if (!p || p.schema !== "autospy-existing-dealer-readiness-read/1" || !str(p.asOf) ||
      !has(p, ["authority", "feed", "inventory", "factoryCertification", "license", "entitlement", "watchlist"])) throw new Malformed();
  const ps = rec(p.scope);
  if (!ps || ps.tenantId !== requested.tenantId || ps.rooftopId !== requested.rooftopId || ps.oem !== requested.oem) throw new Malformed();
  const oem = requested.oem;
  const at = (tenantId: unknown, storeId: unknown): AutospyScope =>
    ({ tenantId: need(str(tenantId), tenantId as string), rooftopId: need(str(storeId), storeId as string), oem });
  const iso = (v: unknown) => need(str(v), v as string);

  const a = rec(p.authority), m = rec(a?.member), g = rec(a?.grant);
  if (!a || !m || !g || a.authenticatedUserId !== userId) throw new Malformed();
  const authority: ExistingDealerReadinessInput["authority"] = { state: "read", value: {
    scope: at(m.tenantId, g.storeId), authenticatedUserId: userId,
    member: { id: iso(m.id), userId: iso(m.userId), tenantId: iso(m.tenantId), role: iso(m.role), acceptedAt: iso(m.acceptedAt), generation: iso(m.generation) },
    grant: { scope: at(g.tenantId, g.storeId), userId: iso(g.userId), memberId: iso(g.memberId), memberGeneration: iso(g.memberGeneration),
      action: iso(g.action), enabled: need(bool(g.enabled), g.enabled as boolean), grantedAt: iso(g.grantedAt), expiresAt: iso(g.expiresAt) },
  } };

  let feed: ExistingDealerReadinessInput["feed"] = { state: "read", value: null };
  if (p.feed !== null) {
    const f = rec(p.feed), s = rec(f?.store), c = rec(f?.controls), b = rec(f?.binding), mp = rec(f?.mapping), n = rec(f?.snapshot);
    if (!f || !s || !c || !b || !mp || !n || n.artifact !== null) throw new Malformed();
    const text = (v: unknown) => need(optStr(v), (v ?? "") as string);
    feed = { state: "read", value: {
      store: { tenantId: text(s.tenantId), rooftopId: text(s.storeId), groupId: text(s.groupId), active: need(bool(s.active), s.active as boolean),
        feedEnabled: need(bool(s.feedEnabled), s.feedEnabled as boolean), importPaused: need(bool(s.importPaused), s.importPaused as boolean),
        listingSyncEnabled: need(bool(s.listingSyncEnabled), s.listingSyncEnabled as boolean) },
      controls: { ingestionPaused: need(bool(c.ingestionPaused), c.ingestionPaused as boolean), emergencyStop: need(bool(c.emergencyStop), c.emergencyStop as boolean) },
      binding: { id: text(b.id), tenantId: text(b.tenantId), path: text(b.path), status: text(b.status), approvedAt: text(b.approvedAt) },
      mapping: { id: text(mp.id), groupId: text(mp.groupId), rooftopId: text(mp.storeId), dealerId: text(mp.dealerId), status: text(mp.status),
        approvedAt: text(mp.approvedAt), approvedIdentitySha256: text(mp.approvedIdentitySha256) },
      // The snapshot's tenant is the tenant of the store it was applied to.
      snapshot: { id: text(n.id), tenantId: n.storeId === s.storeId ? text(s.tenantId) : "", rooftopId: text(n.storeId), groupId: text(n.groupId),
        bindingId: text(n.bindingId), mappingId: text(n.mappingId), path: text(n.path), dealerId: text(n.dealerId),
        observedIdentitySha256: text(n.observedIdentitySha256), status: text(n.status), clean: need(bool(n.clean), n.clean as boolean),
        contentSha256: text(n.contentSha256), sourceModifiedAt: text(n.sourceModifiedAt), stagedAt: text(n.stagedAt), appliedAt: text(n.appliedAt),
        artifact: null },
    } };
  }

  const inv = rec(p.inventory);
  if (!inv || !bool(inv.complete) || !Array.isArray(inv.rows) || inv.rows.length > 2000) throw new Malformed();
  const notChecked = { state: "not_checked" } as const;
  const rows: ExistingInventoryReadinessRow[] = inv.rows.map(item => {
    const r = rec(item);
    if (!r || !uuid(r.inventoryId) || !uuid(r.storeId) || !optStr(r.snapshotId) || !str(r.vin) || !str(r.condition) || !optStr(r.make) ||
        !str(r.presence) || !optInt(r.sourceRowNumber) || !optInt(r.feedPriceCents) || !str(r.feedPriceStatus)) throw new Malformed();
    let listing: ExistingInventoryReadinessRow["listing"] = null;
    if (r.listing !== null) {
      const l = rec(r.listing);
      if (!l || !uuid(l.id) || !uuid(l.tenantId) || !optStr(l.storeId) || !optStr(l.inventoryId) || !str(l.vin) || !str(l.condition) ||
          !str(l.status) || !bool(l.archived) || !optInt(l.priceCents)) throw new Malformed();
      listing = { id: l.id, scope: { tenantId: l.tenantId, rooftopId: l.storeId ?? "", oem }, inventoryId: l.inventoryId ?? "", vin: l.vin,
        condition: l.condition, status: l.status, archived: l.archived, priceCents: l.priceCents };
    }
    return { scope: { tenantId: requested.tenantId, rooftopId: r.storeId, oem }, inventoryId: r.inventoryId, snapshotId: r.snapshotId ?? "",
      vin: r.vin, condition: r.condition, make: r.make, presence: r.presence, sourceRowNumber: r.sourceRowNumber ?? 0,
      feedPriceCents: r.feedPriceCents, feedPriceStatus: r.feedPriceStatus, listing,
      // A feed price is not an advertised-cash receipt, and the factory cache
      // carries no retained source digest: neither is asserted from here.
      priceReceipt: notChecked, factory: notChecked };
  });

  const unsourced: UnsourcedRead[] = [...UNSOURCED_READS];
  let factoryCertification: ExistingDealerReadinessInput["factoryCertification"] = { state: "read", value: null };
  if (oem === "CHEVROLET") { factoryCertification = notChecked; unsourced.push("oem_factory_certification"); }
  else if (p.factoryCertification !== null) {
    const c = rec(p.factoryCertification);
    if (!c || !str(c.oem) || !str(c.decoderRevision) || !str(c.certificationRef) || !str(c.contractRef) || !str(c.validUntil)) throw new Malformed();
    factoryCertification = { state: "read", value: { oem: c.oem, decoderRevision: c.decoderRevision, certificationRef: c.certificationRef, contractRef: c.contractRef, validUntil: c.validUntil } };
  }

  let entitlement: ExistingDealerReadinessInput["entitlement"] = { state: "read", value: null };
  if (p.entitlement !== null) {
    const e = rec(p.entitlement);
    if (!e || !str(e.status) || !bool(e.cancelAtPeriodEnd) || !optStr(e.paidThrough)) throw new Malformed();
    entitlement = { state: "read", value: { scope: { ...requested }, status: e.status, cancelAtPeriodEnd: e.cancelAtPeriodEnd, paidThrough: e.paidThrough ?? "" } };
  }

  let watchlist: ExistingDealerReadinessInput["watchlist"] = { state: "read", value: null };
  if (p.watchlist !== null) {
    const w = rec(p.watchlist);
    if (!w || !uuid(w.id) || !str(w.status) || !Array.isArray(w.members) || w.members.length > 11) throw new Malformed();
    watchlist = { state: "read", value: { scope: { ...requested }, id: w.id, status: w.status, members: w.members.map(item => {
      const x = rec(item);
      if (!x || !str(x.dealerId) || !str(x.providerDealerId) || !bool(x.sameOem) || !str(x.coverage) || !str(x.state) || !str(x.observation)) throw new Malformed();
      // The directory's own coverage state is the only mapping record there is.
      return { dealerId: x.dealerId, providerDealerId: x.providerDealerId, oem: x.sameOem ? oem : "", mappingVerified: x.coverage === "available", state: x.state, observation: x.observation };
    }) } };
  }
  if (p.license !== null && !rec(p.license)) throw new Malformed();

  const input: ExistingDealerReadinessInput = {
    requested: { ...requested }, evaluatedAt: p.asOf, candidateCommit: policy.commit, maxSourceAgeSeconds: policy.maxAge, expectedCadence: policy.cadence,
    authority, feed, inventory: { state: "read", value: { scope: { ...requested }, complete: inv.complete, rows } },
    factoryCertification,
    // No record certifies the provider rate, and no hosted acceptance record
    // exists: both stay unknown instead of being derived from the license row.
    license: notChecked, entitlement, watchlist, hostedAcceptance: notChecked,
  };
  return { input, unsourced, asOf: p.asOf };
}

export async function readExistingDealerReadiness(
  deps: ExistingDealerReadinessDependencies, bearer: string | null, body: unknown,
): Promise<ExistingDealerReadinessResult> {
  const policy = config(deps.getEnv), requested = parseReadinessRequest(body);
  if (!policy || !requested || !bearer) return denied();
  let identity: Identity | null;
  try { identity = await deps.authenticate(bearer, { tenantId: requested.tenantId, rooftopId: requested.rooftopId }); } catch { return unavailable(); }
  if (!allowed(identity, requested)) return denied();
  let result: { data: unknown; error: unknown };
  try {
    result = await deps.rpc(READINESS_RPC, { p_user: identity.userId, p_tenant: requested.tenantId, p_store: requested.rooftopId, p_oem: requested.oem });
  } catch { return unavailable(); }
  // A failed read is a failure. It is never turned into an empty assessment.
  if (result.error) return unavailable();
  if (result.data === null || result.data === undefined) return denied();
  try {
    const { input, unsourced, asOf } = readinessInputFromPacket(result.data, requested, identity.userId, policy);
    const readiness = assessExistingDealerReadiness(input);
    return { status: 200, headers: noCache, body: { schema: "autospy-existing-dealer-readiness-response/1", requested: { ...requested }, asOf, readiness, unsourced } };
  } catch (e) {
    if (e instanceof Malformed) return unavailable();
    throw e;
  }
}
