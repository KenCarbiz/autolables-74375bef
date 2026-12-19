import { describe, expect, it } from "vitest";
import {
  captureNeovinResponse, raiseVehicleException, redactSecrets, requestTierOf, sanitizeEndpoint, responseTextHash, sourceSnapshotOf,
} from "../../../supabase/functions/_shared/neovinCapture.ts";
import { fakeAdmin } from "./__fixtures__/fakeAdmin.ts";
import { QX80_PARTIAL_BUILD_SPECS } from "../../../supabase/tests/edgeShared/__fixtures__/neovinResponses.ts";
import { QX80_VIN, TENANT } from "./__fixtures__/neovinRecovery.ts";

const SECRET = "MCKEY-SECRET-123";
const STRICT_URL = `https://api.marketcheck.com/v2/decode/car/neovin/${QX80_VIN}/specs?api_key=${SECRET}`;
const TEXT = JSON.stringify(QX80_PARTIAL_BUILD_SPECS);

const input = (over: Record<string, unknown> = {}) => ({
  tenantId: TENANT, vehicleId: "l1", vin: QX80_VIN, url: STRICT_URL, requestTier: "neovin_strict" as const,
  httpStatus: 200, payload: QX80_PARTIAL_BUILD_SPECS, responseText: TEXT, fetchedAt: "2026-12-01T12:00:00Z", ...over,
});

describe("redaction", () => {
  it("masks every credential parameter, not only the first api_key, and bearer tokens", () => {
    const s = redactSecrets(`GET https://x/y?api_key=${SECRET}&vin=1&token=T0K&Secret=S3&apikey=A1 failed; retry ?access_token=AT9&key=K9 Bearer abc.def`);
    for (const leaked of [SECRET, "T0K", "S3", "A1", "AT9", "K9", "abc.def"]) expect(s).not.toContain(leaked);
    expect(s).toContain("api_key=***");
    expect(s).toContain("vin=1");
    expect(redactSecrets("monkey=1&turkey=2")).toBe("monkey=1&turkey=2");
  });

  it("the stored endpoint drops credential parameters and keeps the request's meaning", () => {
    const e = sanitizeEndpoint(`${STRICT_URL}&include_generic=true&token=abc`);
    expect(e).not.toMatch(/api_key|token|MCKEY/);
    expect(e).toContain("include_generic=true");
    expect(requestTierOf(e)).toBe("neovin_include_generic");
    expect(requestTierOf(sanitizeEndpoint(STRICT_URL))).toBe("neovin_strict");
    expect(requestTierOf(`https://api.marketcheck.com/v2/decode/car/${QX80_VIN}?api_key=x`)).toBe("basic_decoder");
  });
});

