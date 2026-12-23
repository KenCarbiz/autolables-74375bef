import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  askInstantVin, centsToDollars, classifyRefusal, drawable, invokeTransport, isRequestId, newRequestId, normalizeStoreId,
  parseInstantVinAnswer, previewLookup, readInstantVin, resetInstantVinSwitch, sessionRequest,
} from "./instantVin";

const dir = "data/instant-vin/v1/";
const fixture = (name: string) => JSON.parse(readFileSync(`${dir}response-${name}.json`, "utf8")) as { status: number; body: Record<string, unknown> };
const VIN = "5N1DL1FS7TC000017";
const ready = () => {
  const { body } = fixture("ready");
  (body.sticker as Record<string, unknown>).preview_svg = readFileSync(`${dir}sticker-preview-ready.svg`, "utf8");
  return body;
};

describe("readInstantVin", () => {
  it("reads the service's own ready answer", () => {
    const view = readInstantVin(ready(), VIN.toLowerCase());
    expect(view).not.toBeNull();
    expect(view?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(view?.priceRows.map((r) => r.value)).toEqual(["$58,650", "$1,595", "$1,395", "$61,640"]);
    expect(view?.pricingNote).toMatch(/^The total equals base MSRP/);
    expect(view?.epaLine).toBe("22 city / 28 highway / 24 combined MPG (EPA, fueleconomy.gov, current estimate)");
    expect(view?.safetyLine).toBe("NHTSA overall safety rating: 5 of 5 stars.");
    expect(view?.label).toBe("Reconstructed factory build report");
    expect(view?.disclosure).toMatch(/not the original manufacturer-issued Monroney label and is not an FTC Buyers Guide/);
    expect(view?.imageSrc?.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
  });

  it("shows nothing for another VIN, another contract or a state without a result", () => {
    expect(readInstantVin(ready(), "1HGCM82633A004352")).toBeNull();
    expect(readInstantVin({ ...ready(), contract: "instant-vin/2" }, VIN)).toBeNull();
    for (const name of ["match", "ambiguous-match", "lookup-failure", "unauthorized", "disabled", "invalid-vin", "provider-timeout", "budget-refused"]) {
      const { body } = fixture(name);
      const vin = isRecord(body.result) && typeof body.result.vin === "string" ? body.result.vin : VIN;
      expect(readInstantVin(body, vin), name).toBeNull();
    }
    expect(readInstantVin(null, VIN)).toBeNull();
  });

  it("leaves a missing figure out and never shows mileage for an ambiguous EPA record", () => {
    const { body } = fixture("partial-epa-ambiguous");
    const result = body.result as Record<string, unknown>;
    const view = readInstantVin(body, String(result.vin));
    expect(view?.completeness).toBe("partial");
    expect(view?.epaLine).toMatch(/more than one EPA record/);
    expect(view?.epaLine).not.toMatch(/\d+ city/);
    const noTotal = ready();
    ((noTotal.result as Record<string, unknown>).pricing as Record<string, unknown>).stated_total_cents = null;
    const bare = readInstantVin(noTotal, VIN);
    expect(bare?.priceRows.map((r) => r.key)).toEqual(["base", "options", "destination"]);
    expect(bare?.pricingNote).toBe("The decode did not include a total MSRP.");
    expect(centsToDollars(null)).toBeNull();
    expect(centsToDollars(0.5)).toBeNull();
  });

  it("draws nothing when the vehicle has no approved template", () => {
    const { body } = fixture("unsupported-no-build");
    const result = body.result as Record<string, unknown>;
    const view = readInstantVin({ ...body, sticker: { preview_svg: "<svg/>" } }, String(result.vin));
    expect(view?.imageSrc ?? null).toBeNull();
  });
});

describe("askInstantVin", () => {
  beforeEach(() => resetInstantVinSwitch());
  const T1 = "00000000-0000-4000-8000-000000000001";
  const S1 = "00000000-0000-4000-8000-0000000005a1";
  const S2 = "00000000-0000-4000-8000-0000000005a2";
  const NONE = { storeId: null };

  it("stops asking once the function says it is off or is not deployed", async () => {
    for (const refusal of [{ data: fixture("disabled").body, status: 403 }, { data: null, status: 404 }]) {
      resetInstantVinSwitch();
      const invoke = vi.fn().mockResolvedValue(refusal);
      expect(await askInstantVin(VIN, T1, invoke, NONE)).toBeNull();
      expect(await askInstantVin(VIN, T1, invoke, NONE)).toBeNull();
      expect(invoke).toHaveBeenCalledTimes(1);
    }
  });

  it("asks again after a failure, for the member's own tenant, with a request id", async () => {
    const invoke = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue({ data: ready(), status: 200 });
    expect(await askInstantVin(VIN, T1, invoke, NONE)).toBeNull();
    expect((await askInstantVin(VIN, T1, invoke, NONE))?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(invoke).toHaveBeenLastCalledWith({ vin: VIN, tenant_id: T1, want: "preview", request_id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it("names the store, asks once per store, keeps one store switched off apart from another, and drops an answer for another store", async () => {
    const invoke = vi.fn(async (body: { store_id?: string }) => (body.store_id === S2 ? { data: fixture("disabled").body, status: 403 } : { data: ready(), status: 200 }));
    expect((await askInstantVin(VIN, T1, invoke, { storeId: S1.toUpperCase() }))?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(invoke).toHaveBeenLastCalledWith(expect.objectContaining({ store_id: S1 }));
    expect(await askInstantVin(VIN, T1, invoke, { storeId: S2 })).toBeNull();
    expect(await askInstantVin(VIN, T1, invoke, { storeId: S2 })).toBeNull();
    expect(await askInstantVin(VIN, T1, invoke, { storeId: S1 })).not.toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(await askInstantVin(VIN, T1, invoke, { storeId: "not-a-store" })).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
    resetInstantVinSwitch();
    const elsewhere = vi.fn().mockResolvedValue({ data: { ...ready(), store_id: S2 }, status: 200 });
    expect(await askInstantVin(VIN, T1, elsewhere, { storeId: S1 })).toBeNull();
  });

  it("sends nothing without a tenant (COR-14), and never buys the same VIN twice in a page", async () => {
    const invoke = vi.fn().mockResolvedValue({ data: ready(), status: 200 });
    expect(await askInstantVin(VIN, null, invoke, NONE)).toBeNull();
    expect(await askInstantVin(VIN, "", invoke, NONE)).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    const [a, b] = await Promise.all([askInstantVin(VIN, T1, invoke, NONE), askInstantVin(VIN.toLowerCase(), T1, invoke, NONE)]);
    expect(a?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(b).toBe(a);
    expect((await askInstantVin(VIN, T1, invoke, NONE))?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0]).not.toHaveProperty("store_id");
    await askInstantVin(VIN, "00000000-0000-4000-8000-000000000002", invoke, NONE);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});

describe("parseInstantVinAnswer", () => {
  const lookup = (name: string, vin = VIN) => {
    const { status, body } = fixture(name);
    return parseInstantVinAnswer({ status, data: body }, { mode: "lookup", vin });
  };

  it("reads every instant-vin/1 fixture, the decode session as the reuse token", () => {
    const ready = lookup("ready");
    expect(ready).toMatchObject({
      kind: "result", state: "complete", sticker: { pages: 1 },
      reuse: { token: "ivs1.fixture-placeholder.sealed", expiresAt: "2026-12-22T00:30:00.000Z" },
      dataRevision: { decode: "neovin:ad440389b5f3", epa: "live:fueleconomy.gov", nhtsa: "live:api.nhtsa.gov", templates: expect.stringMatching(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/) },
    });
    expect(ready.kind === "result" && ready.result.pricing.stated_total_cents).toBe(6164000);
    expect(lookup("partial-epa-ambiguous")).toMatchObject({ kind: "result", state: "partial" });
    expect(lookup("unsupported-no-build", "JN1BJ1CW0LW000029")).toMatchObject({ kind: "result", state: "unavailable", sticker: null });
    const expected: Record<string, string> = {
      "match": "inventory_match", "ambiguous-match": "inventory_ambiguous", "lookup-failure": "inventory_unconfirmed",
      "unauthorized": "unauthorized", "disabled": "disabled", "invalid-vin": "invalid_vin", "provider-timeout": "provider_unavailable",
      "provider-rate-limited": "provider_unavailable", "budget-refused": "budget",
      "budget-refused-live-cap": "budget", "budget-refused-claim-cap": "budget", "decode-in-flight": "in_flight",
      "recently-decoded": "duplicate_recent_pull", "charge-uncertain": "duplicate_recent_pull", "sister-app-not-enabled": "unauthorized",
      "session-invalid": "reuse_invalid", "session-expired": "reuse_expired", "session-unconfigured": "reuse_unavailable",
      "enrich-without-session": "reuse_unavailable", "render-without-session": "reuse_unavailable",
    };
    for (const [name, refusal] of Object.entries(expected)) expect(lookup(name), name).toMatchObject({ kind: "refusal", refusal });
    expect(lookup("decode-in-flight")).toMatchObject({ retryAfterSeconds: 2, detail: "claim_in_flight" });
    expect(lookup("session-pdf")).toMatchObject({ kind: "result", state: "complete", sticker: { pdfBase64: "JVBERi0=" }, reuse: { token: "ivs1.fixture-placeholder.sealed" } });
    expect(lookup("unsupported-no-build", "JN1BJ1CW0LW000029")).toMatchObject({ reuse: { token: "ivs1.fixture-placeholder.sealed" } });
  });

  it("reads the converged fields: enrichment, session reuse, want, retry hints and the repurchase flag", () => {
    expect(lookup("preview-epa-deferred")).toMatchObject({
      kind: "result", state: "partial", want: "preview", sessionReuse: "issued", enrichment: { epa: "deferred", nhtsa: "complete" },
      dataRevision: { epa: "none" },
    });
    expect(lookup("session-enrich")).toMatchObject({ kind: "result", want: "enrich", sessionReuse: "reused", enrichment: { epa: "complete", nhtsa: "complete" } });
    expect(lookup("decode-in-flight")).toMatchObject({ kind: "refusal", retryAfterMs: 1500, retryAfterSeconds: 2, repurchaseRequiresConfirmation: false });
    for (const name of ["recently-decoded", "charge-uncertain"]) expect(lookup(name), name).toMatchObject({ kind: "refusal", repurchaseRequiresConfirmation: true });
    expect(lookup("session-expired")).toMatchObject({ kind: "refusal", want: "pdf", reason: "session_expired" });
    const old = parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "complete", result: fixture("ready").body.result } }, { mode: "lookup", vin: VIN });
    expect(old).toMatchObject({ kind: "result", enrichment: null, sessionReuse: null, want: null, reuse: null });
    expect(parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "provider_pending", reason: "decode_in_flight", retry_after_seconds: 4 } }, { mode: "lookup" }))
      .toMatchObject({ retryAfterMs: 4000, repurchaseRequiresConfirmation: false });
  });

  it("reads a retry hint given in milliseconds", () => {
    expect(parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "provider_pending", reason: "decode_in_flight", retry_after_ms: 2100 } }, { mode: "lookup" }))
      .toMatchObject({ refusal: "in_flight", retryAfterSeconds: 3 });
  });

  it("reads the optional phase 2 fields: decode session, expiry, data revision and stage timings", () => {
    const { status, body } = fixture("ready");
    const { session: _s, session_expires_at: _e, ...noSession } = body;
    const legacy = parseInstantVinAnswer({ status, data: { ...noSession, reuse_token: "p.s", reuse_expires_at: "2026-12-22T00:20:00.000Z" } }, { mode: "lookup", vin: VIN });
    expect(legacy).toMatchObject({ kind: "result", reuse: { token: "p.s", expiresAt: "2026-12-22T00:20:00.000Z" } });
    const a = parseInstantVinAnswer({
      status,
      data: {
        ...body, session: "p.s", session_expires_at: "2026-12-22T00:30:00.000Z",
        data_revision: { decode: "neovin:0123456789ab", epa: "local:epa-2026-12", nhtsa: "live:api.nhtsa.gov", templates: "1.0.0" },
        timings_ms: { inventory: 4, decode: 900, epa: 3, nhtsa: 2, compose_render: 120, total: 1030 },
      },
    }, { mode: "lookup", vin: VIN });
    expect(a).toMatchObject({
      kind: "result", reuse: { token: "p.s", expiresAt: "2026-12-22T00:30:00.000Z" },
      dataRevision: { decode: "neovin:0123456789ab", epa: "local:epa-2026-12", nhtsa: "live:api.nhtsa.gov", templates: "1.0.0" },
      timings: { epa: 3, nhtsa: 2, total: 1030 },
    });
  });

  it("takes a render answer's completeness from its result", () => {
    const { body } = fixture("partial-epa-ambiguous");
    const a = parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "ready", result: body.result, sticker: { pdf_base64: "JVBERi0=", pages: 1 } } }, { mode: "render" });
    expect(a).toMatchObject({ kind: "result", mode: "render", state: "partial", sticker: { previewSvg: null, pdfBase64: "JVBERi0=" } });
    expect(a.kind === "result" && drawable(a)).toBe(false);
  });

  it("names each render refusal, the session's included, and reads a server without render mode as reuse_unavailable", () => {
    for (const reason of ["reuse_unavailable", "reuse_invalid", "reuse_expired", "reuse_tenant_mismatch"]) {
      expect(parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "unavailable", reason } }, { mode: "render" })).toMatchObject({ kind: "refusal", refusal: reason });
    }
    const session: Record<string, string> = {
      session_invalid: "reuse_invalid", session_malformed: "reuse_invalid", session_wrong_vin: "reuse_invalid",
      session_expired: "reuse_expired", session_unconfigured: "reuse_unavailable", session_missing: "reuse_unavailable",
    };
    for (const [reason, refusal] of Object.entries(session)) {
      expect(parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "unavailable", reason } }, { mode: "render" })).toMatchObject({ kind: "refusal", refusal });
    }
    expect(parseInstantVinAnswer({ status: 400, data: fixture("invalid-vin").body }, { mode: "render" })).toMatchObject({ refusal: "reuse_unavailable" });
  });

  it("refuses anything it cannot vouch for", () => {
    expect(parseInstantVinAnswer({ status: 200, data: { ...ready(), contract: "instant-vin/2" } }, { mode: "lookup", vin: VIN })).toMatchObject({ kind: "broken", why: "contract_mismatch" });
    expect(parseInstantVinAnswer({ status: 200, data: ready() }, { mode: "lookup", vin: "1HGCM82633A004352" })).toMatchObject({ kind: "broken", why: "vin_mismatch" });
    expect(parseInstantVinAnswer({ status: 404, data: null }, { mode: "lookup" })).toMatchObject({ kind: "broken", why: "not_deployed" });
    expect(parseInstantVinAnswer({ status: 502, data: "Bad gateway" }, { mode: "lookup" })).toMatchObject({ kind: "broken", why: "no_answer" });
    expect(parseInstantVinAnswer({ status: 200, data: { contract: "instant-vin/1", state: "complete", result: { vin: VIN } } }, { mode: "lookup", vin: VIN })).toMatchObject({ kind: "broken", why: "malformed" });
  });

  it("reads a retry time given in seconds or as a time", () => {
    const now = Date.parse("2026-12-22T15:00:00Z");
    const body = { contract: "instant-vin/1", state: "disabled", reason: "budget_refused", detail: "pull_duplicate_recent_pull" };
    expect(parseInstantVinAnswer({ status: 200, data: { ...body, retry_after_seconds: 300 } }, { mode: "lookup", now })).toMatchObject({ retryAfterSeconds: 300 });
    expect(parseInstantVinAnswer({ status: 200, data: { ...body, retry_at: "2026-12-22T15:10:00Z" } }, { mode: "lookup", now })).toMatchObject({ retryAfterSeconds: 600 });
    expect(parseInstantVinAnswer({ status: 200, data: body }, { mode: "lookup", now })).toMatchObject({ retryAfterSeconds: null });
  });
});

