import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SHARED_HERO_LABELS, validateSharedSnapshot, type SharedScope,
} from "../../functions/marketpass-snapshot/contract";
import { readCurrentMarketPassSnapshot } from "../../functions/marketpass-snapshot/read";

// AutoFilm's supabase/functions/marketpass-link/shared_contract.ts pins the same
// digest. Change both copies and both pins together.
const CONTRACT_SHA256 = "aef12bb1d5a779be3a82feb188be0556b5787e9f2cdde792c6f6c5bc0b98e716";

const SCOPE: SharedScope = {
  tenantId: "a0000000-0000-4000-8000-000000000001", storeId: "a2000000-0000-4000-8000-000000000001",
  instanceId: "a4000000-0000-4000-8000-000000000001", vin: "JN8AZ3CC0T9622822",
};
const snap = (over: Record<string, unknown> = {}) => ({
  contractVersion: "marketpass-shared-1.0.0",
  scope: { ...SCOPE },
  revisions: { source: "s1", publication: "p1", media: "m1", custodySeq: 0 },
  vehicle: { vin: SCOPE.vin, year: 2027, make: "INFINITI", model: "QX60", trim: "AUTOGRAPH", condition: "new" },
  page: { contractVersion: "marketpass-page-1.0.0", audience: "public", vin: SCOPE.vin, slug: "fixture", header: { dealerName: "Fixture Store" } },
  media: { hero: { family: "signature-v1", mode: "factory", url: "https://media.example.test/t/abc.webp", width: 3200, height: 1800, sha256: "a".repeat(64), label: SHARED_HERO_LABELS.factory } },
  ...over,
});

describe("marketpass-shared-1.0.0 contract", () => {
  it("is the pinned byte-identical copy", () => {
    const sha = createHash("sha256").update(readFileSync("supabase/functions/marketpass-snapshot/contract.ts")).digest("hex");
    expect(sha).toBe(CONTRACT_SHA256);
  });
  it("accepts a complete snapshot for the server scope", () => {
    expect(validateSharedSnapshot(snap(), SCOPE)).toMatchObject({ ok: true });
    expect(validateSharedSnapshot(snap({ media: { hero: null } }), SCOPE)).toMatchObject({ ok: true });
  });
  it("refuses another scope, even with the same VIN", () => {
    for (const k of ["tenantId", "storeId", "instanceId"] as const) {
      const other = { ...SCOPE, [k]: "b0000000-0000-4000-8000-000000000009" };
      expect(validateSharedSnapshot(snap(), other)).toEqual({ ok: false, reason: "scope" });
    }
  });
  it("refuses unknown top-level keys and any private key at any depth", () => {
    expect(validateSharedSnapshot({ ...snap(), extra: 1 }, SCOPE)).toEqual({ ok: false, reason: "shape" });
    const page = { ...snap().page, actionCenter: { actions: [{ key: "contact", lead: { phone: "x" } }] } };
    expect(validateSharedSnapshot(snap({ page }), SCOPE)).toEqual({ ok: false, reason: "private_key" });
    const page2 = { ...snap().page, footer: { roomToken: "x" } };
    expect(validateSharedSnapshot(snap({ page: page2 }), SCOPE)).toEqual({ ok: false, reason: "private_key" });
  });
  it("needs the exact disclosure and a mode the condition allows", () => {
    const hero = snap().media.hero;
    expect(validateSharedSnapshot(snap({ media: { hero: { ...hero, label: "Vehicle illustration" } } }), SCOPE)).toEqual({ ok: false, reason: "hero_disclosure" });
    expect(validateSharedSnapshot(snap({ media: { hero: { ...hero, mode: "representative", label: SHARED_HERO_LABELS.representative } } }), SCOPE))
      .toEqual({ ok: false, reason: "hero_mode" });
    const used = { ...snap().vehicle, condition: "used" };
    expect(validateSharedSnapshot(snap({ vehicle: used }), SCOPE)).toEqual({ ok: false, reason: "hero_mode" });
    expect(validateSharedSnapshot(snap({ vehicle: used, media: { hero: { ...hero, mode: "actual-enhanced", label: SHARED_HERO_LABELS["actual-enhanced"] } } }), SCOPE))
      .toMatchObject({ ok: true });
  });
  it("refuses hero URLs with queries, credentials, traversal or http", () => {
    const hero = snap().media.hero;
    for (const url of ["http://media.example.test/a.webp", "https://media.example.test/a.webp?token=x", "https://u:p@media.example.test/a.webp",
      "https://media.example.test/../a.webp", "https://media.example.test/a.gif"]) {
      expect(validateSharedSnapshot(snap({ media: { hero: { ...hero, url } } }), SCOPE)).toEqual({ ok: false, reason: "hero" });
    }
  });
  it("refuses a page that is not the governed public projection of this VIN", () => {
    expect(validateSharedSnapshot(snap({ page: { ...snap().page, audience: "dealer" } }), SCOPE)).toEqual({ ok: false, reason: "page" });
    expect(validateSharedSnapshot(snap({ page: { ...snap().page, vin: "5N1AL1F83VC332076" } }), SCOPE)).toEqual({ ok: false, reason: "page" });
  });
});