describe("captureNeovinResponse", () => {
  it("stores the response, selects the id back and hashes the response text", async () => {
    const admin = fakeAdmin({});
    const c = await captureNeovinResponse(admin, input());
    expect(c.status).toBe("stored");
    expect(c.snapshotId).toMatch(/^neovin_snapshots-/);
    expect(c.payloadHash).toBe(await responseTextHash(TEXT));
    const row = admin.log.find((o) => o.op === "insert")!.rows![0];
    expect(row).toMatchObject({
      tenant_id: TENANT, vin: QX80_VIN, payload_hash: c.payloadHash, http_status: 200, request_tier: "neovin_strict",
      response_bytes: new TextEncoder().encode(TEXT).length, capture_context: { hash_basis: "response_text" },
    });
    expect(row.payload).toEqual(QX80_PARTIAL_BUILD_SPECS);
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(sourceSnapshotOf(c)).toEqual({
      id: c.snapshotId, payload_hash: c.payloadHash, endpoint: sanitizeEndpoint(STRICT_URL),
      request_tier: "neovin_strict", fetched_at: "2026-12-01T12:00:00Z", capture_status: "stored",
    });
  });

  it("still archives the response when the capture-metadata columns are not migrated yet", async () => {
    const admin = fakeAdmin({}, {
      insert: (_t, rows) => ("request_tier" in rows[0]
        ? { data: null, error: { code: "PGRST204", message: "Could not find the 'capture_context' column of 'neovin_snapshots' in the schema cache" } }
        : undefined),
    });
    const c = await captureNeovinResponse(admin, input());
    expect(c.status).toBe("stored");
    expect(c.snapshotId).toMatch(/^neovin_snapshots-/);
    const inserts = admin.log.filter((o) => o.op === "insert");
    expect(inserts).toHaveLength(2);
    expect(inserts[1].rows![0]).not.toHaveProperty("request_tier");
    expect(inserts[1].rows![0]).toMatchObject({ payload_hash: c.payloadHash, payload: QX80_PARTIAL_BUILD_SPECS });
  });

  it("any other insert error is a failed capture, not a retry", async () => {
    const admin = fakeAdmin({}, { insert: () => ({ data: null, error: { code: "42501", message: "permission denied" } }) });
    const c = await captureNeovinResponse(admin, input());
    expect(c.status).toBe("failed");
    expect(admin.log.filter((o) => o.op === "insert")).toHaveLength(1);
  });

  it("a unique violation resolves the existing row's id by tenant, VIN and hash", async () => {
    const hash = await responseTextHash(TEXT);
    const admin = fakeAdmin(
      { neovin_snapshots: [{ id: "existing-1", tenant_id: TENANT, vin: QX80_VIN, payload_hash: hash, fetched_at: "2026-09-06T00:00:00Z" }] },
      { insert: () => ({ data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } }) },
    );
    const c = await captureNeovinResponse(admin, input());
    expect(c).toMatchObject({ status: "deduplicated", snapshotId: "existing-1", payloadHash: hash });
    const lookup = admin.log.filter((o) => o.op === "select" && o.table === "neovin_snapshots").at(-1)!;
    expect(lookup.filters).toEqual(expect.arrayContaining([["eq", "tenant_id", TENANT], ["eq", "vin", QX80_VIN], ["eq", "payload_hash", hash]]));
  });

  it("an ignored duplicate (no row returned, no error) also resolves the existing id", async () => {
    const hash = await responseTextHash(TEXT);
    const admin = fakeAdmin(
      { neovin_snapshots: [{ id: "existing-2", tenant_id: TENANT, vin: QX80_VIN, payload_hash: hash }] },
      { insert: () => ({ data: [], error: null }) },
    );
    expect(await captureNeovinResponse(admin, input())).toMatchObject({ status: "deduplicated", snapshotId: "existing-2" });
  });

  it("with no tenant, an identical response is matched with IS NULL and not inserted again", async () => {
    const hash = await responseTextHash(TEXT);
    const admin = fakeAdmin({ neovin_snapshots: [
      { id: "other-tenant", tenant_id: TENANT, vin: QX80_VIN, payload_hash: hash },
      { id: "untenanted", tenant_id: null, vin: QX80_VIN, payload_hash: hash },
    ] });
    const c = await captureNeovinResponse(admin, input({ tenantId: null }));
    expect(c).toMatchObject({ status: "deduplicated", snapshotId: "untenanted" });
    expect(admin.log.some((o) => o.op === "insert")).toBe(false);
    expect(admin.log[0].filters).toContainEqual(["is", "tenant_id", null]);
  });

  it("an error returned by the database is a failed capture, redacted", async () => {
    const admin = fakeAdmin({}, {
      insert: () => ({ data: null, error: { code: "42703", message: `column "request_tier" does not exist (${STRICT_URL})` } }),
    });
    const c = await captureNeovinResponse(admin, input());
    expect(c).toMatchObject({ status: "failed", snapshotId: null, errorCode: "42703" });
    expect(c.error).toContain("request_tier");
    expect(c.error).not.toContain(SECRET);
  });

  it("a thrown client error is a failed capture, redacted", async () => {
    const admin = fakeAdmin({}, { insert: () => { throw new Error(`fetch failed for ${STRICT_URL}`); } });
    const c = await captureNeovinResponse(admin, input());
    expect(c).toMatchObject({ status: "failed", snapshotId: null, errorCode: "capture_threw" });
    expect(c.error).not.toContain(SECRET);
  });

  it("a duplicate whose existing row cannot be found is never reported as stored", async () => {
    const admin = fakeAdmin({}, { insert: () => ({ data: null, error: { code: "23505", message: "duplicate" } }) });
    expect(await captureNeovinResponse(admin, input())).toMatchObject({ status: "failed", errorCode: "capture_unconfirmed" });
  });
});

describe("raiseVehicleException", () => {
  const row = {
    tenant_id: TENANT, vin: QX80_VIN, exception_type: "neovin_capture_failed", severity: "high" as const,
    title: "t", explanation: `failed at ${STRICT_URL}`, source_values: {}, recommended_action: "r",
  };
  it("inserts one open exception and refreshes it instead of duplicating", async () => {
    const admin = fakeAdmin({});
    expect(await raiseVehicleException(admin, row)).toBe(true);
    expect(await raiseVehicleException(admin, row)).toBe(true);
    expect(admin.db.vehicle_exceptions).toHaveLength(1);
    expect(admin.db.vehicle_exceptions[0]).toMatchObject({ status: "open", exception_type: "neovin_capture_failed" });
    expect(String(admin.db.vehicle_exceptions[0].explanation)).not.toContain(SECRET);
  });
});
