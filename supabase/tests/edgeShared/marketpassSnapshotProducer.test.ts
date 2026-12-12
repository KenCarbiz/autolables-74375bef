import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateSharedSnapshot } from "../../functions/marketpass-snapshot/contract";
import { produceSnapshot, runSnapshotTick, stableJson, type GovernedPage, type ProducerDeps, type SnapshotWork } from "../../functions/marketpass-snapshot/produce";
import {
  parseSnapshotRequest, signSnapshotRequest, verifySnapshotRequest, SNAPSHOT_SIGNATURE_WINDOW_MS,
} from "../../functions/marketpass-snapshot/signing";

// AutoFilm's supabase/functions/marketpass-link/snapshot_signing.ts pins the same digest.
const SIGNING_SHA256 = "83609a88a21c4543139f2a17ad90988ad89dba4f8d25de6eb5fd78ae64536395";
const VIN = "JN8AZ3CC0T9622822";
const T = "a0000000-0000-4000-8000-000000000001", S = "a2000000-0000-4000-8000-000000000001", I = "a4000000-0000-4000-8000-000000000001";
const sha = (t: string) => Promise.resolve(createHash("sha256").update(t).digest("hex"));
const page = (over: Record<string, unknown> = {}) => ({ contractVersion: "marketpass-page-1.0.0", audience: "public", vin: VIN, slug: "x",
  generatedAt: "2026-12-10T12:00:00Z", hero: { identity: { conditionLabel: "New" } }, ...over });
const work = (over: Partial<SnapshotWork> = {}): SnapshotWork => ({ stay_id: "st", tenant_id: T, store_id: S, vin: VIN, instance_id: I, seq: 1,
  claim_token: "tok", reason: "inventory", revision: 3, source_revision: null, publication_revision: null, media_revision: null,
  snapshot_custody_seq: null, ready: false, custody_seq: 7, inv_condition: "new", inv_year: 2027, inv_make: "INFINITI", inv_model: "QX60", inv_trim: null, ...over });
function deps(fetched: GovernedPage, answers: Record<string, unknown> = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const d: ProducerDeps = {
    now: () => Date.parse("2026-12-10T12:00:00Z"), sha256Hex: sha, fetchPage: () => Promise.resolve(fetched),
    rpc: (fn, args) => { calls.push([fn, args]); const a = answers[fn];
      return Promise.resolve(typeof a === "function" ? a(args) : { data: a === undefined ? null : a, error: null }); },
  };
  return { d, calls };
}
const PAGE: GovernedPage = { kind: "page", page: page(), assessment: { status: "assessed", vehicle: { vin: VIN } }, revision: "rev-1" };

