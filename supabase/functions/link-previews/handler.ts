// /link-previews: the AutoLabels homepage share artwork.
//
//   GET  /link-previews/og/home.jpg  PUBLIC. The live artwork's bytes. This is the
//        one address the homepage's og:image names; any failure serves Campaign.
//   GET  /link-previews/current      PUBLIC. The live card and when it changes.
//   GET  /link-previews              super admin. Stored settings + the same resolution.
//   PUT  /link-previews              super admin. One audited, revision-checked write.
//   POST /link-previews/check        super admin. Fetches the public homepage and its
//        og:image the way a preview reader does and reports what is served. It
//        refreshes no messaging app's cache; nothing can.
//
// Kept free of Deno globals so it runs under vitest with a stub database.
import {
  FALLBACK_ID, HOMEPAGE_ORIGIN, HOMEPAGE_URL, PREVIEW_HEADER, adminLinkPreview, assetById, authorizeSuperAdmin,
  parseLinkPreviewPatch, planLinkPreviewSave, publicLinkPreview, publicMaxAge, readLinkPreviews, readShareTags,
  resolveLinkPreview, type LinkPreviewConfig, type StoredRow,
} from "./policy.ts";

type DbResult<T> = { data: T | null; error: { code?: string; message?: string } | null };
// deno-lint-ignore no-explicit-any
type Db = any;

export interface Deps {
  db: Db;
  /** Resolves the bearer token to a user id; null when absent or invalid. */
  userIdFor: (authHeader: string) => Promise<string | null>;
  /** has_role(uid,'admin'); null when the check itself failed. */
  isPlatformAdmin: (userId: string) => Promise<boolean | null>;
  now?: () => number;
  fetch?: typeof fetch;
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, HEAD, PUT, POST, OPTIONS",
};

const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": cache } });

const COLS = "mode, start_id, rotation_ids, cadence, anchor_at, timezone, revision, updated_by, updated_at";
const TABLE = "site_link_previews";

/** The path after the function name: "", "current", "check", "og/home.jpg". */
export function subPath(pathname: string): string {
  const i = pathname.indexOf("/link-previews");
  const rest = i >= 0 ? pathname.slice(i + "/link-previews".length) : pathname;
  return rest.replace(/^\/+|\/+$/g, "");
}

export async function handleLinkPreviews(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const db = deps.db;
  const now = (deps.now ?? Date.now)();
  const sub = subPath(new URL(req.url).pathname);
  const read = (): Promise<DbResult<StoredRow>> => db.from(TABLE).select(COLS).eq("singleton", true).maybeSingle();

  if (sub === "og/home.jpg") {
    if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method_not_allowed" }, 405);
    let cfg: LinkPreviewConfig = readLinkPreviews(null);
    try {
      const r = await read();
      if (!r.error) cfg = readLinkPreviews(r.data);
      else console.error("[link-previews] read failed", r.error.code ?? "");
    } catch {
      console.error("[link-previews] read threw");
    }
    const pub = publicLinkPreview(cfg, now);
    return await serveImage(deps.fetch ?? fetch, pub.id, publicMaxAge(pub.next_change_at, now), req.method === "HEAD");
  }

  if (sub === "current") {
    if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method_not_allowed" }, 405);
    const r = await read();
    if (r.error) {
      console.error("[link-previews] read failed", r.error.code ?? "");
      return json({ ...publicLinkPreview(readLinkPreviews(null), now), source: "default" }, 200, "public, max-age=60");
    }
    const body = publicLinkPreview(readLinkPreviews(r.data), now);
    return json({ ...body, source: r.data ? "saved" : "default" }, 200, `public, max-age=${publicMaxAge(body.next_change_at, now, 60)}`);
  }

  const auth = req.headers.get("Authorization") ?? "";
  const userId = auth.startsWith("Bearer ") ? await deps.userIdFor(auth) : null;
  const gate = authorizeSuperAdmin({ userId, hasPlatformRole: userId ? await deps.isPlatformAdmin(userId) : null });
  if (!gate.ok) return json({ error: gate.status === 401 ? "unauthorized" : "super_admin_required" }, gate.status);

  const view = (c: LinkPreviewConfig) => ({ ...adminLinkPreview(c, now), source: c.revision > 0 ? "saved" : "default", server_now: new Date(now).toISOString() });

  if (sub === "" && req.method === "GET") {
    const r = await read();
    if (r.error) return json({ error: "unavailable" }, 503);
    return json(view(readLinkPreviews(r.data)));
  }

  if (sub === "" && req.method === "PUT") {
    const patch = parseLinkPreviewPatch(await req.json().catch(() => null));
    if (typeof patch === "string") return json({ error: patch }, 400);
    const cur = await read();
    if (cur.error) return json({ error: "unavailable" }, 503);
    const before = readLinkPreviews(cur.data);
    if (before.revision !== patch.expectedRevision) return json({ error: "stale", current: view(before) }, 409);
    const plan = planLinkPreviewSave(before, patch, now);
    if (!plan) return json({ ...view(before), changed: false });
    const row = { ...plan, revision: before.revision + 1, updated_by: userId, updated_at: new Date(now).toISOString() };
    // Atomic against a second admin: the first save inserts the singleton (a
    // concurrent insert hits the primary key), every later one updates only the
    // revision it read. Zero rows written means someone else saved first.
    const w: DbResult<StoredRow> = before.revision === 0
      ? await db.from(TABLE).insert({ singleton: true, ...row }).select(COLS).maybeSingle()
      : await db.from(TABLE).update(row).eq("singleton", true).eq("revision", before.revision).select(COLS).maybeSingle();
    if (w.error?.code === "23505" || (!w.error && !w.data)) {
      const again = await read();
      return json({ error: "stale", current: again.error ? null : view(readLinkPreviews(again.data)) }, 409);
    }
    if (w.error || !w.data) {
      console.error("[link-previews] write failed", w.error?.code ?? "");
      return json({ error: "unavailable" }, 503);
    }
    const after = readLinkPreviews(w.data);
    const h = await db.from("site_link_preview_history").insert({
      actor_user_id: userId, previous: adminLinkPreview(before, now), next: adminLinkPreview(after, now),
    });
    if (h?.error) console.error("[link-previews] history write failed", h.error.code ?? "");
    return json({ ...view(after), changed: true });
  }

  if (sub === "check" && req.method === "POST") {
    const r = await read();
    const expected = r.error ? null : resolveLinkPreview(readLinkPreviews(r.data), now).activeId;
    return json(await liveCheck(deps.fetch ?? fetch, expected, now));
  }
  return json({ error: "method_not_allowed" }, 405);
}

