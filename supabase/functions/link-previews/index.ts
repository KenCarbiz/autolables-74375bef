// Homepage link-preview artwork and its Super Admin settings. Routes and rules:
// ./handler.ts. Public reads need no JWT (verify_jwt =
// false in config.toml); every settings read or write re-checks has_role admin
// on the server.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { cors, handleLinkPreviews } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return new Response(JSON.stringify({ error: "not_configured" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  return await handleLinkPreviews(req, {
    db,
    userIdFor: async (auth) => {
      const { data } = await db.auth.getUser(auth.slice(7));
      return data?.user?.id ?? null;
    },
    isPlatformAdmin: async (userId) => {
      const { data, error } = await db.rpc("has_role", { _user_id: userId, _role: "admin" });
      return error ? null : data === true;
    },
  });
});
