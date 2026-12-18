import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { verifyUnsubscribeToken } from "../_shared/commercialEmail.ts";
import { handleUnsubscribe } from "../_shared/unsubscribePage.ts";

// ──────────────────────────────────────────────────────────────
// email-unsubscribe · public one-click unsubscribe for commercial email.
//
//   GET  ?t=<token>  confirmation page with an Unsubscribe button; records
//                    nothing, because mail security scanners open every link
//   POST ?t=<token>  records the suppression: RFC 8058 one-click from the
//                    mailbox provider (List-Unsubscribe-Post) or the button
//
// Secret: EMAIL_UNSUBSCRIBE_SECRET (HMAC key shared with the senders). Unset
// means the endpoint refuses everything, and the senders hold instead of
// mailing without a working link.
// ──────────────────────────────────────────────────────────────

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

Deno.serve((req) =>
  handleUnsubscribe(req, { secret: Deno.env.get("EMAIL_UNSUBSCRIBE_SECRET"), record }),
);
