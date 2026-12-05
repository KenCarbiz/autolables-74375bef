// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  ASSET_IDS, CADENCES, HOMEPAGE_IMAGE_URL, HOMEPAGE_URL, LINK_PREVIEW_ASSETS, PREVIEW_HEADER, parseLinkPreviewPatch,
  planLinkPreviewSave, publicMaxAge, readLinkPreviews, readShareTags, resolveLinkPreview, type LinkPreviewConfig,
} from "../../../supabase/functions/link-previews/policy";
import { handleLinkPreviews, type Deps } from "../../../supabase/functions/link-previews/handler";

const ROOT = join(__dirname, "../../..");
const T0 = Date.parse("2026-12-04T17:00:00Z");
const DAY = CADENCES["24h"];

const rotating = (over: Partial<LinkPreviewConfig> = {}): LinkPreviewConfig => ({
  ...readLinkPreviews(null), mode: "rotate", startId: "campaign", rotationIds: ["brand", "campaign", "labels"],
  anchorAt: new Date(T0).toISOString(), revision: 3, ...over,
});

describe("resolver", () => {
  it("defaults to Campaign, Manual, all seven ticked", () => {
    const d = readLinkPreviews(null);
    expect(d).toMatchObject({ mode: "manual", startId: "campaign", cadence: "24h", revision: 0 });
    expect(d.rotationIds).toEqual([...ASSET_IDS]);
    expect(resolveLinkPreview(d, T0)).toMatchObject({ activeId: "campaign", nextId: null, nextAt: null });
  });

  it("changes exactly at the boundary, wraps, and skips excluded designs", () => {
    const c = rotating();
    expect(resolveLinkPreview(c, T0 + DAY - 1).activeId).toBe("campaign");
    expect(resolveLinkPreview(c, T0 + DAY)).toMatchObject({ activeId: "labels", nextId: "brand" });
    expect(resolveLinkPreview(c, T0 + DAY + 1).activeId).toBe("labels");
    expect(resolveLinkPreview(c, T0 + 2 * DAY).activeId).toBe("brand");
    expect(resolveLinkPreview(c, T0 + 3 * DAY).activeId).toBe("campaign");
    expect(resolveLinkPreview(c, T0 + 5).nextAt).toBe(new Date(T0 + DAY).toISOString());
    for (let k = 0; k < 30; k++) expect(["brand", "campaign", "labels"]).toContain(resolveLinkPreview(c, T0 + k * DAY).activeId);
  });

  it("reads an unsafe stored rotation as Manual on its start card", () => {
    expect(readLinkPreviews({ mode: "rotate", start_id: "brand", rotation_ids: ["brand"], anchor_at: new Date(T0).toISOString(), revision: 2 }).mode).toBe("manual");
    expect(readLinkPreviews({ mode: "rotate", start_id: "nope", rotation_ids: ["brand", "labels"], revision: 2 }).startId).toBe("campaign");
  });

  it("never caches past the next change", () => {
    expect(publicMaxAge(new Date(T0 + 30_000).toISOString(), T0)).toBe(30);
    expect(publicMaxAge(null, T0)).toBe(300);
  });
});

