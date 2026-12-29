import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useScanStore } from "./useScanStore";
import { FIXTURE_STORES, fixtureBackend, type FixtureBackendOptions } from "@/lib/instantSticker/fixtures/backend";
import { storePreference, type StoreList, type StorePort } from "@/lib/instantSticker/store";

const TENANT = "00000000-0000-4000-8000-0000000000f1";
const [A, B, C] = FIXTURE_STORES;

const memory = () => {
  const map = new Map<string, string>();
  return { map, pref: storePreference({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } }) };
};

const mount = (stores: FixtureBackendOptions["stores"], over: { contextStoreId?: string | null; port?: StorePort | null; pref?: ReturnType<typeof memory> } = {}) => {
  const backend = fixtureBackend({ stores });
  const mem = over.pref ?? memory();
  const hook = renderHook(() => useScanStore({
    port: over.port === undefined ? backend.stores : over.port, userId: "u1", tenantId: TENANT, contextStoreId: over.contextStoreId ?? null, preference: mem.pref,
  }));
  return { ...hook, backend, mem };
};

describe("useScanStore", () => {
  it("reads the stores once, then names the only one of a single-store tenant", async () => {
    const t = mount({ list: [A] });
    expect(t.result.current.choice).toEqual({ status: "loading" });
    await waitFor(() => expect(t.result.current.choice).toEqual({ status: "single", store: A }));
    expect(t.backend.calls.stores).toBe(1);
  });

  it("asks a multi-store tenant to choose, keeps the pick for the page and remembers it for next time", async () => {
    const t = mount({ list: FIXTURE_STORES });
    await waitFor(() => expect(t.result.current.choice?.status).toBe("choose"));
    act(() => t.result.current.pick(C.id));
    expect(t.result.current.choice).toMatchObject({ status: "chosen", store: C, from: "picked" });
    expect([...t.mem.map.values()]).toEqual([C.id]);
    // A new page for the same person and tenant starts from that pick.
    const next = mount({ list: FIXTURE_STORES }, { pref: t.mem });
    await waitFor(() => expect(next.result.current.choice).toMatchObject({ status: "chosen", store: C, from: "preference" }));
  });

  it("starts from the app's current store when it is one of the tenant's stores", async () => {
    const t = mount({ list: FIXTURE_STORES }, { contextStoreId: B.id });
    await waitFor(() => expect(t.result.current.choice).toMatchObject({ status: "chosen", store: B, from: "context" }));
  });

  it("names no store for a tenant with none on record", async () => {
    const t = mount({ list: [] });
    await waitFor(() => expect(t.result.current.choice).toEqual({ status: "none" }));
  });

  it("says the stores could not be read, and reads again on retry", async () => {
    let answer: StoreList = { status: "failed" };
    const port: StorePort = { origin: "fixture", list: vi.fn(async () => answer) };
    const t = mount(undefined, { port });
    await waitFor(() => expect(t.result.current.choice).toEqual({ status: "failed", why: "failed" }));
    answer = { status: "ok", stores: [A] };
    act(() => t.result.current.retry());
    await waitFor(() => expect(t.result.current.choice).toEqual({ status: "single", store: A }));
    expect(port.list).toHaveBeenCalledTimes(2);
  });

  it("reads nothing without a port, and has no choice without a tenant", () => {
    const port: StorePort = { origin: "fixture", list: vi.fn() };
    const off = renderHook(() => useScanStore({ port: null, userId: "u1", tenantId: TENANT, contextStoreId: null, preference: null }));
    expect(off.result.current.choice).toBeNull();
    const noTenant = renderHook(() => useScanStore({ port, userId: "u1", tenantId: null, contextStoreId: null, preference: null }));
    expect(noTenant.result.current.choice).toBeNull();
    expect(port.list).not.toHaveBeenCalled();
  });
});
