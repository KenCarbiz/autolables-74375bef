import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { handleAutocurbHandoff, HANDOFF_SIGNATURE_HEADER } from "../_shared/autocurbHandoff.ts";

// autocurb-handoff: AutoCurb pulls the autocurb-handoff-1.1.0 payload for one
// vehicle. Server to server only, so no CORS. Contract and status codes:
// supabase/functions/_shared/autocurbHandoff.ts.
const COLUMNS = "vin, tenant_id, ymm, trim, mileage, condition, feed_source, mc_attributes, mc_raw, market_meta, market_value, market_checked_at, recall_status, recall_checked_at, open_recall_count, closed_recall_count, recall_check, recall_payload, history_payload, in_service_date, warranty_info, updated_at, archived_at";

const RECON_COLUMNS = "id, tenant_id, vin, vehicle_instance_id, vehicle_instance_link, status, origin, subtotal, approved_total, created_at, updated_at";
const LINE_COLUMNS = "estimate_id, approval_status, line_total, approved_amount, completed_at";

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
    loadRecon: async (tenantId, vin) => {
      const inst = await admin.rpc("active_vehicle_instance", { p_tenant: tenantId, p_vin: vin });
      if (inst.error) return { recon: null, error: true };
      const instanceId = (inst.data as string | null) ?? null;
      if (!instanceId) return { recon: { instanceId: null, estimates: [], lines: [] }, error: false };
      const est = await admin.from("recon_estimates").select(RECON_COLUMNS)
        .eq("tenant_id", tenantId).eq("vin", vin).eq("vehicle_instance_id", instanceId).limit(200);
      if (est.error) return { recon: null, error: true };
      const estimates = (est.data ?? []) as never[] as { id: string }[];
      if (!estimates.length) return { recon: { instanceId, estimates: [], lines: [] }, error: false };
      const ln = await admin.from("recon_estimate_lines").select(LINE_COLUMNS)
        .eq("tenant_id", tenantId).in("estimate_id", estimates.map((e) => e.id)).limit(2000);
      if (ln.error) return { recon: null, error: true };
      return { recon: { instanceId, estimates: estimates as never, lines: (ln.data ?? []) as never }, error: false };
    },
  });
  if (r.status >= 400) console.log("[autocurb-handoff]", r.status, JSON.stringify(r.body));
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
});