/** The live artwork's bytes from the immutable static file; Campaign if that fails. */
async function serveImage(f: typeof fetch, id: string, maxAge: number, head: boolean): Promise<Response> {
  for (const tryId of id === FALLBACK_ID ? [id] : [id, FALLBACK_ID]) {
    const a = assetById(tryId);
    if (!a) continue;
    try {
      const r = await f(`${HOMEPAGE_ORIGIN}${a.path}`, { signal: AbortSignal.timeout(8000) });
      const type = r.headers.get("content-type") || "";
      if (!r.ok || !type.startsWith("image/")) continue;
      const bytes = await r.arrayBuffer();
      return new Response(head ? null : bytes, {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "image/jpeg",
          "Content-Length": String(bytes.byteLength),
          // Never cached past the next scheduled change, never long.
          "Cache-Control": `public, max-age=${tryId === id ? maxAge : 60}`,
          [PREVIEW_HEADER]: tryId,
          "Access-Control-Expose-Headers": PREVIEW_HEADER,
        },
      });
    } catch {
      // try the fallback
    }
  }
  return json({ error: "image_unavailable" }, 502);
}

/** What a preview reader gets from the public homepage right now. Reports, never guesses. */
export async function liveCheck(f: typeof fetch, expectedId: string | null, now: number) {
  const out: Record<string, unknown> = { checked_at: new Date(now).toISOString(), url: HOMEPAGE_URL, expected_id: expectedId };
  const ua = "facebookexternalhit/1.1 (AutoLabels link preview check)";
  let tags: Record<string, string[]> = {};
  try {
    const p = await f(HOMEPAGE_URL, { headers: { "user-agent": ua, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    tags = readShareTags(await p.text());
    out.page = {
      status: p.status, final_url: p.url || HOMEPAGE_URL, content_type: p.headers.get("content-type") || "",
      og_image_count: (tags["og:image"] || []).length, og_image: (tags["og:image"] || [])[0] ?? null,
      og_title: (tags["og:title"] || [])[0] ?? null, twitter_card: (tags["twitter:card"] || [])[0] ?? null,
    };
  } catch {
    out.page = { status: 0, error: "unreachable" };
    return out;
  }
  const img = (tags["og:image"] || [])[0];
  if (!img || !/^https:\/\//.test(img)) { out.image = { status: 0, error: "no_https_og_image" }; return out; }
  try {
    const i = await f(img, { headers: { "user-agent": ua }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    const bytes = (await i.arrayBuffer()).byteLength;
    const served = i.headers.get(PREVIEW_HEADER);
    out.image = { status: i.status, content_type: i.headers.get("content-type") || "", bytes, served_id: served, cache_control: i.headers.get("cache-control") || "" };
    out.matches = !!served && served === expectedId;
  } catch {
    out.image = { status: 0, error: "unreachable" };
  }
  return out;
}
