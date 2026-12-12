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
