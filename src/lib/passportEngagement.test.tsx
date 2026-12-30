import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
const bearer = vi.fn(async () => null as string | null);
vi.mock("@/lib/engagement/staffView", () => ({ staffBearer: () => bearer() }));

// A leaving page sends through fetch (keepalive), never through the client library. The stand-in here
// also keeps a test from reaching a real server.
const leaveFetch = vi.fn();
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

import { usePassportEngagement } from "./passportEngagement";

const tickAndHide = async (ms = 3000) => {
  await vi.advanceTimersByTimeAsync(ms);
  window.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(0);
};

describe("usePassportEngagement delivery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rpc.mockReset();
    leaveFetch.mockReset();
    leaveFetch.mockResolvedValue(reply(200, { ok: true }));
    vi.stubGlobal("fetch", leaveFetch);
    bearer.mockResolvedValue(null);
    sessionStorage.clear();
    document.body.innerHTML = '<div data-module="price"></div>';
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("a leaving page sends with keepalive, and a batch not confirmed is resent with the same key and seconds", async () => {
    leaveFetch.mockResolvedValueOnce(reply(500, { code: "500" }));
    rpc.mockResolvedValue({ data: { ok: true } });
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    expect(leaveFetch).toHaveBeenCalledTimes(1);
    const [url, init] = leaveFetch.mock.calls[0];
    expect(String(url)).toMatch(/\/rest\/v1\/rpc\/record_passport_engagement$/);
    expect(init.keepalive).toBe(true);
    const a = JSON.parse(init.body);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(rpc).toHaveBeenCalledTimes(1);
    const [, b] = rpc.mock.calls[0];
    expect(b._request_key).toBe(a._request_key);
    expect(b._modules).toEqual(a._modules);
    unmount();
  });

  it("a reply the page cannot read is not a confirmation: the same batch goes again", async () => {
    leaveFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => { throw new Error("no body"); } });
    rpc.mockResolvedValue({ data: { ok: true, duplicate: true } });
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    await vi.advanceTimersByTimeAsync(15_000);
    const a = JSON.parse(leaveFetch.mock.calls[0][1].body);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1]._request_key).toBe(a._request_key);
    unmount();
  });

  it("sends nothing from a signed-in staff browser", async () => {
    bearer.mockResolvedValue("jwt");
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    unmount();
    expect(rpc).not.toHaveBeenCalled();
    expect(leaveFetch).not.toHaveBeenCalled();
  });

  it("drops a batch the server says can never succeed", async () => {
    rpc.mockResolvedValue({ data: { ok: false, reason: "ambiguous" } });
    leaveFetch.mockResolvedValue(reply(200, { ok: false, reason: "ambiguous" }));
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    await vi.advanceTimersByTimeAsync(45_000);
    unmount();
    await vi.advanceTimersByTimeAsync(0);
    const keys = [
      ...rpc.mock.calls.map((c) => (c[1] as { _request_key: string })._request_key),
      ...leaveFetch.mock.calls.map((c) => JSON.parse(c[1].body)._request_key as string),
    ];
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
