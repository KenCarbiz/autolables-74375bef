import { describe, expect, it, vi } from "vitest";
import { NO_CAPABILITIES } from "./contracts";
import { factory, price } from "./inventoryPositionReportV2.fixture";
import { morningReportsV2HttpResponse, morningReportsV2Request, type MorningReportsV2Dependencies,
  type MorningReportsV2Result } from "./morningReportsV2";
import { decodeMorningReportReadV2, decodeMorningReportsListV2 } from "./morningReportsV2Contract";

const NOW = new Date("2026-12-13T12:00:00Z");
const OBSERVED = "2026-12-13T10:00:00Z", EVIDENCE_END = "2026-12-13T13:00:00Z";
const scope = { tenantId: "a0000000-0000-4000-8000-000000000001", rooftopId: "10000000-0000-4000-8000-000000000001", oem: "CHEVROLET" };
const userId = "40000000-0000-4000-8000-000000000001", reportId = "50000000-0000-4000-8000-000000000001";
const watchlistId = "60000000-0000-4000-8000-000000000001";
const watchlistFingerprint = "0123456789abcdef0123456789abcdef", sourceFingerprint = "a".repeat(64), catalogFingerprint = "b".repeat(64);
const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true, canViewComparisons: true, oems: ["CHEVROLET"] };
const listRequest = { op: "morning_reports_list", tenantId: scope.tenantId, rooftopId: scope.rooftopId };
const readRequest = { ...listRequest, op: "morning_report_read", reportId };
const vin = (n: number) => "1GCZZZZ00T" + String(n).padStart(7, "0");
function metadata() {
  return { reportId, scope: { ...scope }, watchlistId, policyRevision: 3, localDate: "2026-12-13", timezone: "America/New_York",
    deliveryRequestedLocalTime: "09:00", dueAt: "2026-12-13T14:00:00Z", publishedAt: "2026-12-13T11:50:00Z",
    reportAsOf: "2026-12-13T11:49:59Z", expiresAt: "2026-12-13T12:30:00Z", watchlistVersion: 7,
    watchlistFingerprint, sourceFingerprint, notificationState: "held", status: "ready" };
}
function packet() {
  const build = { year: 2026, make: "CHEVROLET", model: "Silverado 1500", trim: "LT", drivetrain: "4WD", powertrain: "gas V8", body: "crew cab" };
  const selectedDealers = Array.from({ length: 5 }, (_, i) => ({ rooftopId: "dealer" + i, name: "Synthetic dealer " + i, oem: "CHEVROLET", status: "fresh" }));
  return { state: "ready", schema: "autospy-live-evidence-candidate/1", scope: { ...scope }, asOf: NOW.toISOString(),
    licenseExpiresAt: EVIDENCE_END, watchlistVersion: 7, watchlistFingerprint, unclassifiedOwnInventory: 1,
    selectedDealers, own: [5_200_000, 5_000_000, 4_900_000, 4_800_000].map((advertisedCents, i) => ({
      listingId: "own" + i, stockNumber: "S" + i, vin: vin(i + 1), ymm: "2026 Chevrolet Silverado 1500", trim: "LT", rawBuild: { ...build },
      advertisedCents, priceBasis: "advertised_cash", priceObservedAt: OBSERVED, priceExpiresAt: EVIDENCE_END,
      factory: i === 3 ? null : factory(vin(i + 1)), factoryExpiresAt: EVIDENCE_END,
    })), competitors: selectedDealers.map((dealer, i) => ({ evidence: { evidenceId: "observation" + i, rooftopId: dealer.rooftopId,
      listingInstanceId: "listing" + i, vin: vin(100 + i), build: { ...build }, price: price(5_000_000 + i * 100_000), observedAt: OBSERVED },
      factory: factory(vin(100 + i)), factoryExpiresAt: EVIDENCE_END, msrpCents: 6_000_000, availability: "active", expiresAt: EVIDENCE_END })),
  };
}
function fixture() {
  let clock = NOW;
  const env: Record<string, string> = { AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true",
    AUTOSPY_V2_CERTIFIED_CONTRACT_REF: "synthetic-contract", AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: "synthetic-decoder" };
  const report = metadata(), evidence = packet();
  const catalog = { state: "ready", scope: { ...scope }, reports: [report], catalogFingerprint, validUntil: "2026-12-13T12:00:15Z" };
  const read = { state: "ready", metadata: report, packet: evidence };
  const deps = {
    getEnv: (key: string) => env[key], now: () => clock,
    authenticate: vi.fn<MorningReportsV2Dependencies["authenticate"]>(async () => ({ ...scope, userId, caps })),
    rpc: vi.fn<MorningReportsV2Dependencies["rpc"]>(async name => {
      if (name === "autospy_morning_report_list_candidate") return { data: catalog, error: null };
      if (name === "autospy_morning_report_read_candidate") return { data: read, error: null };
      if (name === "autospy_morning_report_list_lease_candidate" || name === "autospy_morning_report_lease_candidate") {
        return { data: { validUntil: "2026-12-13T12:00:15Z" }, error: null };
      }
      throw Error("unexpected_rpc");
    }),
  } satisfies MorningReportsV2Dependencies;
  return { deps, env, report, evidence, catalog, read, setClock: (date: Date) => { clock = date; } };
}
const sensitive = /sourceFingerprint|catalogFingerprint|watchlistFingerprint|policyRevision|rawBuild|synthetic-contract|synthetic-decoder|p_user|packet/;
function readBody(result: MorningReportsV2Result) {
  expect(result.status).toBe(200);
  if (result.status !== 200 || result.body.schema !== "autospy-morning-report/2") throw Error("expected_ready_read");
  return result.body;
}
function listBody(result: MorningReportsV2Result) {
  expect(result.status).toBe(200);
  if (result.status !== 200 || result.body.schema !== "autospy-morning-reports/2") throw Error("expected_ready_list");
  return result.body;
}