describe("classifyRefusal", () => {
  it.each([
    ["disabled", "budget_refused", "pull_emergency_stop", "emergency_stop"],
    ["disabled", "budget_refused", "pull_duplicate_recent_pull", "duplicate_recent_pull"],
    ["disabled", "duplicate_recent_pull", null, "duplicate_recent_pull"],
    ["disabled", "budget_refused", "pull_in_flight", "in_flight"],
    ["disabled", "budget_refused", "pull_daily_cap", "budget"],
    ["disabled", "budget_refused", "pull_tenant_daily_cap", "budget"],
    ["disabled", "budget_refused", "pull_monthly_cap", "budget"],
    ["disabled", "budget_refused", "pull_tenant_monthly_cap", "budget"],
    ["disabled", "budget_refused", "pull_not_authorized", "disabled"],
    ["disabled", "budget_refused", "pull_product_disabled", "disabled"],
    ["disabled", "budget_refused", "pull_gate_unavailable", "budget"],
    ["disabled", "budget_refused", "claim_monthly_cap", "budget"],
    ["disabled", "budget_refused", "claim_employee_daily_cap", "budget"],
    ["disabled", "budget_refused", "claim_tenant_not_authorized", "disabled"],
    ["disabled", "budget_refused", "claim_rooftop_mismatch", "disabled"],
    ["disabled", "budget_refused", "claim_gate_unavailable", "budget"],
    ["provider_pending", "decode_in_flight", "claim_in_flight", "in_flight"],
    ["unavailable", "recently_decoded", "claim_recently_decoded", "duplicate_recent_pull"],
    ["unavailable", "charge_uncertain", "claim_charge_uncertain", "duplicate_recent_pull"],
    ["disabled", "budget_refused", null, "budget"],
    ["disabled", "not_configured", null, "not_configured"],
    ["disabled", "disabled", null, "disabled"],
    ["unsupported", "provider_unsupported", null, "unsupported"],
    ["unavailable", "provider_error", "500", "provider_unavailable"],
    ["confirmed_miss", "stock_entry", null, "stock_entry"],
    ["cancelled", "cancelled", null, "cancelled"],
    ["unavailable", "store_required", null, "store_required"],
    ["unauthorized", "store_not_in_tenant", null, "store_not_in_tenant"],
    ["disabled", "store_not_enabled", null, "store_not_enabled"],
    ["unauthorized", "session_wrong_store", null, "reuse_invalid"],
  ] as const)("%s / %s / %s is %s", (state, reason, detail, expected) => {
    expect(classifyRefusal(state, reason, detail, "lookup")).toBe(expected);
  });
});

