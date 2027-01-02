// Same-origin, authenticated transport for the MarketPASS admin routes
// (private artwork preview and Image Studio projection). It carries ONLY the
// signed-in session as a bearer token; it never sends a role, tenant, store or
// capability claim, because the server derives all of those from the session.
// Off unless VITE_MARKETPASS_IMAGE_STUDIO_ROUTE is "on": the routes are not
// hosted in this build, so the screen says "not connected" instead of probing.

export type AdminTransport = (path: string, init: RequestInit) => Promise<Response>;

const U = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Exactly the routes of services/marketpass-media-storage/ADMIN-SYSTEM-CONTRACT.md that a screen uses.
const ADMIN_READS = "artwork-controls|delivery-candidates|photographs|calibration|approval-history|generation-history|scope-assignments";
const ADMIN_WRITES = "layouts|delivery-approve|delivery-revoke|calibration-flag|camera-evidence|camera-evidence-review|photograph-intake|photograph-revoke|scope-assign|scope-revoke";
const READ_PATH = new RegExp(`^/api/marketpass/admin/(?:(?:artwork-preview|image-studio)/${U}|image-studio/${U}/(?:document|history)|command-center/(?:state|rooftops|artwork|diagnostics|compositions|${ADMIN_READS})|command-center/artwork/(?:master|background|rendition)/${U}|review/queue|settings/scope|settings/(?:stores|groups)/${U})$`);
// Writes: the Super Admin commands, the reviewer's decisions, and the dealer studio and settings saves. JSON body only.
const COMPOSITION_BINDING_PATH = "/api/marketpass/admin/command-center/composition-binding";
const WRITE_PATH = new RegExp(`^/api/marketpass/admin/(?:image-studio/${U}/document|command-center/(?:platform-controls|platform-policy|emergency-shutdown|rooftop-privilege|rooftop-families|rooftop-controls|artwork-approve|artwork-revoke|artwork-replace|artwork-rollback|composition-enabled|camera-geometry|composition-binding|${ADMIN_WRITES})|review/(?:digest-verification|photograph-decision)|settings/(?:stores|groups)/${U})$`);

export class TransportRefused extends Error {}

export function createSameOriginAdminTransport(deps: {
  getAccessToken: () => Promise<string | null>;
  origin?: string;
  fetchImpl?: typeof fetch;
}): AdminTransport {
  const origin = deps.origin ?? window.location.origin;
  const doFetch = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return async (path, init) => {
    const write = init.method === "POST";
    if (write ? !WRITE_PATH.test(path) : !READ_PATH.test(path)) throw new TransportRefused("path");
    if (write && path === COMPOSITION_BINDING_PATH && !compositionBindingWriteEnabled()) throw new TransportRefused("path");
    if (write && typeof init.body !== "string") throw new TransportRefused("body");
    const url = new URL(path, origin);
    if (url.origin !== origin || url.pathname !== path || url.search || url.hash) throw new TransportRefused("origin");
    if (init.signal?.aborted) throw new TransportRefused("aborted");
    const token = await deps.getAccessToken();
    if (!token || !/^[A-Za-z0-9._-]{20,4096}$/.test(token)) throw new TransportRefused("session");
    if (init.signal?.aborted) throw new TransportRefused("aborted");
    const headers = new Headers();
    const accept = new Headers(init.headers).get("accept");
    if (accept) headers.set("accept", accept);
    if (write) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${token}`);
    const response = await doFetch(url.href, {
      method: write ? "POST" : init.method === "HEAD" ? "HEAD" : "GET",
      body: write ? (init.body as string) : undefined,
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
// Separate preview-only rollout gate. Never infer write readiness from connectivity.
export const compositionBindingWriteEnabled = (): boolean => studioRouteEnabled()
  && import.meta.env.VITE_MARKETPASS_COMPOSITION_BINDING_WRITE === "on";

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

export type CommandFailure = "stale" | "not-ready" | "duplicate" | "forbidden" | "invalid" | "unavailable" | "network";

/** A refused or failed server command or read. `kind` drives the sentence the screen shows. */
export class AdminCommandError extends Error {
  constructor(readonly kind: CommandFailure, message: string) { super(message); }
}

// 409 carries three different refusals; the body's `error` tells them apart.
const failureKind = (status: number, error: unknown): CommandFailure => {
  if (status === 409) return error === "not-ready" || error === "duplicate" ? error : "stale";
  return status === 403 ? "forbidden" : status === 422 ? "invalid" : "unavailable";
};

const send = async (transport: AdminTransport, path: string, init: RequestInit): Promise<Response> => {
  try {
    return await transport(path, init);
  } catch (e) {
    if (e instanceof TransportRefused || init.signal?.aborted) throw e;
    throw new AdminCommandError("network", "No answer came back from the server.");
  }
};

async function readJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  const type = response.headers.get("content-type") ?? "";
  const cache = response.headers.get("cache-control") ?? "";
  if (!/^application\/json\b/.test(type) || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(cache)) {
    try { await response.body?.cancel(); } catch { /* closed */ }
    throw new AdminCommandError("unavailable", "The server did not answer.");
  }
  const text = await response.text();
  if (signal?.aborted) throw new TransportRefused("aborted");
  if (text.length > 4_000_000) throw new AdminCommandError("unavailable", "The server answer was too large.");
  return JSON.parse(text) as unknown;
}

/** GET a JSON read. A 404 (no session or no host) is "forbidden"; a refusal carries the server's kind and message. */
export async function adminRead(transport: AdminTransport, path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await send(transport, path, { method: "GET", signal, headers: { accept: "application/json" } });
  if (response.status === 404) { try { await response.body?.cancel(); } catch { /* closed */ } throw new AdminCommandError("forbidden", "Access is checked on the server and was refused."); }
  const body = (await readJson(response, signal)) as { ok?: unknown; result?: unknown; error?: unknown; message?: unknown } | null;
  if (response.status !== 200) throw refusal(response.status, body, "The server refused the read.");
  if (!body || typeof body !== "object" || body.ok !== true) throw new AdminCommandError("unavailable", "The server answer did not pass validation.");
  return body.result;
}

const refusal = (status: number, body: { error?: unknown; message?: unknown } | null, fallback: string) =>
  new AdminCommandError(failureKind(status, body?.error), body && typeof body.message === "string" && body.message.length <= 400 ? body.message : fallback);

/** POST one command. Resolves only on a server-confirmed result; every refusal throws AdminCommandError with the server's message. */
export async function adminCommand(transport: AdminTransport, path: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
  const response = await send(transport, path, { method: "POST", signal, headers: { accept: "application/json" }, body: JSON.stringify(payload) });
  if (response.status === 404) { try { await response.body?.cancel(); } catch { /* closed */ } throw new AdminCommandError("forbidden", "Access is checked on the server and was refused."); }
  const body = (await readJson(response, signal)) as { ok?: unknown; result?: unknown; error?: unknown; message?: unknown } | null;
  if (response.status === 200 && body && body.ok === true) return body.result;
  throw refusal(response.status, body, "The server refused the change.");
}
