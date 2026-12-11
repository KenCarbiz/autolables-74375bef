// Same-origin, authenticated transport for the MarketPASS admin routes
// (private artwork preview and Image Studio projection). It carries ONLY the
// signed-in session as a bearer token; it never sends a role, tenant, store or
// capability claim, because the server derives all of those from the session.
// Off unless VITE_MARKETPASS_IMAGE_STUDIO_ROUTE is "on": the routes are not
// hosted in this build, so the screen says "not connected" instead of probing.

export type AdminTransport = (path: string, init: RequestInit) => Promise<Response>;

const ADMIN_PATH = /^\/api\/marketpass\/admin\/(artwork-preview|image-studio)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class TransportRefused extends Error {}

export function createSameOriginAdminTransport(deps: {
  getAccessToken: () => Promise<string | null>;
  origin?: string;
  fetchImpl?: typeof fetch;
}): AdminTransport {
  const origin = deps.origin ?? window.location.origin;
  const doFetch = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return async (path, init) => {
    if (!ADMIN_PATH.test(path)) throw new TransportRefused("path");
    const url = new URL(path, origin);
    if (url.origin !== origin || url.pathname !== path || url.search || url.hash) throw new TransportRefused("origin");
    if (init.signal?.aborted) throw new TransportRefused("aborted");
    const token = await deps.getAccessToken();
    if (!token || !/^[A-Za-z0-9._-]{20,4096}$/.test(token)) throw new TransportRefused("session");
    if (init.signal?.aborted) throw new TransportRefused("aborted");
    const headers = new Headers();
    const accept = new Headers(init.headers).get("accept");
    if (accept) headers.set("accept", accept);
    headers.set("authorization", `Bearer ${token}`);
    const response = await doFetch(url.href, {
      method: init.method === "HEAD" ? "HEAD" : "GET",
      signal: init.signal,
      headers,
      mode: "same-origin",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    if (response.redirected || (response.url && new URL(response.url).origin !== origin)) {
      try { await response.body?.cancel(); } catch { /* closed */ }
      throw new TransportRefused("redirect");
    }
    return response;
  };
}

export const studioRouteEnabled = (): boolean => import.meta.env.VITE_MARKETPASS_IMAGE_STUDIO_ROUTE === "on";

/** Reads the studio projection JSON. Any non-JSON answer (for example the SPA fallback page) is "not connected". */
export async function readStudioProjection(transport: AdminTransport, storeId: string, signal: AbortSignal): Promise<unknown> {
  const response = await transport(`/api/marketpass/admin/image-studio/${storeId}`, { method: "GET", signal, headers: { accept: "application/json" } });
  const type = response.headers.get("content-type") ?? "";
  const cache = response.headers.get("cache-control") ?? "";
  if (response.status !== 200 || !/^application\/json\b/.test(type) || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(cache)) {
    try { await response.body?.cancel(); } catch { /* closed */ }
    throw new TransportRefused(response.status === 404 ? "denied" : "unavailable");
  }
  const text = await response.text();
  if (signal.aborted) throw new TransportRefused("aborted");
  if (text.length > 2_000_000) throw new TransportRefused("size");
  return JSON.parse(text) as unknown;
}