describe("snapshot producer", () => {
  it("advances to the next revision and publishes a body the contract accepts, with no hero", async () => {
    const { d, calls } = deps(PAGE, { mp_advance_snapshot: true, mp_publish_snapshot: "f".repeat(64) });
    expect(await produceSnapshot(d, work())).toEqual({ done: true, result: "published" });
    expect(calls.map((c) => c[0])).toEqual(["mp_advance_snapshot", "mp_publish_snapshot"]);
    const pub = calls[1][1];
    expect(pub.p_revision).toBe(4);
    expect(pub.p_media).toBe("none");
    expect(Date.parse(pub.p_expires as string) - Date.parse("2026-12-10T12:00:00Z")).toBeLessThanOrEqual(15 * 60_000);
    const body = pub.p_body as { media: { hero: unknown }; revisions: { custodySeq: number } };
    expect(body.media.hero).toBeNull();
    expect(body.revisions.custodySeq).toBe(7);
    expect(validateSharedSnapshot(body, { tenantId: T, storeId: S, instanceId: I, vin: VIN })).toMatchObject({ ok: true });
  });
  it("never calls anything but the snapshot RPCs: no generation, no provider", async () => {
    const { d, calls } = deps(PAGE, { mp_advance_snapshot: true, mp_publish_snapshot: "f".repeat(64) });
    await runSnapshotTick({ ...d, rpc: (fn, a) => fn === "mp_claim_snapshot_work" ? Promise.resolve({ data: [work()], error: null }) : d.rpc(fn, a) }, { limit: 5, budgetMs: 1000 });
    for (const [fn] of calls) expect(fn).toMatch(/^mp_(sync_open_stays|enqueue_expiring|advance_snapshot|publish_snapshot|read_current_snapshot|complete_snapshot_work)$/);
    const src = readFileSync("supabase/functions/marketpass-snapshot/produce.ts", "utf8") + readFileSync("supabase/functions/marketpass-snapshot/index.ts", "utf8");
    expect(src).not.toMatch(/generat(e|ion)[A-Za-z]*\(|openai|higgsfield|images\/generations|mp_media_|storage\.from/i);
  });
  it("does not publish when the page and inventory disagree about condition", async () => {
    const { d, calls } = deps({ ...PAGE, page: page({ hero: { identity: { conditionLabel: "Used" } } }) } as GovernedPage);
    expect(await produceSnapshot(d, work())).toEqual({ done: false, result: "contract_page_condition" });
    expect(calls).toEqual([]);
  });
  it("does not publish a page that carries a private key or another VIN", async () => {
    const leak = deps({ ...PAGE, page: page({ footer: { roomToken: "x" } }) } as GovernedPage);
    expect((await produceSnapshot(leak.d, work())).result).toBe("contract_private_key");
    const other = deps({ ...PAGE, page: page({ vin: "5N1AL1F83VC332076" }) } as GovernedPage);
    expect((await produceSnapshot(other.d, work())).result).toBe("contract_page");
    expect(leak.calls.length + other.calls.length).toBe(0);
  });
  it("clears the request when there is no published listing, and backs off when the page fetch fails", async () => {
    expect(await produceSnapshot(deps({ kind: "none" }).d, work())).toEqual({ done: true, result: "no_page" });
    expect(await produceSnapshot(deps({ kind: "failed", detail: "http_500" }).d, work())).toEqual({ done: false, result: "page_http_500" });
  });
  it("reports a refused advance or publish instead of claiming success", async () => {
    expect(await produceSnapshot(deps(PAGE, { mp_advance_snapshot: false }).d, work())).toEqual({ done: false, result: "advance_refused" });
    expect(await produceSnapshot(deps(PAGE, { mp_advance_snapshot: true, mp_publish_snapshot: null }).d, work())).toEqual({ done: false, result: "publish_refused" });
    expect(await produceSnapshot(deps(PAGE, { mp_advance_snapshot: () => ({ data: null, error: { message: "x" } }) }).d, work())).toEqual({ done: false, result: "advance_failed" });
  });
  it("renews the stored bytes when nothing changed, ignoring generatedAt", async () => {
    const { generatedAt: _g, ...stable } = page();
    const publication = await sha(stableJson({ page: stable, assessment: (PAGE as { assessment: unknown }).assessment }));
    const stored = { marker: "stored-body" };
    const { d, calls } = deps({ ...PAGE, page: page({ generatedAt: "2026-12-10T12:09:00Z" }) } as GovernedPage, {
      mp_read_current_snapshot: [{ revision: 3, instance_id: I, body: stored }], mp_publish_snapshot: "f".repeat(64) });
    const w = work({ ready: true, source_revision: "rev-1", publication_revision: publication, media_revision: "none", snapshot_custody_seq: 7 });
    expect(await produceSnapshot(d, w)).toEqual({ done: true, result: "renewed" });
    expect(calls.map((c) => c[0])).toEqual(["mp_read_current_snapshot", "mp_publish_snapshot"]);
    expect(calls[1][1].p_revision).toBe(3);
    expect(calls[1][1].p_body).toBe(stored);
  });
  it("prepares a new revision when custody moved, even if the page is the same", async () => {
    const { generatedAt: _g, ...stable } = page();
    const publication = await sha(stableJson({ page: stable, assessment: (PAGE as { assessment: unknown }).assessment }));
    const { d, calls } = deps(PAGE, { mp_advance_snapshot: true, mp_publish_snapshot: "f".repeat(64) });
    const w = work({ ready: true, source_revision: "rev-1", publication_revision: publication, media_revision: "none", snapshot_custody_seq: 6 });
    expect(await produceSnapshot(d, w)).toEqual({ done: true, result: "published" });
    expect(calls[0][0]).toBe("mp_advance_snapshot");
  });
  it("stableJson does not depend on key order", () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(stableJson({ a: [{ c: 2, d: 1 }], b: 1 }));
  });
});

