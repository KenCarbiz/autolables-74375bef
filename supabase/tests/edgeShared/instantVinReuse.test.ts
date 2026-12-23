// @vitest-environment node
// Session reuse: a ready lookup's signed token redraws the sticker without a
// second decode, and render mode refuses anything it did not sign, anything
// expired and any other tenant. Real compose and real renderer; fakes only for
// the database and the network.
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { runInstantVin, type InstantVinCore, type InstantVinDeps } from "../../functions/instant-vin/service.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { stageFactorySticker } from "../../functions/instant-vin/preview.ts";
import {
  issueReuseToken, reuseTtlSeconds, usableReuseSecret, verifyReuseToken, REUSE_TTL_DEFAULT_S, type ReusePayload,
} from "../../functions/instant-vin/reuse.ts";
import type { PdfLibModule } from "../../functions/_shared/factorySticker/lib/render/toPdf.ts";

const QX60 = "5N1DL1FS7TC000017";
const T1 = "11111111-1111-1111-1111-111111111111";
const T2 = "22222222-2222-2222-2222-222222222222";
const NOW = "2026-12-22T00:00:00.000Z";
const NOW_S = Date.parse(NOW) / 1000;
const SECRET = "reuse-test-secret-0123456789abcdef0123";

interface Calls { authorize: number; switches: number; inventory: number; decode: number; epa: number; nhtsa: number; stage: number; pdf: number }
const fresh = (): Calls => ({ authorize: 0, switches: 0, inventory: 0, decode: 0, epa: 0, nhtsa: 0, stage: 0, pdf: 0 });
const deps = (over: Partial<InstantVinDeps> = {}, calls: Calls = fresh()): InstantVinDeps => ({
  now: () => NOW,
  authorize: async () => { calls.authorize++; return { tenantId: T1, via: "member" }; },
  switches: async () => { calls.switches++; return { master: true, rooftop: true, automaticMiss: true }; },
  inventory: async () => { calls.inventory++; return "confirmed_miss"; },
  decode: async (_t, vin) => { calls.decode++; return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true }; },
  epa: async () => { calls.epa++; return { error: "no_option_match" }; },
  nhtsa: async () => { calls.nhtsa++; return null; },
  renderStaged: async (data, theme) => {
    calls.stage++;
    const s = stageFactorySticker(data, theme, pdfLib as unknown as PdfLibModule);
    return { layout: s.layout, svg: () => s.svg(), pdf: () => { calls.pdf++; return s.pdf(); } };
  },
  reuse: { secret: SECRET, ttlSeconds: 1800 },
  inflight: new Map<string, Promise<InstantVinCore>>(),
  log: () => {},
  ...over,
});
const lookup = async (over: Partial<InstantVinDeps> = {}) => runInstantVin({ vin: QX60 }, deps(over));
const render = (token: unknown, over: Partial<InstantVinDeps> = {}, want: "svg" | "pdf" = "svg", calls: Calls = fresh()) =>
  runInstantVin({ vin: undefined, mode: "render", reuseToken: token, want }, deps(over, calls));

