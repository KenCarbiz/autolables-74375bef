import { describe, expect, it, vi } from "vitest";
import { authorizeCollectionDispatchV2, readCollectionInvocationV2 } from "./collectionInvocationV2";

const watchlistId = "a0000000-0000-4000-8000-000000000001";
const dispatchId = "b0000000-0000-4000-8000-000000000002";
const scheduled = { op: "scheduled_v2_collection", watchlistId, dispatchId };

describe("V2 scheduled invocation binding", () => {
  it("preserves an authenticated empty manual invocation without accepting scope overrides", () => {
    for (const body of ["", "   ", "null", "{}"]) {
      expect(readCollectionInvocationV2(body, watchlistId)).toEqual({ kind: "manual", watchlistId, dispatchId: null });
    }
    expect(readCollectionInvocationV2(JSON.stringify({ watchlistId }), watchlistId)).toBeNull();
  });
  it("binds a scheduled dispatch to the exact configured pilot", () => {
    expect(readCollectionInvocationV2(JSON.stringify(scheduled), watchlistId)).toEqual({ kind: "scheduled", watchlistId, dispatchId });
    expect(readCollectionInvocationV2(JSON.stringify({ ...scheduled, watchlistId: watchlistId.toUpperCase() }), watchlistId.toUpperCase()))
      .toEqual({ kind: "scheduled", watchlistId, dispatchId });
    expect(readCollectionInvocationV2(JSON.stringify(scheduled), dispatchId)).toBeNull();
  });
  it("rejects caller-supplied contracts, costs, credentials and malformed dispatch identity", () => {
    for (const input of [
      { ...scheduled, contractRef: "unapproved" }, { ...scheduled, inventoryPageMicrousd: 1 },
      { ...scheduled, apiKey: "untrusted" }, { ...scheduled, dispatchId: "invalid" },
      { ...scheduled, op: "collect" }, { ...scheduled, watchlistId: null },
    ]) expect(readCollectionInvocationV2(JSON.stringify(input), watchlistId)).toBeNull();
  });
  it("rejects malformed, oversized and non-object request bodies", () => {
    for (const body of ["{", "[]", "true", '"text"', " ".repeat(4097)]) {
      expect(readCollectionInvocationV2(body, watchlistId)).toBeNull();
    }
    expect(readCollectionInvocationV2("", "not-configured")).toBeNull();
  });
  it("requires the exact stored scheduled dispatch at start and before later pages", async () => {
    const invocation = readCollectionInvocationV2(JSON.stringify(scheduled), watchlistId)!;
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    expect(await authorizeCollectionDispatchV2(invocation, "approved-contract", "begin", rpc)).toBe(true);
    expect(await authorizeCollectionDispatchV2(invocation, "approved-contract", "current", rpc)).toBe(true);
    expect(rpc.mock.calls).toEqual([
      ["autospy_v2_begin_dispatch_candidate", { p_dispatch: dispatchId, p_watchlist: watchlistId, p_contract: "approved-contract" }],
      ["autospy_v2_dispatch_current_candidate", { p_dispatch: dispatchId, p_watchlist: watchlistId, p_contract: "approved-contract" }],
    ]);
  });
  it("fails closed on stopped, replayed, malformed or unavailable scheduled authorization", async () => {
    const invocation = readCollectionInvocationV2(JSON.stringify(scheduled), watchlistId)!;
    for (const result of [{ data: false, error: null }, { data: null, error: null }, { data: "true", error: null }, { data: true, error: "unavailable" }]) {
      expect(await authorizeCollectionDispatchV2(invocation, "approved-contract", "current", async () => result)).toBe(false);
    }
    expect(await authorizeCollectionDispatchV2(invocation, "approved-contract", "begin", async () => { throw Error("unavailable"); })).toBe(false);
  });
  it("leaves existing authenticated manual collection under its own unchanged release and spending gates", async () => {
    const invocation = readCollectionInvocationV2("", watchlistId)!;
    const rpc = vi.fn(async () => ({ data: false, error: null }));
    expect(await authorizeCollectionDispatchV2(invocation, "approved-contract", "begin", rpc)).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
});