describe("snapshot request signing", () => {
  const secret = "s".repeat(40);
  const req = parseSnapshotRequest("EC000000-0000-4000-8000-000000000001", VIN.toLowerCase())!;
  const now = 1796904000000;
  it("is the pinned byte-identical copy", () => {
    expect(createHash("sha256").update(readFileSync("supabase/functions/marketpass-snapshot/signing.ts")).digest("hex")).toBe(SIGNING_SHA256);
  });
  it("normalises and validates the target", () => {
    expect(req).toEqual({ rooftopId: "ec000000-0000-4000-8000-000000000001", vin: VIN });
    expect(parseSnapshotRequest("not-a-uuid", VIN)).toBeNull();
    expect(parseSnapshotRequest(req.rooftopId, "SHORT")).toBeNull();
  });
  it("accepts its own signature inside the window only", async () => {
    const h = await signSnapshotRequest(secret, req, now);
    expect(await verifySnapshotRequest(secret, req, h["x-mp-timestamp"], h["x-mp-signature"], now + 1000)).toEqual({ ok: true });
    expect(await verifySnapshotRequest(secret, req, h["x-mp-timestamp"], h["x-mp-signature"], now + SNAPSHOT_SIGNATURE_WINDOW_MS + 1)).toEqual({ ok: false, reason: "stale" });
    expect(await verifySnapshotRequest(secret, req, h["x-mp-timestamp"], h["x-mp-signature"], now - SNAPSHOT_SIGNATURE_WINDOW_MS - 1)).toEqual({ ok: false, reason: "stale" });
  });
  it("refuses another rooftop, another VIN, another secret, a moved timestamp or a missing secret", async () => {
    const h = await signSnapshotRequest(secret, req, now);
    const other = { ...req, rooftopId: "ed000000-0000-4000-8000-000000000001" };
    expect(await verifySnapshotRequest(secret, other, h["x-mp-timestamp"], h["x-mp-signature"], now)).toEqual({ ok: false, reason: "signature" });
    expect(await verifySnapshotRequest(secret, { ...req, vin: "5N1AL1F83VC332076" }, h["x-mp-timestamp"], h["x-mp-signature"], now)).toEqual({ ok: false, reason: "signature" });
    expect(await verifySnapshotRequest("t".repeat(40), req, h["x-mp-timestamp"], h["x-mp-signature"], now)).toEqual({ ok: false, reason: "signature" });
    expect(await verifySnapshotRequest(secret, req, String(now + 5), h["x-mp-signature"], now)).toEqual({ ok: false, reason: "signature" });
    expect(await verifySnapshotRequest("", req, h["x-mp-timestamp"], h["x-mp-signature"], now)).toEqual({ ok: false, reason: "secret" });
    expect(await verifySnapshotRequest("short", req, h["x-mp-timestamp"], h["x-mp-signature"], now)).toEqual({ ok: false, reason: "secret" });
    expect(await verifySnapshotRequest(secret, req, null, null, now)).toEqual({ ok: false, reason: "timestamp" });
    await expect(signSnapshotRequest("short", req, now)).rejects.toThrow();
  });
});

describe("marketpass-snapshot function switches", () => {
  const src = readFileSync("supabase/functions/marketpass-snapshot/index.ts", "utf8");
  it("serves and produces only when each switch is exactly on, and checks the switch before anything else", () => {
    expect(src).toContain('Deno.env.get(name) === "on"');
    const get = src.slice(src.indexOf('req.method === "GET"'), src.indexOf('req.method === "POST"'));
    expect(get.indexOf('on("MARKETPASS_SNAPSHOT_SERVE")')).toBeGreaterThan(-1);
    expect(get.indexOf('on("MARKETPASS_SNAPSHOT_SERVE")')).toBeLessThan(get.indexOf("verifySnapshotRequest"));
    expect(get.indexOf("verifySnapshotRequest")).toBeLessThan(get.indexOf("admin.rpc"));
    const post = src.slice(src.indexOf('req.method === "POST"'));
    expect(post.indexOf('on("MARKETPASS_SNAPSHOT_PRODUCE")')).toBeLessThan(post.indexOf("sameString(bearer"));
    expect(post.indexOf("sameString(bearer")).toBeLessThan(post.indexOf("runSnapshotTick"));
  });
  it("the read path takes tenant and store from the mapping, never from the request", () => {
    const get = src.slice(src.indexOf('req.method === "GET"'), src.indexOf('req.method === "POST"'));
    expect(get).toContain('"mp_read_rooftop_snapshot"');
    expect(get).not.toMatch(/searchParams\.get\("(tenant|tenant_id|store|store_id)"\)/);
    expect(get).not.toMatch(/mp_(claim|sync|enqueue|advance|publish)/);
  });
});