describe("requests and transport", () => {
  it("names the store on the lookup and on every session request, lower-cased, and never an unreadable one", () => {
    const S = "00000000-0000-4000-8000-0000000005A1";
    expect(previewLookup(VIN, "t1", { storeId: S })).toEqual({ vin: VIN, tenant_id: "t1", want: "preview", store_id: S.toLowerCase() });
    expect(previewLookup(VIN, "t1", { storeId: null })).toEqual({ vin: VIN, tenant_id: "t1", want: "preview" });
    expect(previewLookup(VIN, "t1", { storeId: "store-1" })).toEqual({ vin: VIN, tenant_id: "t1", want: "preview" });
    for (const want of ["preview", "enrich", "pdf"] as const) {
      expect(sessionRequest(VIN, "t1", "ivs1.a.b", want, S)).toEqual({ vin: VIN, tenant_id: "t1", session: "ivs1.a.b", want, store_id: S.toLowerCase() });
    }
    expect(sessionRequest(VIN, "t1", "ivs1.a.b", "pdf")).not.toHaveProperty("mode");
    expect(normalizeStoreId(S)).toBe(S.toLowerCase());
  });

  it("refuses a result that says it was answered for another store, and reads one that names the store asked for", () => {
    const S1 = "00000000-0000-4000-8000-0000000005a1";
    const S2 = "00000000-0000-4000-8000-0000000005a2";
    const at = (store_id: unknown) => ({ status: 200, data: { ...ready(), store_id } });
    expect(parseInstantVinAnswer(at(S2), { mode: "lookup", vin: VIN, storeId: S1 })).toMatchObject({ kind: "broken", why: "store_mismatch" });
    expect(parseInstantVinAnswer(at("garbage"), { mode: "lookup", vin: VIN, storeId: S1 })).toMatchObject({ kind: "broken", why: "store_mismatch" });
    expect(parseInstantVinAnswer(at(S1.toUpperCase()), { mode: "lookup", vin: VIN, storeId: S1 })).toMatchObject({ kind: "result", storeId: S1 });
    expect(parseInstantVinAnswer({ status: 200, data: ready() }, { mode: "lookup", vin: VIN, storeId: S1 })).toMatchObject({ kind: "result", storeId: null });
    expect(parseInstantVinAnswer(at(S2), { mode: "lookup", vin: VIN, storeId: null })).toMatchObject({ kind: "result", storeId: S2 });
  });

  it("asks for the preview first, presents the session for everything after, and carries the claim keys only when set", () => {
    const id = newRequestId();
    expect(isRequestId(id)).toBe(true);
    expect(newRequestId()).not.toBe(id);
    expect(previewLookup(VIN, "t1")).toEqual({ vin: VIN, tenant_id: "t1", want: "preview" });
    expect(previewLookup(VIN, "t1", { requestId: id })).toEqual({ vin: VIN, tenant_id: "t1", want: "preview", request_id: id });
    expect(previewLookup(VIN, "t1", { requestId: id, confirmRepurchase: true })).toEqual({ vin: VIN, tenant_id: "t1", want: "preview", request_id: id, confirm_repurchase: true });
    expect(previewLookup(VIN, "t1", { confirmRepurchase: false })).toEqual({ vin: VIN, tenant_id: "t1", want: "preview" });
    for (const want of ["preview", "enrich", "pdf"] as const) {
      expect(sessionRequest(VIN, "t1", "ivs1.a.b", want)).toEqual({ vin: VIN, tenant_id: "t1", session: "ivs1.a.b", want });
    }
    expect(isRequestId("not-a-uuid")).toBe(false);
  });

  it("reads a refusal out of an HTTP error and rethrows a network failure", async () => {
    const ok = invokeTransport(async () => ({ data: { contract: "instant-vin/1" }, error: null }));
    expect(await ok(previewLookup(VIN, "t1"))).toEqual({ status: 200, data: { contract: "instant-vin/1" } });
    const refused = invokeTransport(async () => ({ data: null, error: { context: new Response(JSON.stringify(fixture("disabled").body), { status: 403 }) } }));
    expect(await refused(previewLookup(VIN, "t1"))).toEqual({ status: 403, data: fixture("disabled").body });
    const down = invokeTransport(async () => ({ data: null, error: new TypeError("Failed to fetch") }));
    await expect(down(previewLookup(VIN, "t1"))).rejects.toThrow("Failed to fetch");
  });
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