describe("save planning", () => {
  const patch = (o: Record<string, unknown>) => parseLinkPreviewPatch({ mode: "rotate", cadence: "24h", rotation_ids: ["brand", "campaign", "labels"], active_id: null, expected_revision: 3, ...o });

  it("rejects unknown ids, duplicates, a one-card rotation and an active card left out", () => {
    expect(patch({ rotation_ids: ["brand", "zzz"] })).toBe("bad_rotation_ids");
    expect(patch({ rotation_ids: ["brand", "brand"] })).toBe("bad_rotation_ids");
    expect(patch({ rotation_ids: ["brand"] })).toBe("rotation_needs_two");
    expect(patch({ active_id: "ftc-alignment" })).toBe("active_not_in_rotation");
    expect(patch({ active_id: "zzz" })).toBe("bad_active_id");
    expect(patch({ cadence: "1h" })).toBe("bad_cadence");
    expect(patch({ mode: "random" })).toBe("bad_mode");
  });

  it("a no-op save does not restart rotation", () => {
    const p = patch({});
    if (typeof p === "string") throw new Error(p);
    expect(planLinkPreviewSave(rotating(), p, T0 + 2 * DAY + 5)).toBeNull();
  });

  it("changing the cadence re-anchors at save time on the card live then", () => {
    const p = patch({ cadence: "3d" });
    if (typeof p === "string") throw new Error(p);
    const now = T0 + DAY + 5;
    const row = planLinkPreviewSave(rotating(), p, now);
    expect(row).toMatchObject({ start_id: "labels", cadence: "3d", anchor_at: new Date(now).toISOString() });
  });

  it("turning rotation off freezes the card live at save time", () => {
    const p = patch({ mode: "manual" });
    if (typeof p === "string") throw new Error(p);
    expect(planLinkPreviewSave(rotating(), p, T0 + 2 * DAY + 1)).toMatchObject({ mode: "manual", start_id: "brand" });
  });

  it("an explicit Make active wins", () => {
    const p = patch({ mode: "manual", active_id: "ftc-alignment", rotation_ids: [...ASSET_IDS] });
    if (typeof p === "string") throw new Error(p);
    expect(planLinkPreviewSave(rotating(), p, T0 + 1)).toMatchObject({ mode: "manual", start_id: "ftc-alignment" });
  });
});

// A one-row table stand-in that honours the revision guard the handler relies on.
function fakeDb(initial: Record<string, unknown> | null) {
  const state = { row: initial ? { ...initial } : null as Record<string, unknown> | null, history: [] as unknown[], fail: false };
  const db = {
    from(table: string) {
      const q: Record<string, unknown> = { filters: {} as Record<string, unknown> };
      const api = {
        select: () => api,
        eq: (k: string, v: unknown) => { (q.filters as Record<string, unknown>)[k] = v; return api; },
        insert: (v: Record<string, unknown>) => {
          if (table === "site_link_preview_history") { state.history.push(v); return Promise.resolve({ error: null }); }
          q.op = "insert"; q.value = v; return api;
        },
        update: (v: Record<string, unknown>) => { q.op = "update"; q.value = v; return api; },
        maybeSingle: async () => {
          if (state.fail) return { data: null, error: { code: "XX000" } };
          if (q.op === "insert") {
            if (state.row) return { data: null, error: { code: "23505" } };
            state.row = { ...(q.value as object) }; return { data: state.row, error: null };
          }
          if (q.op === "update") {
            const want = (q.filters as Record<string, unknown>).revision;
            if (!state.row || state.row.revision !== want) return { data: null, error: null };
            state.row = { ...state.row, ...(q.value as object) }; return { data: state.row, error: null };
          }
          return { data: state.row, error: null };
        },
      };
      return api;
    },
  };
  return { db, state };
}

const IMG_FETCH = (async (url: string) => {
  if (String(url).endsWith(".jpg")) return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } });
  return new Response("nope", { status: 404 });
}) as unknown as typeof fetch;

function deps(db: unknown, who: "anon" | "rep" | "admin", now = T0): Deps {
  return {
    db, now: () => now, fetch: IMG_FETCH,
    userIdFor: async () => (who === "anon" ? null : who === "rep" ? "u-rep" : "u-admin"),
    isPlatformAdmin: async (id) => id === "u-admin",
  };
}
const BASE = "https://x.supabase.co/functions/v1/link-previews";
const put = (body: unknown, auth = true) => new Request(BASE, { method: "PUT", headers: auth ? { Authorization: "Bearer t", "content-type": "application/json" } : { "content-type": "application/json" }, body: JSON.stringify(body) });
const DRAFT = { mode: "manual", cadence: "24h", rotation_ids: [...ASSET_IDS], active_id: "labels", expected_revision: 0 };

