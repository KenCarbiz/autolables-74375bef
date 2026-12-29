import { describe, expect, it, vi } from "vitest";
import { NO_CAPABILITIES } from "./contracts";
import { morningNotificationsV2HttpResponse, morningNotificationsV2Request,
  type MorningNotificationItemV2, type MorningNotificationsV2Dependencies, type MorningNotificationsV2Result } from "./morningNotificationsV2";
import { decodeMorningNotificationSeenV2, decodeMorningNotificationsV2 } from "./morningNotificationsV2Contract";

const NOW = new Date("2026-12-13T12:00:00Z");
const LEASE = "2026-12-13T12:00:15Z";
const scope = { tenantId: "a0000000-0000-4000-8000-000000000001", rooftopId: "10000000-0000-4000-8000-000000000001", oem: "CHEVROLET" };
const userId = "40000000-0000-4000-8000-000000000001";
const reportId = "50000000-0000-4000-8000-0000000000aa", commandId = "60000000-0000-4000-8000-000000000001";
const otherReportId = "50000000-0000-4000-8000-000000000002", otherCommandId = "60000000-0000-4000-8000-000000000002";
const itemVersion = "a".repeat(64), catalogFingerprint = "b".repeat(64), seenCatalogFingerprint = "c".repeat(64);
const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true, canViewComparisons: true, oems: ["CHEVROLET"] };
const caller = () => ({ userId, tenantId: scope.tenantId, rooftopId: scope.rooftopId, role: "sales_manager", caps: { ...caps } });
const listRequest = { op: "morning_notifications_list", tenantId: scope.tenantId, rooftopId: scope.rooftopId };
const seenRequest = { ...listRequest, op: "morning_notification_seen", reportId, itemVersion, commandId };
const sensitive = /catalogFingerprint|sourceFingerprint|memberGeneration|grantCommand|controlRevision|watchlistId|p_user|synthetic-contract|synthetic-decoder|packet|vin|price|email/;
function notification(patch: Partial<MorningNotificationItemV2> = {}): MorningNotificationItemV2 {
  return { reportId, itemVersion, reportDate: "2026-12-13", timezone: "America/New_York",
    publishedAt: "2026-12-13T11:50:00Z", dueAt: "2026-12-13T11:55:00Z", expiresAt: "2026-12-13T12:30:00Z", seenAt: null, ...patch };
}
function fixture() {
  let clock = NOW;
  const env: Record<string, string> = { AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true",
    AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED: "true", AUTOSPY_V2_CERTIFIED_CONTRACT_REF: "synthetic-contract",
    AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: "synthetic-decoder" };
  const catalog = { state: "ready", scope: { ...scope }, items: [notification()], catalogFingerprint, validUntil: LEASE };
  const seen = { state: "seen", scope: { ...scope }, reportId, seenAt: "2026-12-13T12:00:00Z", commandId, replayed: false,
    catalogFingerprint: seenCatalogFingerprint, validUntil: LEASE };
  const deps = {
    getEnv: (key: string) => env[key], now: () => clock,
    authenticate: vi.fn<MorningNotificationsV2Dependencies["authenticate"]>(async () => caller()),
    rpc: vi.fn<MorningNotificationsV2Dependencies["rpc"]>(async name => {
      if (name === "autospy_morning_inbox_list_candidate") return { data: catalog, error: null };
      if (name === "autospy_morning_inbox_seen_candidate") return { data: seen, error: null };
      if (name === "autospy_morning_inbox_lease_candidate") return { data: { validUntil: LEASE }, error: null };
      throw Error("unexpected_rpc");
    }),
  } satisfies MorningNotificationsV2Dependencies;
  return { deps, env, catalog, seen, setClock: (date: Date) => { clock = date; } };
}
function listBody(result: MorningNotificationsV2Result) {
  expect(result.status).toBe(200);
  if (result.status !== 200 || result.body.schema !== "autospy-morning-notifications/2") throw Error("expected_inbox");
  return result.body;
}
function seenBody(result: MorningNotificationsV2Result) {
  expect(result.status).toBe(200);
  if (result.status !== 200 || result.body.schema !== "autospy-morning-notification-seen/2") throw Error("expected_seen");
  return result.body;
}
function expectPrivateError(result: MorningNotificationsV2Result, status?: 404 | 503) {
  if (status) expect(result.status).toBe(status);
  expect(result.status).not.toBe(200);
  expect(Object.keys(result.body)).toEqual(["error"]);
  expect(JSON.stringify(result.body)).not.toMatch(sensitive);
  expect(result.headers).toMatchObject({ "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" });
}