const part = (token: string) => token.split(".")[0];
const decodePayload = (token: string): ReusePayload => JSON.parse(Buffer.from(part(token), "base64url").toString("utf8"));
const forge = (payload: unknown, secret = SECRET) => {
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${p}.${createHmac("sha256", secret).update(p).digest("base64url")}`;
};

describe("issuing the token", () => {
  it("is issued on a ready lookup only when the secret is set", async () => {
    const off = await lookup({ reuse: null });
    expect(off.body.reuse_token).toBeUndefined();
    expect(off.body.reuse_expires_at).toBeUndefined();
    const on = await lookup();
    expect(on.body.reuse_token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(on.body.reuse_expires_at).toBe("2026-12-22T00:30:00.000Z");
  });

  it("is base64url(payload) and an HMAC-SHA256 of that part, as D2 defines it", async () => {
    const token = (await lookup()).body.reuse_token!;
    const [p, sig] = token.split(".");
    expect(sig).toBe(createHmac("sha256", SECRET).update(p).digest("base64url"));
    const payload = decodePayload(token);
    expect(Object.keys(payload)).toEqual(["v", "tid", "vin", "via", "iat", "exp", "rev", "result", "render"]);
    expect(payload).toMatchObject({ v: 1, tid: T1, vin: QX60, via: "member", iat: NOW_S, exp: NOW_S + 1800 });
    expect(payload.rev).toMatchObject({ decode: expect.stringMatching(/^neovin:[0-9a-f]{12}$/), templates: "1.0.0" });
    expect(payload.render.data.vin).toBe(QX60);
  });

  it("is not issued when nothing can be drawn", async () => {
    const out = await runInstantVin({ vin: "JN1BJ1CW0LW000029" }, deps());
    expect(out.body.sticker ?? null).toBeNull();
    expect(out.body.reuse_token).toBeUndefined();
  });

  it("clamps the TTL to 60..3600 seconds and defaults to 1800", () => {
    expect(reuseTtlSeconds(undefined)).toBe(REUSE_TTL_DEFAULT_S);
    expect(reuseTtlSeconds("")).toBe(1800);
    expect(reuseTtlSeconds("abc")).toBe(1800);
    expect(reuseTtlSeconds("600")).toBe(600);
    expect(reuseTtlSeconds("30")).toBe(60);
    expect(reuseTtlSeconds("99999")).toBe(3600);
    expect(reuseTtlSeconds("-5")).toBe(60);
  });

  it("ignores a secret too short to be an HMAC key", () => {
    expect(usableReuseSecret("short")).toBeNull();
    expect(usableReuseSecret(undefined)).toBeNull();
    expect(usableReuseSecret(SECRET)).toBe(SECRET);
  });
});

describe("render mode", () => {
  it("redraws the lookup's own sticker with no inventory, pull, decode, EPA or NHTSA", async () => {
    const first = await lookup();
    const calls = fresh();
    const out = await render(first.body.reuse_token, {}, "svg", calls);
    expect(out.status).toBe(200);
    expect(out.body.state).toBe("ready");
    expect(out.body.sticker?.preview_svg).toBe(first.body.sticker?.preview_svg);
    expect(out.body.sticker?.pdf_base64).toBeUndefined();
    expect(out.body.result).toEqual(first.body.result);
    expect(out.body.data_revision).toEqual(first.body.data_revision);
    expect(calls).toMatchObject({ authorize: 1, switches: 1, inventory: 0, decode: 0, epa: 0, nhtsa: 0, stage: 1, pdf: 0 });
  });

  it("draws the PDF from the token, byte for byte what the lookup would have returned", async () => {
    const withPdf = await runInstantVin({ vin: QX60, want: "pdf" }, deps());
    const calls = fresh();
    const out = await render(withPdf.body.reuse_token, {}, "pdf", calls);
    expect(out.body.sticker?.pdf_base64).toBe(withPdf.body.sticker?.pdf_base64);
    expect(Buffer.from(out.body.sticker!.pdf_base64!, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    expect(out.body.sticker?.preview_svg).toBeUndefined();
    expect(calls).toMatchObject({ decode: 0, inventory: 0, pdf: 1 });
  });

  it("answers reuse_unavailable when no secret is configured", async () => {
    const token = (await lookup()).body.reuse_token;
    expect((await render(token, { reuse: null })).body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "reuse_unavailable" });
  });

  it("refuses a token it did not sign", async () => {
    const token = (await lookup()).body.reuse_token!;
    const payload = decodePayload(token);
    const tampered = forge({ ...payload, tid: T1, result: { ...payload.result, pricing: { ...payload.result.pricing, stated_total_cents: 1 } } }, "another-secret-0123456789abcdef0123");
    const flipped = `${part(token)}.${token.split(".")[1].replace(/^./, (c) => (c === "A" ? "B" : "A"))}`;
    const swapped = `${Buffer.from(JSON.stringify({ ...payload, exp: payload.exp + 100 })).toString("base64url")}.${token.split(".")[1]}`;
    for (const bad of [tampered, flipped, swapped, "", "abc", "a.b.c", `${part(token)}.`, `.${token.split(".")[1]}`, "e30.e30", 12, null, undefined, { token }]) {
      const out = await render(bad);
      expect(out.body, String(bad).slice(0, 20)).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "reuse_invalid" });
    }
  });

  it("refuses a well-signed token whose payload is not one it issues", async () => {
    const payload = decodePayload((await lookup()).body.reuse_token!);
    const cases: unknown[] = [
      { ...payload, v: 2 }, { ...payload, vin: "5N1DL1FS5TC000017" }, { ...payload, via: "browser" },
      { ...payload, exp: payload.iat + 7200 }, { ...payload, iat: NOW_S + 3600, exp: NOW_S + 3700 },
      { ...payload, render: null }, { ...payload, result: { ...payload.result, contract: "instant-vin/2" } }, "not an object",
    ];
    for (const c of cases) expect((await render(forge(c))).body.reason).toBe("reuse_invalid");
  });

  it("refuses an expired token", async () => {
    const token = (await lookup()).body.reuse_token!;
    expect((await render(token, { now: () => "2026-12-22T00:29:59.000Z" })).body.state).toBe("ready");
    expect((await render(token, { now: () => "2026-12-22T00:30:00.000Z" })).body).toMatchObject({ state: "unavailable", reason: "reuse_expired" });
  });

  it("is bound to the tenant the caller is authorized for", async () => {
    const token = (await lookup()).body.reuse_token!;
    const other = await render(token, { authorize: async () => ({ tenantId: T2, via: "member" }) });
    expect(other.body).toMatchObject({ state: "unavailable", reason: "reuse_tenant_mismatch" });
    expect(other.body.result).toBeUndefined();
    const sameUpper = await render(token, { authorize: async () => ({ tenantId: T1.toUpperCase(), via: "member" }) });
    expect(sameUpper.body.state).toBe("ready");
  });

  it("asks for the same caller authorization as a lookup", async () => {
    const token = (await lookup()).body.reuse_token!;
    const calls = fresh();
    const denied = await render(token, { authorize: async () => null }, "svg", calls);
    expect(denied).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "unauthorized", reason: "unauthorized" } });
    expect(calls.stage).toBe(0);
    const unbound = await render(token, {
      authorize: async () => ({ tenantId: T1, via: "sister_app" }),
      switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
    });
    expect(unbound.body).toMatchObject({ state: "unauthorized", reason: "sister_app_not_enabled" });
    const bound = await render(token, {
      authorize: async () => ({ tenantId: T1, via: "sister_app" }),
      switches: async () => ({ master: true, rooftop: true, automaticMiss: false, autofilm: true }),
    });
    expect(bound.body.state).toBe("ready");
    for (const sw of [{ master: false, rooftop: true }, { master: true, rooftop: false }]) {
      const off = await render(token, { switches: async () => ({ ...sw, automaticMiss: true }) });
      expect(off).toMatchObject({ status: 403, body: { state: "disabled" } });
    }
  });

  it("refuses a token for another VIN than the one named", async () => {
    const token = (await lookup()).body.reuse_token!;
    const out = await runInstantVin({ vin: "1HGCM82633A004352", mode: "render", reuseToken: token }, deps());
    expect(out.body.reason).toBe("reuse_invalid");
    expect((await runInstantVin({ vin: QX60.toLowerCase(), mode: "render", reuseToken: token }, deps())).body.state).toBe("ready");
  });

  it("refuses an unknown mode before anything is asked", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60, mode: "decode" }, deps({}, calls));
    expect(out).toEqual({ status: 400, body: { contract: "instant-vin/1", state: "unavailable", reason: "invalid_mode" } });
    expect(calls.authorize).toBe(0);
  });

  it("checks the signature in constant time and never with string equality", () => {
    const src = readFileSync(resolve("supabase/functions/instant-vin/reuse.ts"), "utf8");
    expect(src).toMatch(/await constantTimeEquals\(sig, await sign\(secret, part\)\)/);
    expect(src).not.toMatch(/sig\s*[!=]==/);
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/await constantTimeEquals\(presented, LOOKUP_SECRET\)/);
  });

  it("verifyReuseToken accepts its own token and nothing else", async () => {
    const payload = decodePayload((await lookup()).body.reuse_token!);
    const token = await issueReuseToken(SECRET, payload);
    expect((await verifyReuseToken(SECRET, token, { tenantId: T1, nowS: NOW_S })).ok).toBe(true);
    expect(await verifyReuseToken(`${SECRET}x`, token, { tenantId: T1, nowS: NOW_S })).toEqual({ ok: false, reason: "reuse_invalid" });
  });
});