describe("readCurrentMarketPassSnapshot", () => {
  const NOW = Date.parse("2026-12-10T12:00:00Z");
  const row = (over: Record<string, unknown> = {}) => ({ stay_id: "s", instance_id: SCOPE.instanceId, revision: 1, sha: "b".repeat(64),
    body: snap(), expires_at: "2026-12-10T12:05:00Z", ...over });
  const db = (data: unknown, error: unknown = null) => {
    const calls: unknown[] = [];
    return { calls, rpc: (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]); return Promise.resolve({ data, error }); } };
  };
  it("returns the ready snapshot through the one service RPC", async () => {
    const d = db([row()]);
    const r = await readCurrentMarketPassSnapshot(d, SCOPE, NOW);
    expect(r.kind).toBe("ready");
    expect(d.calls).toEqual([["mp_read_current_snapshot", { p_tenant: SCOPE.tenantId, p_store: SCOPE.storeId, p_vin: SCOPE.vin }]]);
  });
  it("tells a failed read from an empty one", async () => {
    expect(await readCurrentMarketPassSnapshot(db(null, { message: "x" }), SCOPE, NOW)).toEqual({ kind: "miss", reason: "read_failed" });
    expect(await readCurrentMarketPassSnapshot(db(null), SCOPE, NOW)).toEqual({ kind: "miss", reason: "read_failed" });
    expect(await readCurrentMarketPassSnapshot(db([]), SCOPE, NOW)).toEqual({ kind: "miss", reason: "not_ready" });
    expect(await readCurrentMarketPassSnapshot({ rpc: () => Promise.reject(new Error("down")) }, SCOPE, NOW)).toEqual({ kind: "miss", reason: "read_failed" });
  });
  it("misses on a changed instance, expiry, two rows or a contract failure", async () => {
    expect(await readCurrentMarketPassSnapshot(db([row({ instance_id: "c0000000-0000-4000-8000-000000000001" })]), SCOPE, NOW)).toEqual({ kind: "miss", reason: "instance_changed" });
    expect(await readCurrentMarketPassSnapshot(db([row({ expires_at: "2026-12-10T11:59:59Z" })]), SCOPE, NOW)).toEqual({ kind: "miss", reason: "expired" });
    expect(await readCurrentMarketPassSnapshot(db([row(), row()]), SCOPE, NOW)).toEqual({ kind: "miss", reason: "ambiguous" });
    expect(await readCurrentMarketPassSnapshot(db([row({ body: { ...snap(), room: {} } })]), SCOPE, NOW)).toEqual({ kind: "miss", reason: "contract_shape" });
  });
});