describe("V2 authenticated morning notification inbox", () => {
  it("binds the list and final catalog proof to bearer identity, physical scope and certification", async () => {
    const f = fixture(), result = await morningNotificationsV2Request(listRequest, "verified-bearer", f.deps), body = listBody(result);
    const args = { p_user: userId, p_tenant: scope.tenantId, p_store: scope.rooftopId, p_oem: "CHEVROLET",
      p_contract: "synthetic-contract", p_decoder: "synthetic-decoder" };
    expect(f.deps.rpc.mock.calls).toEqual([["autospy_morning_inbox_list_candidate", args],
      ["autospy_morning_inbox_lease_candidate", { ...args, p_catalog_fingerprint: catalogFingerprint }]]);
    expect(f.deps.authenticate).toHaveBeenCalledTimes(2);
    expect(f.deps.authenticate).toHaveBeenNthCalledWith(1, "verified-bearer", { tenantId: scope.tenantId, rooftopId: scope.rooftopId });
    expect(f.deps.authenticate).toHaveBeenNthCalledWith(2, "verified-bearer", { tenantId: scope.tenantId, rooftopId: scope.rooftopId });
    expect(body).toEqual({ schema: "autospy-morning-notifications/2", scope, asOf: NOW.toISOString(),
      validUntil: "2026-12-13T12:00:15.000Z", items: [notification()], unseenCount: 1 });
    expect(JSON.stringify(body)).not.toMatch(sensitive);
    expect(result.headers["Cache-Control"]).toContain("no-store");
  });

  it("derives the count only from displayed items and preserves scheduled and late publication times", async () => {
    const f = fixture();
    f.catalog.items.push(notification({ reportId: otherReportId, itemVersion: "d".repeat(64), publishedAt: "2026-12-13T11:59:00Z",
      seenAt: "2026-12-13T11:59:30Z" }));
    const body = listBody(await morningNotificationsV2Request(listRequest, "token", f.deps));
    expect(body.items).toEqual(f.catalog.items);
    expect(body.unseenCount).toBe(1);
    expect(Date.parse(body.items[0].publishedAt)).toBeLessThan(Date.parse(body.items[0].dueAt));
    expect(Date.parse(body.items[1].publishedAt)).toBeGreaterThan(Date.parse(body.items[1].dueAt));
    f.catalog.items = [];
    const empty = listBody(await morningNotificationsV2Request(listRequest, "token", f.deps));
    expect(empty.items).toEqual([]); expect(empty.unseenCount).toBe(0);
    expect(f.deps.rpc.mock.calls[3][0]).toBe("autospy_morning_inbox_lease_candidate");
  });

  it("sends only the explicit seen command and proves its post-command catalog after reauthentication", async () => {
    const f = fixture(), events: string[] = [], originalRpc = f.deps.rpc.getMockImplementation()!;
    f.deps.authenticate.mockImplementation(async () => { events.push("authenticate"); return caller(); });
    f.deps.rpc.mockImplementation(async (name, args) => { events.push(name); return originalRpc(name, args); });
    const body = seenBody(await morningNotificationsV2Request(seenRequest, "token", f.deps));
    expect(events).toEqual(["authenticate", "autospy_morning_inbox_seen_candidate", "authenticate", "autospy_morning_inbox_lease_candidate"]);
    expect(f.deps.rpc.mock.calls[0]).toEqual(["autospy_morning_inbox_seen_candidate", {
      p_user: userId, p_tenant: scope.tenantId, p_store: scope.rooftopId, p_oem: "CHEVROLET",
      p_contract: "synthetic-contract", p_decoder: "synthetic-decoder", p_report: reportId, p_item_version: itemVersion, p_command: commandId,
    }]);
    expect(f.deps.rpc.mock.calls[1][1].p_catalog_fingerprint).toBe(seenCatalogFingerprint);
    expect(body).toEqual({ schema: "autospy-morning-notification-seen/2", scope, asOf: NOW.toISOString(),
      validUntil: "2026-12-13T12:00:15.000Z", reportId, seenAt: f.seen.seenAt, commandId, replayed: false });
    expect(JSON.stringify(body)).not.toMatch(sensitive);
  });

  it("requires all independent default-off read and notification gates before any identity or SQL lookup", async () => {
    for (const request of [listRequest, seenRequest]) for (const key of ["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_MORNING_REPORTS_ENABLED",
      "AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED", "AUTOSPY_V2_CERTIFIED_CONTRACT_REF", "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]) {
      const f = fixture(); delete f.env[key];
      expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps), 404);
      expect(f.deps.authenticate).not.toHaveBeenCalled(); expect(f.deps.rpc).not.toHaveBeenCalled();
    }
    const f = fixture(); f.env.AUTOSPY_V2_MORNING_PUBLICATION_ENABLED = "false";
    expect((await morningNotificationsV2Request(listRequest, "token", f.deps)).status).toBe(200);
    for (const value of ["", "false", "1", "yes"]) {
      f.env.AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED = value;
      expectPrivateError(await morningNotificationsV2Request(listRequest, "token", f.deps), 404);
    }
  });

  it("accepts only exact browser scope/list/ack keys and cannot receive user, source, authority or delivery controls", async () => {
    const invalid: unknown[] = [null, [], { ...listRequest, reportId }, { ...seenRequest, op: "morning_delivery_configure" },
      { ...seenRequest, commandId: undefined }, { ...seenRequest, itemVersion: undefined }, { ...seenRequest, reportId: "foreign" },
      { ...seenRequest, itemVersion: "A".repeat(64) }, { ...seenRequest, commandId: 123 }, { ...listRequest, tenantId: "missing" },
      { ...listRequest, rooftopId: false }];
    for (const key of ["userId", "role", "p_user", "tenant", "oem", "controlRevision", "grantCommand", "memberGeneration", "sourceFingerprint",
      "catalogFingerprint", "packet", "recipients", "enabled", "policyRevision", "contract", "decoder", "now", "validUntil", "seenAt"]) {
      invalid.push({ ...seenRequest, [key]: "forged" });
    }
    for (const request of invalid) {
      const f = fixture(); expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps), 404);
      expect(f.deps.authenticate).not.toHaveBeenCalled(); expect(f.deps.rpc).not.toHaveBeenCalled();
    }
    const f = fixture(); expectPrivateError(await morningNotificationsV2Request(seenRequest, " ", f.deps), 404);
    expect(f.deps.rpc).not.toHaveBeenCalled();
  });

  it("requires an actual report role, report/comparison capabilities, exact scope and Chevrolet", async () => {
    const deniedCallers = [null, { ...caller(), role: null }, { ...caller(), role: "" }, { ...caller(), role: "salesperson" },
      { ...caller(), role: "finance_manager" }, { ...caller(), userId: "asserted-user" },
      { ...caller(), tenantId: "a0000000-0000-4000-8000-000000000002" },
      { ...caller(), rooftopId: "10000000-0000-4000-8000-000000000002" },
      { ...caller(), caps: { ...caps, available: false } }, { ...caller(), caps: { ...caps, canViewReports: false } },
      { ...caller(), caps: { ...caps, canViewComparisons: false } }, { ...caller(), caps: { ...caps, oems: ["FORD"] } }];
    for (const identity of deniedCallers) {
      const f = fixture(); f.deps.authenticate.mockResolvedValue(identity);
      expectPrivateError(await morningNotificationsV2Request(listRequest, "token", f.deps), 404);
      expect(f.deps.rpc).not.toHaveBeenCalled();
    }
    for (const role of ["owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "inventory_manager"]) {
      const f = fixture(); f.deps.authenticate.mockResolvedValue({ ...caller(), role });
      expect((await morningNotificationsV2Request(listRequest, "token", f.deps)).status).toBe(200);
    }
    const f = fixture(); f.deps.authenticate.mockResolvedValue({ ...caller(), role: undefined } as unknown as ReturnType<typeof caller>);
    expectPrivateError(await morningNotificationsV2Request(listRequest, "token", f.deps), 404);
  });

  it("withholds all metadata after membership revocation, scope change or identity change during either first RPC", async () => {
    for (const request of [listRequest, seenRequest]) for (const current of [null,
      { ...caller(), userId: "40000000-0000-4000-8000-000000000002" }, { ...caller(), role: null },
      { ...caller(), rooftopId: "10000000-0000-4000-8000-000000000002" }, { ...caller(), caps: { ...caps, canViewReports: false } }]) {
      const f = fixture(); f.deps.authenticate.mockResolvedValueOnce(caller()).mockResolvedValueOnce(current);
      expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps), 404);
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    }
  });

  it("rechecks every runtime flag and certification after authentication, first RPC and final lease", async () => {
    for (const request of [listRequest, seenRequest]) for (const stage of ["first_auth", "first_rpc", "second_auth", "lease"]) {
      for (const key of ["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_MORNING_REPORTS_ENABLED", "AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED",
        "AUTOSPY_V2_CERTIFIED_CONTRACT_REF", "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]) {
        const f = fixture(), change = () => { f.env[key] = key.endsWith("ENABLED") ? "false" : "changed-certification"; };
        if (stage.endsWith("auth")) {
          let calls = 0;
          f.deps.authenticate.mockImplementation(async () => { if (++calls === (stage === "first_auth" ? 1 : 2)) change(); return caller(); });
        } else {
          const original = f.deps.rpc.getMockImplementation()!;
          f.deps.rpc.mockImplementation(async (name, args) => {
            const result = await original(name, args);
            if ((stage === "lease") === name.endsWith("lease_candidate")) change();
            return result;
          });
        }
        expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps), 404);
      }
    }
  });

  it("requires a fresh SQL catalog proof for disabled controls, revocations, source drift and expired authority", async () => {
    for (const request of [listRequest, seenRequest]) for (const proof of [{ data: null, error: null }, { data: {}, error: null },
      { data: { validUntil: LEASE }, error: "private permission details" }, { data: { validUntil: NOW.toISOString() }, error: null },
      { data: { validUntil: "2026-12-13 12:00:15" }, error: null }, { data: { validUntil: LEASE, sourceFingerprint: "secret" }, error: null }]) {
      const f = fixture(), original = f.deps.rpc.getMockImplementation()!;
      f.deps.rpc.mockImplementation((name, args) => name.endsWith("lease_candidate") ? Promise.resolve(proof) : original(name, args));
      expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps), 404);
      expect(f.deps.authenticate).toHaveBeenCalledTimes(2);
    }
  });

  it("minimizes absent/foreign/stale command denials and never retries an uncertain mutation outcome", async () => {
    for (const response of [{ data: null, error: null }, { data: null, error: "foreign command replay" },
      { data: null, error: { message: "expired item or revoked recipient grant", detail: "private member generation" } }]) {
      const f = fixture(); f.deps.rpc.mockResolvedValueOnce(response);
      expectPrivateError(await morningNotificationsV2Request(seenRequest, "token", f.deps));
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
      expect(f.deps.rpc.mock.calls[0][1]).toMatchObject({ p_report: reportId, p_item_version: itemVersion, p_command: commandId });
    }
    const f = fixture(); f.deps.rpc.mockRejectedValueOnce(Error("connection lost after possible commit"));
    expectPrivateError(await morningNotificationsV2Request(seenRequest, "token", f.deps), 503);
    expect(f.deps.rpc).toHaveBeenCalledTimes(1);
  });

  it("returns a replay receipt only under current authentication and a final current catalog lease", async () => {
    const f = fixture(); f.seen.replayed = true; f.seen.seenAt = "2026-12-13T11:59:00Z";
    const body = seenBody(await morningNotificationsV2Request(seenRequest, "token", f.deps));
    expect(body).toMatchObject({ replayed: true, seenAt: "2026-12-13T11:59:00Z", commandId });
    expect(f.deps.authenticate).toHaveBeenCalledTimes(2); expect(f.deps.rpc).toHaveBeenCalledTimes(2);
    for (const stage of ["initial", "reauth", "lease"]) {
      const revoked = fixture(); revoked.seen.replayed = true;
      if (stage === "initial") revoked.deps.authenticate.mockResolvedValueOnce(null);
      if (stage === "reauth") revoked.deps.authenticate.mockResolvedValueOnce(caller()).mockResolvedValueOnce(null);
      if (stage === "lease") revoked.deps.rpc.mockResolvedValueOnce({ data: revoked.seen, error: null }).mockResolvedValueOnce({ data: null, error: null });
      expectPrivateError(await morningNotificationsV2Request(seenRequest, "token", revoked.deps), 404);
    }
  });

  it("rejects foreign report/command receipts, nonboolean replay and expired or malformed acknowledgements", async () => {
    for (const patch of [{ reportId: otherReportId }, { commandId: otherCommandId }, { replayed: "true" },
      { seenAt: "2026-12-13T12:00:01Z" }, { seenAt: null }, { seenAt: "2026-02-30T00:00:00Z" },
      { validUntil: NOW.toISOString() }, { scope: { ...scope, oem: "FORD" } }, { state: "ready" },
      { catalogFingerprint: "opaque" }, { sourceFingerprint: "a".repeat(64) }]) {
      const f = fixture(); f.deps.rpc.mockResolvedValueOnce({ data: { ...f.seen, ...patch }, error: null });
      expectPrivateError(await morningNotificationsV2Request(seenRequest, "token", f.deps), 503);
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    }
  });

  it("rejects noncurrent, duplicate, oversized or malformed inbox rows as a whole", async () => {
    const malformedRows: unknown[] = [null, { ...notification(), dueAt: null }, { ...notification(), dueAt: "2026-12-13T12:01:00Z" },
      { ...notification(), publishedAt: "2026-12-13T12:01:00Z" }, { ...notification(), expiresAt: NOW.toISOString() },
      { ...notification(), seenAt: "2026-12-13T11:54:00Z" }, { ...notification(), seenAt: "2026-12-13T12:00:01Z" },
      { ...notification(), reportDate: "2026-02-30" }, { ...notification(), timezone: "Unsupported/Private-Label" },
      { ...notification(), timezone: "+01:00" }, { ...notification(), itemVersion: "not-a-digest" },
      { ...notification(), publishedAt: "December 13, 2026 11:50:00 GMT" }, { ...notification(), dueAt: "2026-12-13T11:55:00" },
      { ...notification(), grantCommand: commandId }];
    const patches: unknown[] = [{ items: [notification(), notification()] }, { items: [notification(), notification({ reportId: reportId.toUpperCase() })] },
      { items: Array.from({ length: 51 }, () => notification()) }, { scope: { ...scope, rooftopopId: scope.rooftopId } },
      { scope: { ...scope, tenantId: "a0000000-0000-4000-8000-000000000002" } }, { catalogFingerprint: "invalid" },
      { validUntil: NOW.toISOString() }, { unseenCount: 1 }, ...malformedRows.map(row => ({ items: [row] }))];
    for (const patch of patches) {
      const f = fixture(); f.deps.rpc.mockResolvedValueOnce({ data: { ...f.catalog, ...patch as object }, error: null });
      expectPrivateError(await morningNotificationsV2Request(listRequest, "token", f.deps), 503);
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    }
  });

  it("bounds the lease by original availability, first catalog validity and the final SQL deadline", async () => {
    const end = "2026-12-13T12:00:02Z";
    for (const source of ["item", "first_catalog", "final_lease"]) {
      const f = fixture();
      if (source === "item") f.catalog.items[0].expiresAt = end;
      if (source === "first_catalog") f.catalog.validUntil = end;
      if (source === "final_lease") f.deps.rpc.mockResolvedValueOnce({ data: f.catalog, error: null }).mockResolvedValueOnce({ data: { validUntil: end }, error: null });
      expect(listBody(await morningNotificationsV2Request(listRequest, "token", f.deps)).validUntil).toBe("2026-12-13T12:00:02.000Z");
    }
    const f = fixture(); f.seen.validUntil = end;
    expect(seenBody(await morningNotificationsV2Request(seenRequest, "token", f.deps)).validUntil).toBe("2026-12-13T12:00:02.000Z");
    const slow = fixture(), original = slow.deps.rpc.getMockImplementation()!;
    slow.deps.rpc.mockImplementation(async (name, args) => {
      const result = await original(name, args); if (name.endsWith("lease_candidate")) slow.setClock(new Date(NOW.getTime() + 8_000)); return result;
    });
    const body = listBody(await morningNotificationsV2Request(listRequest, "token", slow.deps));
    expect(body.asOf).toBe("2026-12-13T12:00:08.000Z"); expect(body.validUntil).toBe("2026-12-13T12:00:15.000Z");
    expect(body.items[0]).toEqual(notification());
  });

  it("withholds metadata if lease waits or response processing consume the deadline or clocks regress", async () => {
    for (const request of [listRequest, seenRequest]) {
      for (const leaseTime of [NOW.getTime() + 15_000, NOW.getTime() - 1, NaN]) {
        const f = fixture(), original = f.deps.rpc.getMockImplementation()!;
        f.deps.rpc.mockImplementation(async (name, args) => {
          const result = await original(name, args); if (name.endsWith("lease_candidate")) f.setClock(new Date(leaseTime)); return result;
        });
        expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps));
      }
      for (const finish of [NOW.getTime() + 15_000, NOW.getTime() - 1, NaN]) {
        const f = fixture(); f.deps.now = vi.fn().mockReturnValueOnce(NOW).mockReturnValueOnce(NOW).mockReturnValueOnce(new Date(finish));
        expectPrivateError(await morningNotificationsV2Request(request, "token", f.deps), 503);
      }
    }
  });

  it("checks the actual serialized HTTP response before releasing either protected envelope", async () => {
    for (const request of [listRequest, seenRequest]) {
      const f = fixture(), result = await morningNotificationsV2Request(request, "token", f.deps);
      const normal = morningNotificationsV2HttpResponse(result, (status, body, headers) => new Response(JSON.stringify(body), { status, headers }), () => NOW);
      expect(normal.status).toBe(200); expect(normal.headers.get("Cache-Control")).toContain("no-store");
      expect(new TextEncoder().encode(await normal.text()).byteLength).toBeLessThanOrEqual(256_000);
      for (const finish of [NOW.getTime() + 15_000, NOW.getTime() - 1, NaN]) {
        let clock = NOW;
        const late = morningNotificationsV2HttpResponse(result, (status, body, headers) => {
          const serialized = new Response(JSON.stringify(body), { status, headers }); clock = new Date(finish); return serialized;
        }, () => clock);
        expect(late.status).toBe(503); expect(await late.json()).toEqual({ error: "morning_notification_unavailable" });
        expect(late.headers.get("Cache-Control")).toContain("no-store");
      }
    }
  });
});

