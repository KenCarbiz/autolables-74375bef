import { describe, expect, it } from "vitest";
import { collectAutospyLocal, readAutospyLocal } from "../../../scripts/sync-edge-sticker-lib.mjs";

describe("autospy function-local engine copy", () => {
  it("matches src/lib/autospy exactly (run `bun run sync:edge-sticker`)", () => {
    const want = collectAutospyLocal();
    const have = readAutospyLocal();
    expect(want.size).toBeGreaterThan(10);
    expect([...have.keys()].sort()).toEqual([...want.keys()].sort());
    for (const [dest, body] of want) expect(have.get(dest), dest).toBe(body);
  });
});

describe("V2 selective collection package", () => {
  it("ships only the collection dependency closure in jobs and resolves its imports", () => {
    const have = readAutospyLocal();
    const paths = [...have.keys()].filter(k => k.startsWith("autospy-jobs/") && /V2\.ts$/.test(k)).sort();
    expect(paths).toEqual(["autospy-jobs/lib/batchInventoryV2.ts","autospy-jobs/lib/collectV2.ts","autospy-jobs/lib/collectionInvocationV2.ts","autospy-jobs/lib/collectionPersistenceV2.ts","autospy-jobs/lib/intelligenceV2.ts","autospy-jobs/lib/morningReportPublicationV2.ts","autospy-jobs/lib/persistenceV2.ts","autospy-jobs/lib/runtimeCollectionV2.ts","autospy-jobs/lib/scopedCollectionV2.ts","autospy-jobs/lib/sponsorScopeV2.ts"]);
    for (const path of paths) {
      for (const m of have.get(path)!.matchAll(/from\s+["']\.\/([^"']+\.ts)["']/g)) {
        expect(have.has("autospy-jobs/lib/" + m[1]), path + " -> " + m[1]).toBe(true);
      }
    }
  });
  it("isolates the live Chevrolet read closure without collector or optimizer code", () => {
    const have = readAutospyLocal();
    const prefix = "autospy-live-chevrolet/lib/";
    const live = [...have.keys()].filter(k => k.startsWith(prefix));
    expect(live.filter(k => /V2\.ts$/.test(k)).sort()).toEqual([
      prefix + "factoryPositionV2.ts", prefix + "intelligenceV2.ts", prefix + "inventoryPositionReportV2.ts",
    ]);
    expect(live).toContain(prefix + "liveChevroletDashboardRequest.ts");
    expect(have.has("autospy-live-chevrolet/context.ts")).toBe(true);
    for (const path of live) {
      expect(path).not.toMatch(/collect|Persistence|Optimizer|Strategy/);
      for (const m of have.get(path)!.matchAll(/from\s+["']\.\/([^"']+\.ts)["']/g)) {
        expect(have.has(prefix + m[1]), path + " -> " + m[1]).toBe(true);
      }
    }
    expect(have.has("autospy/lib/inventoryPositionReportV2.ts")).toBe(false);
  });
  it("isolates morning report reads from publication, legacy reports and provider work", () => {
    const have = readAutospyLocal();
    const prefix = "autospy-morning-reports/lib/";
    const paths = [...have.keys()].filter(path => path.startsWith(prefix));
    expect(paths).toContain(prefix + "morningReportsV2.ts");
    expect(have.has("autospy-morning-reports/context.ts")).toBe(true);
    for (const path of paths) {
      expect(path).not.toMatch(/collect|Publication|Persistence|Optimizer|Strategy|\/report\.ts|\/delivery\.ts/);
      for (const match of have.get(path)!.matchAll(/from\s+["']\.\/([^"']+\.ts)["']/g)) {
        expect(have.has(prefix + match[1]), path + " -> " + match[1]).toBe(true);
      }
    }
    expect(have.has("autospy/lib/morningReportsV2.ts")).toBe(false);
    expect(have.has("autospy-jobs/lib/morningReportsV2.ts")).toBe(false);
  });
  it("isolates the in-app inbox and acknowledgement closure from publication and external delivery", () => {
    const have = readAutospyLocal();
    const prefix = "autospy-morning-notifications/lib/";
    const paths = [...have.keys()].filter(path => path.startsWith(prefix));
    expect(paths).toContain(prefix + "morningNotificationsV2.ts");
    expect(have.has("autospy-morning-notifications/context.ts")).toBe(true);
    for (const path of paths) {
      expect(path).not.toMatch(/collect|Publication|Persistence|Optimizer|Strategy|morningReportsV2\.ts|\/report\.ts|\/delivery\.ts/);
      for (const match of have.get(path)!.matchAll(/from\s+["']\.\/([^"']+\.ts)["']/g)) {
        expect(have.has(prefix + match[1]), path + " -> " + match[1]).toBe(true);
      }
    }
    expect(have.has("autospy/lib/morningNotificationsV2.ts")).toBe(false);
    expect(have.has("autospy-jobs/lib/morningNotificationsV2.ts")).toBe(false);
    expect(have.has("autospy-morning-reports/lib/morningNotificationsV2.ts")).toBe(false);
  });
});
