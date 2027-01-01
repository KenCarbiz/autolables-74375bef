import { describe, expect, it } from "vitest";
import { collectWatchlist } from "./collect";
import { fetchDealerNewInventory, refusalReason } from "./provider";

const dealer = { rooftopId: "r1", providerDealerId: "138819" };
const now = new Date("2026-12-17T06:05:00Z");

describe("gate refusals are not provider failures", () => {
  it("classifies a status-0 refusal by its reason", async () => {
    const transport = { get: async () => ({ status: 0, body: { refused: "syndication_paused" } }) };
    expect(await fetchDealerNewInventory(transport, dealer, now)).toEqual({ kind: "refused", reason: "syndication_paused" });
  });

  it("keeps real provider errors as provider_status", async () => {
    const transport = { get: async () => ({ status: 500, body: null }) };
    expect(await fetchDealerNewInventory(transport, dealer, now)).toEqual({ kind: "failed", status: 500 });
  });

  it("never echoes an unsafe reason", () => {
    expect(refusalReason({ refused: "x'; drop" })).toBe("unspecified");
    expect(refusalReason(null)).toBe("unspecified");
    expect(refusalReason({ refused: "SPEND_LEDGER" })).toBe("spend_ledger");
  });

  it("reports refused_<reason> on the dealer run", async () => {
    const transport = { get: async () => ({ status: 0, body: { refused: "syndication_paused" } }) };
    const out = await collectWatchlist(
      [{ rooftopId: "r1", providerDealerId: "138819", state: "active" }] as never,
      { transport, now, provider: "marketcheck", admit: async () => true, previous: async () => [] } as never,
    );
    expect(out.r1.status).toBe("failed");
    expect(out.r1.reason).toBe("refused_syndication_paused");
  });
});