describe("strict notification browser contracts", () => {
  it("accepts minimized list and explicit acknowledgement envelopes, including SQL microsecond timestamps", async () => {
    const f = fixture(); f.catalog.items[0].dueAt = "2026-12-13T11:55:00.123456+00:00";
    const list = listBody(await morningNotificationsV2Request(listRequest, "token", f.deps));
    expect(decodeMorningNotificationsV2(list, scope, NOW.getTime())).toEqual(list);
    const seen = seenBody(await morningNotificationsV2Request(seenRequest, "token", f.deps));
    expect(decodeMorningNotificationSeenV2(seen, scope, NOW.getTime(), reportId, commandId)).toEqual(seen);
  });

  it("rejects a mismatched count, duplicate IDs, unknown fields and a lease beyond any displayed item", async () => {
    const f = fixture(), good = listBody(await morningNotificationsV2Request(listRequest, "token", f.deps));
    const patches: unknown[] = [{ ...good, unseenCount: 0 }, { ...good, unseenCount: "1" }, { ...good, unseenCount: 0.5 },
      { ...good, items: [good.items[0], good.items[0]], unseenCount: 2 }, { ...good, items: Array.from({ length: 51 }, () => good.items[0]), unseenCount: 51 },
      { ...good, items: [{ ...good.items[0], sourceFingerprint: "a".repeat(64) }] }, { ...good, catalogFingerprint },
      { ...good, scope: { ...scope, grantRevision: 1 } }, { ...good, items: [{ ...good.items[0], expiresAt: "2026-12-13T12:00:01Z" }] },
      { ...good, items: [{ ...good.items[0], seenAt: "2026-12-13T11:59:00Z" }] }];
    for (const value of patches) expect(decodeMorningNotificationsV2(value, scope, NOW.getTime())).toBeNull();
  });

  it("rejects future, unzoned, invalid-calendar or incoherent item times without repairing rows", async () => {
    const f = fixture(), good = listBody(await morningNotificationsV2Request(listRequest, "token", f.deps));
    for (const patch of [{ reportDate: "2026-02-30" }, { reportDate: "2026-2-3" }, { dueAt: null }, { dueAt: "2026-12-13T12:00:01Z" },
      { publishedAt: "2026-12-13T12:00:01Z" }, { publishedAt: "2026-12-13T11:50:00" }, { publishedAt: "2026-02-30T11:50:00Z" },
      { seenAt: "2026-12-13T11:54:59Z" }, { seenAt: "2026-12-13T12:00:01Z" }, { expiresAt: NOW.toISOString() },
      { timezone: "Unsupported/Secret" }, { timezone: " UTC " }, { timezone: "+00:00" }, { itemVersion: "a".repeat(63) }]) {
      expect(decodeMorningNotificationsV2({ ...good, items: [{ ...good.items[0], ...patch }] }, scope, NOW.getTime())).toBeNull();
    }
  });

  it("requires exact current scope, schema and a nonregressing lease no longer than fifteen seconds", async () => {
    const f = fixture(), list = listBody(await morningNotificationsV2Request(listRequest, "token", f.deps));
    const seen = seenBody(await morningNotificationsV2Request(seenRequest, "token", f.deps));
    for (const patch of [{ scope: { ...scope, tenantId: "a0000000-0000-4000-8000-000000000002" } },
      { scope: { ...scope, oem: "FORD" } }, { schema: "unknown" }, { asOf: "2026-12-13T12:00:01Z" },
      { asOf: "2026-12-13T11:59:59Z" }, { validUntil: NOW.toISOString() }, { validUntil: "2026-12-13T12:00:16Z" },
      { validUntil: "2026-12-13T12:00:15" }, { asOf: 0 }]) {
      expect(decodeMorningNotificationsV2({ ...list, ...patch }, scope, NOW.getTime())).toBeNull();
      expect(decodeMorningNotificationSeenV2({ ...seen, ...patch }, scope, NOW.getTime(), reportId, commandId)).toBeNull();
    }
    for (const at of [NOW.getTime() - 1, NOW.getTime() + 15_000, NaN, Infinity]) {
      expect(decodeMorningNotificationsV2(list, scope, at)).toBeNull();
      expect(decodeMorningNotificationSeenV2(seen, scope, at, reportId, commandId)).toBeNull();
    }
  });

  it("binds acknowledgements to the exact expected command and report and rejects private fields or future seen times", async () => {
    const f = fixture(), good = seenBody(await morningNotificationsV2Request(seenRequest, "token", f.deps));
    expect(decodeMorningNotificationSeenV2(good, scope, NOW.getTime(), otherReportId, commandId)).toBeNull();
    expect(decodeMorningNotificationSeenV2(good, scope, NOW.getTime(), reportId, otherCommandId)).toBeNull();
    for (const patch of [{ replayed: 1 }, { seenAt: null }, { seenAt: "2026-12-13T12:00:01Z" },
      { seenAt: "2026-12-13T11:59:00" }, { catalogFingerprint }, { itemVersion }, { commandId: "unknown" }, { reportId: "unknown" }]) {
      expect(decodeMorningNotificationSeenV2({ ...good, ...patch }, scope, NOW.getTime(), reportId, commandId)).toBeNull();
    }
    expect(decodeMorningNotificationSeenV2({ ...good, replayed: true }, scope, NOW.getTime(), reportId, commandId)).toMatchObject({ replayed: true });
    expect(decodeMorningNotificationSeenV2({ error: "not_found" }, scope, NOW.getTime(), reportId, commandId)).toBeNull();
    expect(decodeMorningNotificationsV2({ error: "not_found" }, scope, NOW.getTime())).toBeNull();
  });
});
