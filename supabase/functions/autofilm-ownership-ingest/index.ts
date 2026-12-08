import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { handleOwnershipIngest, SIGNATURE_HEADER } from "../_shared/autofilmOwnershipIngest.ts";

// autofilm-ownership-ingest: AutoFilm Sales Desk pushes signed sale and
// confirmed-delivery events here. Server to server only, so no CORS. Off until
// AUTOFILM_OWNERSHIP_ENABLED is "true" and AUTOFILM_OWNERSHIP_SECRET is set.
// Contract and status codes: supabase/functions/_shared/autofilmOwnershipIngest.ts.
serve(async (req) => {
  const raw = await req.text();
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const r = await handleOwnershipIngest(req.method, req.headers.get(SIGNATURE_HEADER), raw, {
    secret: Deno.env.get("AUTOFILM_OWNERSHIP_SECRET"),
    enabled: Deno.env.get("AUTOFILM_OWNERSHIP_ENABLED") === "true",
    nowSeconds: () => Math.floor(Date.now() / 1000),
    rpc: (event) => admin.rpc("autofilm_ownership_apply", { p_event: event }),
  });
  if (r.status >= 400) console.log("[autofilm-ownership-ingest]", r.status, JSON.stringify({ error: r.body.error, status: r.body.status, code: r.body.code }));
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
});
