import { describe, expect, it, vi } from "vitest";
import { adminCommand, adminRead, AdminCommandError, createSameOriginAdminTransport, readStudioProjection, TransportRefused } from "./adminTransport";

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

describe("command-center and studio document routes", () => {
  const answer = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  it("POSTs a JSON string body with content-type only to a write path", async () => {
    const { t, fetchImpl } = setup(TOKEN, answer(200, { ok: true, result: { revision: "5" } }));
    await expect(adminCommand(t, "/api/marketpass/admin/command-center/platform-controls", { expectedRevision: "4" })).resolves.toEqual({ revision: "5" });
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ expectedRevision: "4" }));
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  });
  it("allows composition reads and existing commands while leaving binding gated", async () => {
    const { t, fetchImpl } = setup(TOKEN, answer(200, { ok: true, result: {} }));
    await adminRead(t, "/api/marketpass/admin/command-center/compositions");
    await adminCommand(t, "/api/marketpass/admin/command-center/composition-enabled", { code: "MP-01" });
    await adminCommand(t, "/api/marketpass/admin/command-center/camera-geometry", { profile: "mp-locked-straight" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    vi.stubEnv("VITE_MARKETPASS_IMAGE_STUDIO_ROUTE", "on");
    vi.stubEnv("VITE_MARKETPASS_COMPOSITION_BINDING_WRITE", "off");
    try {
      await expect(t("/api/marketpass/admin/command-center/composition-binding", { method: "POST", body: "{}" })).rejects.toThrow("path");
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally { vi.unstubAllEnvs(); }
  });
  it("allows only the exact same-origin binding POST when both switches are on", async () => {
    vi.stubEnv("VITE_MARKETPASS_IMAGE_STUDIO_ROUTE", "on");
    vi.stubEnv("VITE_MARKETPASS_COMPOSITION_BINDING_WRITE", "on");
    try {
      const { t, fetchImpl } = setup(TOKEN, answer(200, { ok: true, result: { bound: true } }));
      const path = "/api/marketpass/admin/command-center/composition-binding";
      await expect(adminCommand(t, path, { selection: {} })).resolves.toEqual({ bound: true });
      await expect(t(path + "?extra=1", { method: "POST", body: "{}" })).rejects.toThrow("path");
      await expect(t(path, { method: "GET" })).rejects.toThrow("path");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllEnvs(); }
  });
  it("refuses a POST to a read path and a GET-only path list outside the routes", async () => {
    const { t, fetchImpl } = setup();
    await expect(t("/api/marketpass/admin/command-center/state", { method: "POST", body: "{}" })).rejects.toThrow("path");
    await expect(t("/api/marketpass/admin/command-center/platform-controls", { method: "GET" })).rejects.toThrow("path");
    await expect(t(`/api/marketpass/admin/image-studio/${ID}/document`, { method: "POST", body: new Blob(["{}"]) as unknown as string })).rejects.toThrow("body");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([[409, "stale"], [403, "forbidden"], [422, "invalid"], [502, "unavailable"]] as const)("maps %i to %s with the server message", async (status, kind) => {
    const { t } = setup(TOKEN, answer(status, { error: kind, message: "server says no" }));
    const e = await adminCommand(t, `/api/marketpass/admin/image-studio/${ID}/document`, {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AdminCommandError);
    expect((e as AdminCommandError).kind).toBe(kind);
    expect((e as AdminCommandError).message).toBe("server says no");
  });
  it("a bodiless 404 denial is forbidden; a read needs ok:true", async () => {
    const { t } = setup(TOKEN, () => new Response(null, { status: 404 }));
    await expect(adminRead(t, "/api/marketpass/admin/command-center/state")).rejects.toMatchObject({ kind: "forbidden" });
    const bad = setup(TOKEN, answer(200, { result: {} }));
    await expect(adminRead(bad.t, "/api/marketpass/admin/command-center/state")).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("administration system routes (ADMIN-SYSTEM-CONTRACT.md)", () => {
  const reads = ["command-center/artwork-controls", "command-center/delivery-candidates", "command-center/photographs", "command-center/calibration", "command-center/approval-history",
    "command-center/generation-history", "command-center/scope-assignments", "review/queue", "settings/scope", `settings/stores/${ID}`, `settings/groups/${ID}`];
  const writes = ["command-center/layouts", "command-center/delivery-approve", "command-center/delivery-revoke", "command-center/calibration-flag", "command-center/camera-evidence",
    "command-center/camera-evidence-review", "command-center/photograph-intake", "command-center/photograph-revoke", "command-center/scope-assign", "command-center/scope-revoke",
    "review/digest-verification", "review/photograph-decision", `settings/stores/${ID}`, `settings/groups/${ID}`];
  const P = "/api/marketpass/admin/";
  const answer = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

  it("allows exactly those reads and writes", async () => {
    const { t, fetchImpl } = setup();
    for (const r of reads) await t(P + r, { method: "GET" });
    for (const w of writes) await t(P + w, { method: "POST", body: "{}" });
    expect(fetchImpl).toHaveBeenCalledTimes(reads.length + writes.length);
  });
  it.each([
    ["GET", "command-center/layouts"], ["GET", "command-center/scope-assign"], ["POST", "command-center/calibration"], ["POST", "review/queue"], ["POST", "settings/scope"],
    ["GET", "review/photograph-decision"], ["POST", "command-center/vehicle-decode"], ["POST", "command-center/configuration-document"], ["GET", "settings/stores/not-a-uuid"], ["POST", `settings/stores/${ID}/x`], ["GET", "settings/scope/extra"],
  ])("refuses %s %s before any network call", async (method, path) => {
    const { t, fetchImpl } = setup();
    await expect(t(P + path, { method, body: method === "POST" ? "{}" : undefined })).rejects.toThrow("path");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([["stale", "stale"], ["not-ready", "not-ready"], ["duplicate", "duplicate"], ["something-else", "stale"]] as const)("tells a 409 %s apart", async (error, kind) => {
    const { t } = setup(TOKEN, answer(409, { error, message: "m" }));
    await expect(adminCommand(t, P + "command-center/delivery-approve", {})).rejects.toMatchObject({ kind, message: "m" });
  });
  it("a refused read carries the server's refusal, not 'unavailable'", async () => {
    const { t } = setup(TOKEN, answer(403, { error: "forbidden", message: "not authorized" }));
    await expect(adminRead(t, P + `settings/stores/${ID}`)).rejects.toMatchObject({ kind: "forbidden", message: "not authorized" });
    const down = setup(TOKEN, answer(502, { error: "unavailable", message: "The server could not complete the request." }));
    await expect(adminRead(down.t, P + "settings/scope")).rejects.toMatchObject({ kind: "unavailable" });
  });
  it("a fetch that never answers is a network failure on reads and writes", async () => {
    const t = createSameOriginAdminTransport({ origin: ORIGIN, getAccessToken: async () => TOKEN, fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch });
    await expect(adminRead(t, P + "settings/scope")).rejects.toMatchObject({ kind: "network" });
    await expect(adminCommand(t, P + "command-center/scope-revoke", {})).rejects.toMatchObject({ kind: "network" });
  });
});