describe("V2 full-inventory morning report request", () => {
  it("binds list and final catalog proof to the authenticated user and certified configuration", async () => {
    const { deps } = fixture();
    const result = await morningReportsV2Request(listRequest, "verified-bearer", deps), body = listBody(result);
    const args = { p_user: userId, p_tenant: scope.tenantId, p_store: scope.rooftopId, p_oem: "CHEVROLET",
      p_contract: "synthetic-contract", p_decoder: "synthetic-decoder" };
    expect(deps.rpc.mock.calls).toEqual([["autospy_morning_report_list_candidate", args],
      ["autospy_morning_report_list_lease_candidate", { ...args, p_catalog_fingerprint: catalogFingerprint }]]);
    expect(deps.authenticate).toHaveBeenCalledTimes(2);
    expect(deps.authenticate).toHaveBeenCalledWith("verified-bearer", { tenantId: scope.tenantId, rooftopId: scope.rooftopId });
    expect(body).toMatchObject({ scope, asOf: NOW.toISOString(), validUntil: "2026-12-13T12:00:15.000Z", reports: [{ reportId, status: "ready", notificationState: "held" }] });
    expect(JSON.stringify(body)).not.toMatch(sensitive);
    expect(result.headers["Cache-Control"]).toContain("no-store");
  });

  it("reads every eligible VIN including unchanged prices and missing evidence without a change-only filter", async () => {
    const f = fixture(), body = readBody(await morningReportsV2Request(readRequest, "token", f.deps));
    expect(body.data.totals).toMatchObject({ inventory: 4, ranked: 3, aboveLowest: 1, atLowest: 1, belowLowest: 1, insufficientEvidence: 1 });
    expect(body.data.rows.map(row => row.ownAdvertisedCents)).toEqual([5_200_000, 5_000_000, 4_900_000, 4_800_000]);
    expect(body.data.rows.every(row => row.priceObservedAt === OBSERVED)).toBe(true);
    expect(body.data.unclassifiedOwnInventory).toBe(1);
    expect(body.data.strategicRecommendations).toBe("not_authorized");
    expect(body.metadata).toMatchObject({ reportAsOf: "2026-12-13T11:49:59Z", publishedAt: "2026-12-13T11:50:00Z" });
    expect(body.asOf).toBe(NOW.toISOString());
    expect(body.data.asOf).toBe(body.asOf);
    expect(body.validUntil).toBe(body.data.validUntil);
    expect(f.deps.rpc.mock.calls[1]).toEqual(["autospy_morning_report_lease_candidate", {
      p_user: userId, p_tenant: scope.tenantId, p_store: scope.rooftopId, p_oem: "CHEVROLET", p_contract: "synthetic-contract",
      p_decoder: "synthetic-decoder", p_report: reportId, p_source_fingerprint: sourceFingerprint,
    }]);
    expect(JSON.stringify(body)).not.toMatch(sensitive);
    expect(body).not.toHaveProperty("events");
    expect(body).not.toHaveProperty("impact");
    // dueAt is later today: it controls notification eligibility, not reads.
    expect(Date.parse(f.report.dueAt)).toBeGreaterThan(NOW.getTime());
  });

  it("lists historical status metadata under a fresh lease without replaying prices", async () => {
    const f = fixture();
    f.catalog.reports.push({ ...metadata(), reportId: "50000000-0000-4000-8000-000000000002", status: "expired",
      reportAsOf: "2026-12-12T10:00:00Z", publishedAt: "2026-12-12T10:00:01Z", expiresAt: "2026-12-12T11:00:00Z" });
    f.catalog.reports.push({ ...metadata(), reportId: "50000000-0000-4000-8000-000000000003", status: "superseded" });
    f.catalog.reports.push({ ...metadata(), reportId: "50000000-0000-4000-8000-000000000004", status: "unavailable" });
    const body = listBody(await morningReportsV2Request(listRequest, "token", f.deps));
    expect(body.reports.map(row => row.status)).toEqual(["ready", "expired", "superseded", "unavailable"]);
    expect(body.validUntil).toBe("2026-12-13T12:00:15.000Z");
    expect(JSON.stringify(body)).not.toMatch(/advertisedCents|rows|offers|packet/);
  });

  it("permits a current portal read when a nonexistent local delivery time leaves dueAt null", async () => {
    const f = fixture();
    f.deps.rpc.mockResolvedValueOnce({ data: { ...f.read, metadata: { ...f.report, dueAt: null } }, error: null });
    const body = readBody(await morningReportsV2Request(readRequest, "token", f.deps));
    expect(body.metadata.notificationState).toBe("held");
    expect(body.metadata).not.toHaveProperty("dueAt");
  });

  it("authorizes an empty report list without fabricating reports", async () => {
    const f = fixture(); f.catalog.reports = [];
    expect(listBody(await morningReportsV2Request(listRequest, "token", f.deps)).reports).toEqual([]);
    expect(f.deps.rpc.mock.calls[1][0]).toBe("autospy_morning_report_list_lease_candidate");
  });

  it("requires independent default-off read configuration before any identity or database lookup", async () => {
    for (const key of ["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_MORNING_REPORTS_ENABLED", "AUTOSPY_V2_CERTIFIED_CONTRACT_REF", "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]) {
      const f = fixture(); delete f.env[key];
      expect((await morningReportsV2Request(readRequest, "token", f.deps)).body).toEqual({ error: "not_found" });
      expect(f.deps.authenticate).not.toHaveBeenCalled(); expect(f.deps.rpc).not.toHaveBeenCalled();
    }
  });

  it("accepts only list/read operation and exact browser scope/report identifiers", async () => {
    const invalid: unknown[] = [null, [], { ...listRequest, reportId }, { ...readRequest, reportId: "foreign-text" },
      { ...readRequest, op: "morning_report_publish" }, { ...listRequest, tenantId: "unknown" }, { ...listRequest, rooftopId: "synthesized" }];
    for (const key of ["userId", "p_user", "plan", "packet", "license", "contract", "decoder", "recipients", "now", "validUntil", "oem"]) invalid.push({ ...readRequest, [key]: "forged" });
    for (const body of invalid) {
      const f = fixture(); expect((await morningReportsV2Request(body, "token", f.deps)).status).toBe(404);
      expect(f.deps.authenticate).not.toHaveBeenCalled(); expect(f.deps.rpc).not.toHaveBeenCalled();
    }
    const f = fixture(); expect((await morningReportsV2Request(readRequest, " ", f.deps)).status).toBe(404);
  });

  it("denies unavailable staff capabilities, foreign scope and unsupported OEM before reading", async () => {
    for (const identity of [null, { ...scope, userId, caps: { ...caps, canViewReports: false } },
      { ...scope, userId, caps: { ...caps, canViewComparisons: false } }, { ...scope, userId, caps: { ...caps, oems: ["FORD"] } },
      { ...scope, userId: "browser-asserted", caps }, { ...scope, rooftopId: "10000000-0000-4000-8000-000000000002", userId, caps }]) {
      const f = fixture(); f.deps.authenticate.mockResolvedValue(identity);
      expect((await morningReportsV2Request(readRequest, "token", f.deps)).body).toEqual({ error: "not_found" });
      expect(f.deps.rpc).not.toHaveBeenCalled();
    }
  });

  it("withholds even report metadata after revocation or identity change during either operation", async () => {
    for (const request of [listRequest, readRequest]) for (const current of [null, { ...scope, userId: "40000000-0000-4000-8000-000000000002", caps },
      { ...scope, userId, caps: { ...caps, canViewReports: false } }]) {
      const f = fixture(); f.deps.authenticate.mockResolvedValueOnce({ ...scope, userId, caps }).mockResolvedValueOnce(current);
      expect(await morningReportsV2Request(request, "token", f.deps)).toMatchObject({ status: 404, body: { error: "not_found" } });
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    }
  });

  it("rechecks release, contract and decoder changes after awaited callbacks", async () => {
    for (const stage of ["authenticate", "read", "lease"]) for (const key of ["AUTOSPY_V2_MORNING_REPORTS_ENABLED", "AUTOSPY_V2_CERTIFIED_CONTRACT_REF", "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]) {
      const f = fixture(), change = () => { f.env[key] = key.endsWith("ENABLED") ? "false" : "changed-certification"; };
      if (stage === "authenticate") f.deps.authenticate.mockImplementation(async () => { change(); return { ...scope, userId, caps }; });
      else {
        const original = f.deps.rpc.getMockImplementation()!;
        f.deps.rpc.mockImplementation(async (name, args) => { const result = await original(name, args); if (name.endsWith(stage === "read" ? "read_candidate" : "lease_candidate")) change(); return result; });
      }
      expect((await morningReportsV2Request(readRequest, "token", f.deps)).body).toEqual({ error: "not_found" });
    }
  });

  it("requires the final report/catalog proof and discloses no denial metadata", async () => {
    for (const request of [listRequest, readRequest]) for (const proof of [{ data: null, error: null }, { data: {}, error: null },
      { data: { validUntil: EVIDENCE_END }, error: "private SQL error" }, { data: { validUntil: NOW.toISOString() }, error: null },
      { data: { validUntil: EVIDENCE_END, unexpected: true }, error: null }]) {
      const f = fixture(), original = f.deps.rpc.getMockImplementation()!;
      f.deps.rpc.mockImplementation((name, args) => name.endsWith("lease_candidate") ? Promise.resolve(proof) : original(name, args));
      expect(await morningReportsV2Request(request, "token", f.deps)).toMatchObject({ status: 404, body: { error: "not_found" } });
    }
  });

  it("fails closed for missing, malformed, foreign or noncurrent source envelopes", async () => {
    for (const data of [null, { state: "unavailable", metadata: metadata() },
      { state: "ready", metadata: { ...metadata(), scope: { ...scope, tenantId: "foreign" } }, packet: packet() },
      { state: "ready", metadata: { ...metadata(), reportId: "50000000-0000-4000-8000-000000000002" }, packet: packet() },
      { state: "ready", metadata: { ...metadata(), status: "superseded" }, packet: packet() },
      { state: "ready", metadata: { ...metadata(), timezone: "Unsupported/Private-Label" }, packet: packet() },
      { state: "ready", metadata: metadata(), packet: { ...packet(), watchlistFingerprint: "c".repeat(32) } },
      { state: "ready", metadata: metadata(), packet: { ...packet(), scope: { ...scope, rooftopId: "foreign" } } },
      { state: "ready", metadata: metadata(), packet: { ...packet(), own: {} } }]) {
      const f = fixture(); f.deps.rpc.mockResolvedValueOnce({ data, error: null });
      const result = await morningReportsV2Request(readRequest, "token", f.deps);
      expect(result.status).not.toBe(200); expect(Object.keys(result.body)).toEqual(["error"]);
      expect(JSON.stringify(result.body)).not.toMatch(/reportId|publishedAt|advertisedCents|foreign/);
    }
    const f = fixture(); f.deps.rpc.mockRejectedValueOnce(Error("raw provider secret"));
    expect((await morningReportsV2Request(readRequest, "token", f.deps)).body).toEqual({ error: "morning_report_unavailable" });
  });

  it("rejects duplicate, oversized, foreign and malformed catalogs", async () => {
    for (const patch of [{ reports: [metadata(), metadata()] }, { reports: Array.from({ length: 51 }, metadata) },
      { scope: { ...scope, rooftopId: "foreign" } }, { catalogFingerprint: "forged" }, { validUntil: NOW.toISOString() },
      { reports: [{ ...metadata(), reportAsOf: "2026-12-13T12:01:00Z" }] }]) {
      const f = fixture(); f.deps.rpc.mockResolvedValueOnce({ data: { ...f.catalog, ...patch }, error: null });
      expect((await morningReportsV2Request(listRequest, "token", f.deps)).body).toEqual({ error: "morning_report_unavailable" });
    }
  });

  it("bounds response lifetime by authority, original report expiry and every priced evidence deadline", async () => {
    for (const source of ["authority", "report", "own", "competitor", "factory", "license"]) {
      const f = fixture(), end = "2026-12-13T12:00:02Z";
      if (source === "report") f.report.expiresAt = end;
      if (source === "own") f.evidence.own[0].priceExpiresAt = end;
      if (source === "competitor") f.evidence.competitors[0].expiresAt = end;
      if (source === "factory") f.evidence.competitors[0].factoryExpiresAt = end;
      if (source === "license") f.evidence.licenseExpiresAt = end;
      if (source === "authority") f.deps.rpc.mockResolvedValueOnce({ data: f.read, error: null }).mockResolvedValueOnce({ data: { validUntil: end }, error: null });
      expect(readBody(await morningReportsV2Request(readRequest, "token", f.deps)).validUntil).toBe("2026-12-13T12:00:02.000Z");
    }
  });

  it("preserves publication and observation timestamps while validating at the actual later read time", async () => {
    const f = fixture(), original = f.deps.rpc.getMockImplementation()!;
    f.deps.rpc.mockImplementation(async (name, args) => { const result = await original(name, args); if (name.endsWith("lease_candidate")) f.setClock(new Date(NOW.getTime() + 8_000)); return result; });
    const body = readBody(await morningReportsV2Request(readRequest, "token", f.deps));
    expect(body.asOf).toBe("2026-12-13T12:00:08.000Z");
    expect(body.metadata.publishedAt).toBe("2026-12-13T11:50:00Z");
    expect(body.metadata.reportAsOf).toBe("2026-12-13T11:49:59Z");
    expect(body.data.rows[0].priceObservedAt).toBe(OBSERVED);
    expect(body.data.rows[0].headline.offers[0].observedAt).toBe(OBSERVED);
  });

  it("withholds expired reports, exact-age-boundary evidence and leases consumed by slow callbacks", async () => {
    const expired = fixture(); expired.report.expiresAt = NOW.toISOString();
    expect((await morningReportsV2Request(readRequest, "token", expired.deps)).status).not.toBe(200);
    const old = fixture(); old.evidence.own[0].priceObservedAt = "2026-12-12T12:00:00Z";
    expect((await morningReportsV2Request(readRequest, "token", old.deps)).status).toBe(503);
    for (const request of [listRequest, readRequest]) {
      const f = fixture(), original = f.deps.rpc.getMockImplementation()!;
      f.deps.rpc.mockImplementation(async (name, args) => { const result = await original(name, args); if (name.endsWith("lease_candidate")) f.setClock(new Date(NOW.getTime() + 15_000)); return result; });
      expect((await morningReportsV2Request(request, "token", f.deps)).status).not.toBe(200);
    }
  });

  it("drops a projected response if processing consumes its lease or the clock regresses", async () => {
    for (const finish of [NOW.getTime() + 15_000, NOW.getTime() - 1, NaN]) {
      const f = fixture(); f.deps.now = vi.fn().mockReturnValueOnce(NOW).mockReturnValueOnce(NOW).mockReturnValueOnce(new Date(finish));
      expect((await morningReportsV2Request(readRequest, "token", f.deps)).body).toEqual({ error: "morning_report_unavailable" });
    }
  });

  it("checks the actual serialized HTTP Response before releasing protected data", async () => {
    for (const request of [listRequest, readRequest]) {
      const f = fixture(), result = await morningReportsV2Request(request, "token", f.deps);
      const normal = morningReportsV2HttpResponse(result, (status, body, headers) => new Response(JSON.stringify(body), { status, headers }), () => NOW);
      expect(normal.status).toBe(200); expect(normal.headers.get("Cache-Control")).toContain("no-store");
      let clock = NOW;
      const late = morningReportsV2HttpResponse(result, (status, body, headers) => {
        const response = new Response(JSON.stringify(body), { status, headers }); clock = new Date(NOW.getTime() + 15_000); return response;
      }, () => clock);
      expect(late.status).toBe(503); expect(await late.json()).toEqual({ error: "morning_report_unavailable" });
      expect(late.headers.get("Cache-Control")).toContain("no-store");
    }
  });
});

describe("V2 morning report browser contract", () => {
  it("accepts minimized authenticated list/read envelopes with immutable publication metadata", async () => {
    const f = fixture(), read = readBody(await morningReportsV2Request(readRequest, "token", f.deps));
    expect(decodeMorningReportReadV2(read, scope, NOW.getTime(), reportId)).toEqual(read);
    const list = listBody(await morningReportsV2Request(listRequest, "token", f.deps));
    expect(decodeMorningReportsListV2(list, scope, NOW.getTime())).toEqual(list);
  });

  it("rejects malformed nested rows and offers instead of repairing or recomputing them", async () => {
    const f = fixture(), good = readBody(await morningReportsV2Request(readRequest, "token", f.deps));
    for (const mutate of [
      (body: typeof good) => { (body.data.rows[0] as unknown as Record<string, unknown>).headline = null; },
      (body: typeof good) => { (body.data.rows[0].headline.offers[0] as unknown as Record<string, unknown>).advertisedCents = "5000000"; },
      (body: typeof good) => { (body.data.rows[0].headline.offers[0] as unknown as Record<string, unknown>).observedAt = "invalid"; },
      (body: typeof good) => { body.data.rows[0].headline.offers[0].advertisedCents = -1; },
    ]) {
      const malformed = structuredClone(good); mutate(malformed);
      expect(decodeMorningReportReadV2(malformed, scope, NOW.getTime(), reportId)).toBeNull();
    }
  });

  it("rejects wrong report/scope, expired or inconsistent leases and private fields", async () => {
    const f = fixture(), good = readBody(await morningReportsV2Request(readRequest, "token", f.deps));
    const patches: unknown[] = [{ ...good, scope: { ...scope, rooftopId: "10000000-0000-4000-8000-000000000002" } },
      { ...good, asOf: "2026-12-13T12:00:01Z" }, { ...good, validUntil: "2026-12-13T12:00:14Z" },
      { ...good, sourceFingerprint }, { ...good, metadata: { ...good.metadata, sourceFingerprint } },
      { ...good, metadata: { ...good.metadata, status: "superseded" } },
      { ...good, metadata: { ...good.metadata, expiresAt: "2026-12-13T12:00:01Z" } },
      { ...good, data: { ...good.data, scope: { ...scope, tenantId: "foreign" } } }];
    for (const patch of patches) expect(decodeMorningReportReadV2(patch, scope, NOW.getTime(), reportId)).toBeNull();
    expect(decodeMorningReportReadV2(good, scope, NOW.getTime(), "50000000-0000-4000-8000-000000000002")).toBeNull();
    expect(decodeMorningReportReadV2(good, scope, NOW.getTime() + 15_000, reportId)).toBeNull();
    expect(decodeMorningReportReadV2({ error: "not_found" }, scope, NOW.getTime(), reportId)).toBeNull();
  });

  it("rejects duplicate or malformed history metadata and a list lease beyond a ready report", async () => {
    const f = fixture(), good = listBody(await morningReportsV2Request(listRequest, "token", f.deps));
    for (const patch of [{ ...good, reports: [good.reports[0], good.reports[0]] },
      { ...good, reports: [{ ...good.reports[0], status: "unknown" }] },
      { ...good, reports: [{ ...good.reports[0], deliveryRequestedLocalTime: "29:90" }] },
      { ...good, reports: [{ ...good.reports[0], timezone: "Unsupported/Private-Label" }] },
      { ...good, reports: [{ ...good.reports[0], expiresAt: "2026-12-13T12:00:01Z" }] },
      { ...good, reports: [{ ...good.reports[0], reportAsOf: "2026-12-13T12:01:00Z" }] },
      { ...good, catalogFingerprint }]) expect(decodeMorningReportsListV2(patch, scope, NOW.getTime())).toBeNull();
  });
});
