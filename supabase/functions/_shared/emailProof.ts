// A session's email address is only trusted once the caller has shown they
// hold that mailbox: a sign-in through an identity provider that vouches for
// the address, or a session opened from a link or code sent to it. A password
// sign-up alone proves nothing while sign-ups are confirmed automatically.
const PROVEN_METHODS = new Set(["otp", "magiclink", "recovery", "invite", "email/signup", "email_change", "oauth", "sso/saml"]);

// deno-lint-ignore no-explicit-any
export const hasProvenEmail = (user: any, jwt: string): boolean => {
  const email = String(user?.email || "").trim().toLowerCase();
  if (!email) return false;
  for (const id of (user?.identities || []) as Array<Record<string, unknown>>) {
    const provider = String(id.provider || "");
    if (!provider || provider === "email" || provider === "phone") continue;
    const d = (id.identity_data || {}) as Record<string, unknown>;
    if (String(d.email || "").trim().toLowerCase() === email && d.email_verified === true) return true;
  }
  try {
    const part = jwt.split(".")[1] || "";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4))) as { amr?: unknown };
    const amr = Array.isArray(payload.amr) ? payload.amr : [];
    return amr.some((a) => PROVEN_METHODS.has(String(typeof a === "string" ? a : (a as { method?: unknown })?.method || "")));
  } catch {
    return false;
  }
};
