import { describe, expect, it, vi } from "vitest";
import { createSameOriginAdminTransport, readStudioProjection, TransportRefused } from "./adminTransport";

const ORIGIN = "https://dealer.example.test";
const ID = "50000000-0000-4000-8000-000000000001";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.session.signature";
const json = (body: unknown, h: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "cache-control": "private, no-store", ...h } });

function setup(token: string | null = TOKEN, answer: () => Response = () => json({})) {
  const fetchImpl = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => answer());
  const t = createSameOriginAdminTransport({ origin: ORIGIN, getAccessToken: async () => token, fetchImpl: fetchImpl as unknown as typeof fetch });
  return { t, fetchImpl };
}

describe("same-origin admin transport", () => {
  it("sends only the bearer session to the exact same-origin path", async () => {
    const { t, fetchImpl } = setup();
    await t(`/api/marketpass/admin/artwork-preview/${ID}`, { method: "GET", headers: { Accept: "image/png", "x-role": "owner", "x-tenant-id": ID, authorization: "Bearer forged-token-from-caller" } });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${ORIGIN}/api/marketpass/admin/artwork-preview/${ID}`);
    expect(init).toMatchObject({ mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", method: "GET" });
    const h = new Headers(init.headers);
    expect(h.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(h.get("accept")).toBe("image/png");
    expect(h.get("x-role")).toBeNull();
    expect(h.get("x-tenant-id")).toBeNull();
  });
  it.each([
    "/api/marketpass/admin/artwork-preview/not-a-uuid",
    `/api/marketpass/admin/artwork-preview/${ID}?token=x`,
    `/api/marketpass/admin/other/${ID}`,
    `//evil.example.test/api/marketpass/admin/artwork-preview/${ID}`,
    `https://evil.example.test/api/marketpass/admin/artwork-preview/${ID}`,
    `/api/marketpass/admin/artwork-preview/${ID}/../../x`,
  ])("refuses %s before any network call", async (path) => {
    const { t, fetchImpl } = setup();
    await expect(t(path, { method: "GET" })).rejects.toBeInstanceOf(TransportRefused);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("refuses without a signed-in session", async () => {
    const { t, fetchImpl } = setup(null);
    await expect(t(`/api/marketpass/admin/image-studio/${ID}`, { method: "GET" })).rejects.toThrow("session");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("refuses an already aborted request", async () => {
    const { t, fetchImpl } = setup();
    const c = new AbortController(); c.abort();
    await expect(t(`/api/marketpass/admin/image-studio/${ID}`, { method: "GET", signal: c.signal })).rejects.toThrow("aborted");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("passes the abort signal through to fetch", async () => {
    const { t, fetchImpl } = setup();
    const c = new AbortController();
    await t(`/api/marketpass/admin/image-studio/${ID}`, { method: "GET", signal: c.signal });
    expect((fetchImpl.mock.calls[0][1] as RequestInit).signal).toBe(c.signal);
  });
  it("refuses a redirected or cross-origin answer", async () => {
    const redirected = json({}); Object.defineProperty(redirected, "redirected", { value: true });
    await expect(setup(TOKEN, () => redirected).t(`/api/marketpass/admin/image-studio/${ID}`, { method: "GET" })).rejects.toThrow("redirect");
    const moved = json({}); Object.defineProperty(moved, "url", { value: "https://evil.example.test/x" });
    await expect(setup(TOKEN, () => moved).t(`/api/marketpass/admin/image-studio/${ID}`, { method: "GET" })).rejects.toThrow("redirect");
  });
});

describe("readStudioProjection", () => {
  const read = (r: Response) => readStudioProjection(setup(TOKEN, () => r).t, ID, new AbortController().signal);
  it("returns parsed JSON for a no-store JSON answer", async () => { expect(await read(json({ a: 1 }))).toEqual({ a: 1 }); });
  it("treats the SPA fallback page as not connected", async () => {
    await expect(read(new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }))).rejects.toThrow("unavailable");
  });
  it("treats a cacheable answer as not connected", async () => { await expect(read(json({}, { "cache-control": "max-age=60" }))).rejects.toThrow("unavailable"); });
  it("maps a bodiless 404 to denied", async () => { await expect(read(new Response(null, { status: 404 }))).rejects.toThrow("denied"); });
});
