import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { verifyUnsubscribeToken } from "../_shared/commercialEmail.ts";

// ──────────────────────────────────────────────────────────────
// email-unsubscribe · public one-click unsubscribe for commercial email.
//
//   GET  ?t=<token>  plain confirmation page; records the suppression
//   POST ?t=<token>  RFC 8058 one-click (List-Unsubscribe-Post)
//
// Secret: EMAIL_UNSUBSCRIBE_SECRET (HMAC key shared with the senders). Unset
// means the endpoint refuses everything, and the senders hold instead of
// mailing without a working link.
// ──────────────────────────────────────────────────────────────

const page = (title: string, message: string, status: number) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>` +
      `<body style="font-family:system-ui,sans-serif;max-width:480px;margin:64px auto;padding:0 20px;color:#0f172a"><h1 style="font-size:20px">${title}</h1><p>${message}</p></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );

const record = async (token: string | null): Promise<{ ok: boolean; status: number }> => {
  const secret = Deno.env.get("EMAIL_UNSUBSCRIBE_SECRET");
  if (!secret) return { ok: false, status: 503 };
  const claims = await verifyUnsubscribeToken(token, secret);
  if (!claims) return { ok: false, status: 400 };

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return { ok: false, status: 503 };
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: existing, error: readErr } = await admin
    .from("email_suppressions").select("id").eq("email", claims.email).limit(1);
  if (readErr) return { ok: false, status: 503 };
  if (existing && existing.length > 0) return { ok: true, status: 200 };

  const { error } = await admin.from("email_suppressions").insert({
    email: claims.email,
    tenant_id: claims.tenantId,
    reason: "unsubscribe",
    source: "email-unsubscribe",
  });
  if (error) return { ok: false, status: 503 };
  return { ok: true, status: 200 };
};

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const token = new URL(req.url).searchParams.get("t");
  const result = await record(token);

  if (req.method === "POST") {
    return new Response(JSON.stringify({ ok: result.ok }), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (result.ok) {
    return page("You are unsubscribed", "You will no longer receive marketing email from this sender at this address. Messages about a transaction you requested may still be sent.", 200);
  }
  if (result.status === 400) {
    return page("Link not valid", "This unsubscribe link is not valid. Reply to the original email and ask to be removed.", 400);
  }
  return page("Please try again", "We could not record your request right now. Please try again in a few minutes.", 503);
});
