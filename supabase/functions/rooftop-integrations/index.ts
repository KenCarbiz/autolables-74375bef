// rooftop-integrations
//
// One function for the RooftopOS spine, routed by the last path segment:
// /rooftop-integrations/ingest, /apply, /dispatch and /health. The spine's code
// lives in this folder rather than in _shared, so it is uploaded only with this
// function and adds nothing to every other function's Lovable upload.
// Lovable's managed scheduler can only POST to the function root, so a root POST
// whose JSON body is {"route":"apply"} or {"route":"dispatch"} runs that route.
// Every route is dormant unless ROOFTOP_INTEGRATIONS_ENABLED === "true".

import { serveApply } from "./apply.ts";
import { serveDispatch } from "./dispatch.ts";
import { serveHealth } from "./health.ts";
import { serveIngest } from "./ingest.ts";

const ROUTES: Record<string, (req: Request) => Response | Promise<Response>> = {
  ingest: serveIngest,
  apply: serveApply,
  dispatch: serveDispatch,
  health: serveHealth,
};

const SCHEDULED_ROUTES = new Set(["apply", "dispatch"]);

async function scheduledRoute(req: Request): Promise<string> {
  if (req.method !== "POST") return "";
  try {
    const body = await req.clone().json();
    const route = body && typeof body === "object" ? (body as { route?: unknown }).route : undefined;
    return typeof route === "string" && SCHEDULED_ROUTES.has(route) ? route : "";
  } catch {
    return "";
  }
}

Deno.serve(async (req: Request) => {
  let route = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  if (route === "rooftop-integrations") route = await scheduledRoute(req);
  const handler = Object.hasOwn(ROUTES, route) ? ROUTES[route] : undefined;
  if (!handler) {
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  return handler(req);
});
