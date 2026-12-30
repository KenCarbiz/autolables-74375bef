// integrity-evidence
//
// Server-to-server, read-only: AutoFilm's server asks for counts of shopper engagement for one
// dealership over a window. AutoFilm gets no database access, no rows and nothing that identifies a
// shopper. Authenticated by the shared x-lookup-secret header (AUTOLABELS_LOOKUP_SECRET), the same
// secret vehicle-lookup and autofilm-feed use. No CORS headers: no browser calls this.
//
// Needs migration 20261230120000_integrity_evidence_counts.sql. Until it is applied every count is
// reported unreadable, never zero.

import { createClient } from "npm:@supabase/supabase-js@2";
import { handler, type Scope } from "./handler.ts";

Deno.serve(async (req) => {
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    const aggregate = async (section: "events" | "dwell", scope: Scope) => {
      const { data, error } = await admin.rpc("integrity_evidence_counts", {
        _section: section,
        _tenant: scope.tenantId,
        _store: scope.storeId,
        _since: scope.since,
        _until: scope.until,
      });
      if (error) throw new Error("aggregate read failed");
      return data;
    };

    return await handler(req, {
      secret: Deno.env.get("AUTOLABELS_LOOKUP_SECRET"),
      now: () => new Date(),
      tenantExists: async (tenantId) => {
        const { count, error } = await admin
          .from("tenants")
          .select("id", { count: "exact", head: true })
          .eq("id", tenantId);
        if (error || count === null) throw new Error("tenant read failed");
        return count > 0;
      },
      readEvents: (scope) => aggregate("events", scope),
      readDwell: (scope) => aggregate("dwell", scope),
      log: (message) => console.error(message),
    });
  } catch {
    console.error("[integrity-evidence] unhandled");
    return new Response(JSON.stringify({ ok: false, error: "internal" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
