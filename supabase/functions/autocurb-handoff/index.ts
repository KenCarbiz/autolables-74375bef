import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { handleAutocurbHandoff, HANDOFF_SIGNATURE_HEADER } from "../_shared/autocurbHandoff.ts";

// autocurb-handoff: AutoCurb pulls the autocurb-handoff-1.1.0 payload for one
// vehicle. Server to server only, so no CORS. Contract and status codes:
// supabase/functions/_shared/autocurbHandoff.ts.
const COLUMNS = "vin, tenant_id, ymm, trim, mileage, condition, feed_source, mc_attributes, mc_raw, market_meta, market_value, market_checked_at, recall_status, recall_checked_at, open_recall_count, closed_recall_count, recall_check, recall_payload, history_payload, in_service_date, warranty_info, updated_at, archived_at";

serve(async (req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const r = await handleAutocurbHandoff(req.method, req.headers.get(HANDOFF_SIGNATURE_HEADER), new URL(req.url).search, {
    secret: Deno.env.get("AUTOCURB_HANDOFF_SECRET"),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    loadListing: async (tenantId, vin) => {
      const { data, error } = await admin.from("vehicle_listings").select(COLUMNS)
        .eq("tenant_id", tenantId).eq("vin", vin).is("archived_at", null).limit(1).maybeSingle();
      return { row: (data as never) ?? null, error: !!error };
    },
  });
  if (r.status >= 400) console.log("[autocurb-handoff]", r.status, JSON.stringify(r.body));
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
});
