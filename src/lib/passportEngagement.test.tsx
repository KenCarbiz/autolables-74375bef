import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
const bearer = vi.fn(async () => null as string | null);
vi.mock("@/lib/engagement/staffView", () => ({ staffBearer: () => bearer() }));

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
    bearer.mockResolvedValue(null);
    sessionStorage.clear();
    document.body.innerHTML = '<div data-module="price"></div>';
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });
  afterEach(() => { vi.useRealTimers(); });

  it("resends a refused batch with the same request key and unchanged seconds", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "500" } }).mockResolvedValue({ data: { ok: true } });
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    await vi.advanceTimersByTimeAsync(15_000);
    unmount();
    expect(rpc.mock.calls.length).toBeGreaterThanOrEqual(2);
    const [, a] = rpc.mock.calls[0];
    const [, b] = rpc.mock.calls[1];
    expect(b._request_key).toBe(a._request_key);
    expect(b._modules).toEqual(a._modules);
  });

  it("sends nothing from a signed-in staff browser", async () => {
    bearer.mockResolvedValue("jwt");
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    unmount();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("drops a batch the server says can never succeed", async () => {
    rpc.mockResolvedValue({ data: { ok: false, reason: "ambiguous" } });
    const { unmount } = renderHook(() => usePassportEngagement("slug-1", "price"));
    await tickAndHide();
    await vi.advanceTimersByTimeAsync(45_000);
    unmount();
    const keys = rpc.mock.calls.map((c) => (c[1] as { _request_key: string })._request_key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
