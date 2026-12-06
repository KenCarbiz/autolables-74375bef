import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { handleMpiIngest, SIGNATURE_HEADER } from "../_shared/autofilmMpiIngest.ts";

// autofilm-mpi-ingest: AutoFilm pushes signed service-inspection (MPI) video
// events here. Server to server only, so no CORS. Contract and status codes:
// supabase/functions/_shared/autofilmMpiIngest.ts.
serve(async (req) => {
  const raw = await req.text();
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const r = await handleMpiIngest(req.method, req.headers.get(SIGNATURE_HEADER), raw, {
    secret: Deno.env.get("AUTOFILM_MPI_SECRET"),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    rpc: (args) => admin.rpc("autofilm_mpi_ingest", args),
  });
  if (r.status >= 400) console.log("[autofilm-mpi-ingest]", r.status, JSON.stringify(r.body));
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
});
