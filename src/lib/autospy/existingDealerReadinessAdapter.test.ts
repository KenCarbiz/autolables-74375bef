import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  READINESS_COMMIT_KEY, READINESS_ENABLE_KEY, READINESS_MAX_AGE_KEY, READINESS_RPC, parseReadinessRequest,
  readExistingDealerReadiness, type ExistingDealerReadinessDependencies,
} from "./existingDealerReadinessAdapter";
import { NO_CAPABILITIES } from "./contracts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tenant = id(1), store = id(2), user = id(3), member = id(4), group = id(5), generation = id(6);
const sha = "c".repeat(64), digest = "d".repeat(64);
const scope = { tenantId: tenant, rooftopId: store, oem: "INFINITI" };
const packet = () => ({
  schema: "autospy-existing-dealer-readiness-read/1", asOf: "2026-12-13T16:00:00.000000+00:00", scope,
  authority: {
    authenticatedUserId: user,
    member: { id: member, userId: user, tenantId: tenant, role: "general_manager", acceptedAt: "2026-12-01T12:00:00+00:00", generation },
    grant: { tenantId: tenant, storeId: store, userId: user, memberId: member, memberGeneration: generation, action: "read_management",
      enabled: true, grantedAt: "2026-12-10T12:00:00+00:00", expiresAt: "2026-12-20T12:00:00+00:00" },
  },
  feed: {
    store: { tenantId: tenant, storeId: store, groupId: group, active: true, feedEnabled: true, importPaused: false, listingSyncEnabled: true },
    controls: { ingestionPaused: false, emergencyStop: false },
    binding: { id: id(7), tenantId: tenant, path: "/fixture/inventory.csv", status: "approved", approvedAt: "2026-12-02T12:00:00+00:00" },
    mapping: { id: id(8), groupId: group, storeId: store, dealerId: "FIXTURE-1", status: "approved", approvedAt: "2026-12-02T12:00:00+00:00", approvedIdentitySha256: digest },
    snapshot: { id: id(9), storeId: store, groupId: group, bindingId: id(7), mappingId: id(8), path: "/fixture/inventory.csv", dealerId: "FIXTURE-1",
      observedIdentitySha256: digest, status: "applied", clean: true, contentSha256: sha,
      sourceModifiedAt: "2026-12-13T15:00:00+00:00", stagedAt: "2026-12-13T15:05:00+00:00", appliedAt: "2026-12-13T15:06:00+00:00", artifact: null },
  },
  inventory: { complete: true, rows: [{
    inventoryId: id(10), storeId: store, snapshotId: id(9), vin: "5N1ZZZZ00TC910001", condition: "new", make: "INFINITI", presence: "present",
    sourceRowNumber: 2, feedPriceCents: 6100000, feedPriceStatus: "known",
    listing: { id: id(11), tenantId: tenant, storeId: store, inventoryId: id(10), vin: "5N1ZZZZ00TC910001", condition: "new", status: "active", archived: false, priceCents: 6100000 },
  }] },
  factoryCertification: null, license: null, entitlement: { status: "active", cancelAtPeriodEnd: false, paidThrough: "2027-01-01T00:00:00+00:00" }, watchlist: null,
});
const env: Record<string, string> = { [READINESS_ENABLE_KEY]: "true", [READINESS_COMMIT_KEY]: "a".repeat(40), [READINESS_MAX_AGE_KEY]: "28800" };
function deps(data: unknown = packet(), over: Partial<ExistingDealerReadinessDependencies> = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const d: ExistingDealerReadinessDependencies = {
    getEnv: key => env[key],
    authenticate: (_b, s) => Promise.resolve({ userId: user, ...s, caps: { ...NO_CAPABILITIES, available: true, canViewReports: true, oems: ["INFINITI"] } }),
    rpc: (name, args) => { calls.push({ name, args }); return Promise.resolve({ data, error: null }); },
    ...over,
  };
  return { d, calls };
}
const check = (r: Awaited<ReturnType<typeof readExistingDealerReadiness>>, area: string) => {
  if (r.status !== 200) throw new Error(`status ${r.status}`);
  return r.body.readiness.checks.find(c => c.area === area)!;
};

