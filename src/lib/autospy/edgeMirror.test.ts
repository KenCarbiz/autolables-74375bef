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
    const paths = [...have.keys()].filter(k => /V2\.ts$/.test(k)).sort();
    expect(paths).toEqual(["autospy-jobs/lib/batchInventoryV2.ts","autospy-jobs/lib/collectV2.ts","autospy-jobs/lib/collectionPersistenceV2.ts","autospy-jobs/lib/intelligenceV2.ts","autospy-jobs/lib/persistenceV2.ts","autospy-jobs/lib/runtimeCollectionV2.ts","autospy-jobs/lib/scopedCollectionV2.ts","autospy-jobs/lib/sponsorScopeV2.ts"]);
    for (const path of paths) {
      for (const m of have.get(path)!.matchAll(/from\s+["']\.\/([^"']+\.ts)["']/g)) {
        expect(have.has("autospy-jobs/lib/" + m[1]), path + " -> " + m[1]).toBe(true);
      }
    }
  });
});