describe("link-previews function", () => {
  it("rejects anonymous and non-super-admin reads and writes", async () => {
    const { db, state } = fakeDb(null);
    expect((await handleLinkPreviews(put(DRAFT, false), deps(db, "anon"))).status).toBe(401);
    expect((await handleLinkPreviews(put(DRAFT), deps(db, "rep"))).status).toBe(403);
    expect((await handleLinkPreviews(new Request(BASE, { headers: { Authorization: "Bearer t" } }), deps(db, "rep"))).status).toBe(403);
    expect((await handleLinkPreviews(new Request(`${BASE}/check`, { method: "POST", headers: { Authorization: "Bearer t" } }), deps(db, "rep"))).status).toBe(403);
    expect(state.row).toBeNull();
  });

  it("a super admin save publishes, is audited, and the public image follows it", async () => {
    const { db, state } = fakeDb(null);
    const before = await handleLinkPreviews(new Request(`${BASE}/og/home.jpg`), deps(db, "anon"));
    expect(before.headers.get(PREVIEW_HEADER)).toBe("campaign");
    const r = await handleLinkPreviews(put(DRAFT), deps(db, "admin"));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ active_id: "labels", revision: 1, changed: true });
    expect(state.history).toHaveLength(1);
    const img = await handleLinkPreviews(new Request(`${BASE}/og/home.jpg`), deps(db, "anon"));
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(img.headers.get(PREVIEW_HEADER)).toBe("labels");
  });

  it("a stale revision is refused with the current settings and writes nothing", async () => {
    const { db, state } = fakeDb(null);
    await handleLinkPreviews(put(DRAFT), deps(db, "admin"));
    const r = await handleLinkPreviews(put({ ...DRAFT, active_id: "brand", expected_revision: 0 }), deps(db, "admin"));
    expect(r.status).toBe(409);
    expect((await r.json()).current).toMatchObject({ active_id: "labels", revision: 1 });
    expect(state.row?.start_id).toBe("labels");
  });

  it("invalid ids are rejected", async () => {
    const { db } = fakeDb(null);
    expect((await handleLinkPreviews(put({ ...DRAFT, active_id: "x" }), deps(db, "admin"))).status).toBe(400);
  });

  it("serves Campaign when the store fails", async () => {
    const { db, state } = fakeDb(null);
    state.fail = true;
    const img = await handleLinkPreviews(new Request(`${BASE}/og/home.jpg`), deps(db, "anon"));
    expect(img.status).toBe(200);
    expect(img.headers.get(PREVIEW_HEADER)).toBe("campaign");
  });
});

describe("shipped files", () => {
  it("every design is a 1200 x 630 JPEG under public/", () => {
    for (const a of LINK_PREVIEW_ASSETS) {
      const buf = readFileSync(join(ROOT, "public", a.path));
      expect(buf[0]).toBe(0xff);
      expect(buf[1]).toBe(0xd8);
      let i = 2, w = 0, h = 0;
      while (i < buf.length) {
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xc2) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break; }
        i += 2 + len;
      }
      expect([a.id, w, h]).toEqual([a.id, 1200, 630]);
      expect(statSync(join(ROOT, "public", a.path)).size).toBeLessThan(250_000);
    }
  });

  it("the homepage carries exactly one share set pointing at the fixed image", () => {
    const tags = readShareTags(readFileSync(join(ROOT, "index.html"), "utf8"));
    expect(tags["og:image"]).toEqual([HOMEPAGE_IMAGE_URL]);
    expect(tags["twitter:image"]).toEqual([HOMEPAGE_IMAGE_URL]);
    expect(tags["og:url"]).toEqual([HOMEPAGE_URL]);
    expect(tags["og:title"]).toEqual(["AutoLabels"]);
    expect(tags["og:image:width"]).toEqual(["1200"]);
    expect(tags["og:image:height"]).toEqual(["630"]);
    expect(tags["twitter:card"]).toEqual(["summary_large_image"]);
  });

  it("the migration allows exactly the seven ids", () => {
    const sql = readFileSync(join(ROOT, "supabase/migrations/20261204190000_site_link_previews.sql"), "utf8");
    for (const id of ASSET_IDS) expect(sql).toContain(`'${id}'`);
  });
});