describe("existing dealer readiness adapter", () => {
  it("passes only the authenticated identity and requested scope to the server read", async () => {
    const { d, calls } = deps();
    const r = await readExistingDealerReadiness(d, "bearer", scope);
    expect(r.status).toBe(200);
    expect(calls).toEqual([{ name: READINESS_RPC, args: { p_user: user, p_tenant: tenant, p_store: store, p_oem: "INFINITI" } }]);
    expect(check(r, "authority").status).toBe("verified");
    expect(check(r, "feed").status).toBe("verified");
    expect(check(r, "listing_links").status).toBe("verified");
    expect(check(r, "entitlement").status).toBe("verified");
  });
  it("never reports price, factory, license or hosted acceptance as verified", async () => {
    const r = await readExistingDealerReadiness(deps().d, "bearer", scope);
    expect(check(r, "price_evidence").status).toBe("blocked");
    expect(check(r, "factory_evidence").status).not.toBe("verified");
    expect(check(r, "license").status).toBe("unknown");
    expect(check(r, "hosted_acceptance").status).toBe("unknown");
    if (r.status === 200) {
      expect(r.body.readiness.status).toBe("blocked");
      expect(r.body.readiness.inventory).toMatchObject({ linked: 1, priceEvidence: 0, factoryEvidence: 0 });
      expect(r.body.unsourced).toEqual(expect.arrayContaining(["retained_source_artifact", "price_receipts", "factory_evidence", "license_rate_certification", "hosted_acceptance"]));
    }
  });
  it("rebuilds scope from each record, so another store's listing is a mismatch", async () => {
    const p = packet(); p.inventory.rows[0].listing.storeId = id(99);
    expect(check(await readExistingDealerReadiness(deps(p).d, "bearer", scope), "listing_links").reasons).toContain("inventory_or_evidence_scope_mismatch");
  });
  it("refuses bodies that carry anything beyond the requested scope", () => {
    expect(parseReadinessRequest(scope)).toEqual(scope);
    for (const bad of [null, [], { ...scope, userId: user }, { ...scope, oem: "infiniti" }, { tenantId: tenant, rooftopId: store }, { ...scope, rooftopId: "x" }]) {
      expect(parseReadinessRequest(bad)).toBeNull();
    }
  });
  it("does not authenticate or read while disabled or misconfigured", async () => {
    const patches: Record<string, string>[] = [{ [READINESS_ENABLE_KEY]: "TRUE" }, { [READINESS_COMMIT_KEY]: "abc" }, { [READINESS_MAX_AGE_KEY]: "0" }, { [READINESS_MAX_AGE_KEY]: "86401" }];
    for (const patch of patches) {
      let touched = false;
      const { d, calls } = deps(packet(), { getEnv: key => ({ ...env, ...patch })[key], authenticate: () => { touched = true; return Promise.resolve(null); } });
      expect((await readExistingDealerReadiness(d, "bearer", scope)).status).toBe(404);
      expect(touched).toBe(false); expect(calls).toHaveLength(0);
    }
  });
  it("denies a caller outside the requested store or OEM before reading", async () => {
    for (const identity of [null, { userId: user, tenantId: tenant, rooftopId: id(50), caps: { ...NO_CAPABILITIES, available: true, canViewReports: true, oems: ["INFINITI"] } },
      { userId: user, tenantId: tenant, rooftopId: store, caps: { ...NO_CAPABILITIES, available: true, canViewReports: true, oems: ["CHEVROLET"] } }]) {
      const { d, calls } = deps(packet(), { authenticate: () => Promise.resolve(identity) });
      expect((await readExistingDealerReadiness(d, "bearer", scope)).status).toBe(404);
      expect(calls).toHaveLength(0);
    }
  });
  it("treats a null read as not found and failures or malformed packets as unavailable", async () => {
    expect((await readExistingDealerReadiness(deps(null).d, "bearer", scope)).status).toBe(404);
    expect((await readExistingDealerReadiness(deps(packet(), { rpc: () => Promise.resolve({ data: null, error: {} }) }).d, "bearer", scope)).status).toBe(503);
    expect((await readExistingDealerReadiness(deps(packet(), { rpc: () => Promise.reject(new Error("timeout")) }).d, "bearer", scope)).status).toBe(503);
    const wrongScope = { ...packet(), scope: { ...scope, rooftopId: id(77) } };
    const wrongUser = packet(); wrongUser.authority.authenticatedUserId = id(78);
    const withArtifact = packet(); (withArtifact.feed.snapshot as Record<string, unknown>).artifact = { ref: "x", sha256: sha };
    for (const bad of [{}, [], wrongScope, wrongUser, withArtifact, { ...packet(), inventory: { complete: true, rows: [{}] } }]) {
      expect((await readExistingDealerReadiness(deps(bad).d, "bearer", scope)).status).toBe(503);
    }
  });
  it("reads no Chevrolet certification record and says so", async () => {
    const chevy = { ...scope, oem: "CHEVROLET" };
    const { d } = deps({ ...packet(), scope: chevy }, { authenticate: (_b, s) => Promise.resolve({ userId: user, ...s, caps: { ...NO_CAPABILITIES, available: true, canViewReports: true, oems: ["CHEVROLET"] } }) });
    const r = await readExistingDealerReadiness(d, "bearer", chevy);
    expect(r.status === 200 && r.body.unsourced).toContain("oem_factory_certification");
  });
});

describe("scratch feed stub", () => {
  it("uses only columns the real Files.com schema defines with the same type", () => {
    const real = ["0004_filescom_inventory_connector", "0006_multistore_inventory_network"]
      .map(f => readFileSync(`drizzle/migrations/${f}.sql`, "utf8")).join("\n");
    const stub = readFileSync("supabase/tests/autospy/existing_dealer_feed_stub.sql", "utf8");
    const table = (sql: string, name: string) => {
      const m = new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?public\\.${name} \\(([\\s\\S]*?)\\n\\);`).exec(sql);
      return m ? m[1] : null;
    };
    const columns = (body: string) => new Map(body.split("\n").flatMap(line => line.trim().split(/,\s+(?=[a-z_]+ (?:uuid|text|timestamptz|boolean|jsonb|integer|smallint|numeric))/))
      .map(part => /^([a-z_]+) (uuid|text|timestamptz|boolean|jsonb|integer|smallint|numeric\(12,2\))/.exec(part.trim()))
      .filter((m): m is RegExpExecArray => !!m).map(m => [m[1], m[2]] as const));
    const names = [...stub.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z_]+) \(/g)].map(m => m[1]).filter(n => n !== "dealer_groups");
    expect(names.length).toBe(8);
    for (const name of names) {
      const realBody = table(real, name), stubBody = table(stub, name);
      expect(realBody, name).not.toBeNull();
      const realCols = columns(realBody!), stubCols = columns(stubBody!);
      expect(stubCols.size, name).toBeGreaterThan(1);
      for (const [col, type] of stubCols) expect(realCols.get(col), `${name}.${col}`).toBe(type);
    }
    for (const col of ["group_id uuid", "inventory_feed_enabled boolean", "feed_import_paused boolean", "listing_sync_enabled boolean"]) {
      expect(table(real, "dealer_stores")).toContain(col);
    }
    expect(real).toContain("ADD COLUMN IF NOT EXISTS inventory_record_id uuid");
  });
});
