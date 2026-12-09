// Drains the AutoSpy staff outbox. Ships OFF: without
// AUTOSPY_DELIVERY_ENABLED=true it sends nothing. Each row is claimed once
// (queued -> sending), every send-time check is re-run (paid access,
// watchlist, recipient membership and role, channel), and the idempotency key
// is the row's own, so a retry never sends twice. In-app delivery needs no
// sender: the report itself is the in-app item, so the row is only marked.
import { json } from "../_shared/http.ts";
import { adminClient, isServiceOrCron } from "../_shared/supabase.ts";
import { decideAccess, type EntitlementRecord } from "./lib/access.ts";
import { deliveryVerdict, digestText } from "./lib/delivery.ts";
import { DEFAULT_SETTINGS, type MonitoringSettings } from "./lib/settings.ts";
import type { MorningReport } from "./lib/contracts.ts";

const on = (k: string) => (Deno.env.get(k) || "").trim().toLowerCase() === "true";

export async function runDeliver(req: Request): Promise<Response> {
  if (!isServiceOrCron(req)) return json(401, { error: "unauthorized" });
  if (!on("AUTOSPY_DELIVERY_ENABLED") || !on("AUTOSPY_RELEASE_ENABLED")) return json(200, { skipped: "delivery_disabled" });
  const admin = adminClient();
  const now = new Date();
  const { data: rows } = await admin.from("autospy_outbox").select("*").eq("status", "queued").order("created_at").limit(100);
  let sent = 0, suppressed = 0, failed = 0;
  for (const row of rows ?? []) {
    const { data: claimed } = await admin.from("autospy_outbox").update({ status: "sending", attempts: row.attempts + 1 })
      .eq("id", row.id).eq("status", "queued").select("id").maybeSingle();
    if (!claimed) continue;
    const { data: rep } = await admin.from("autospy_reports").select("report, oem").eq("id", row.report_id).eq("version", row.report_version).maybeSingle();
    const [{ data: ents }, { data: wl }, { data: member }, { data: ctl }] = await Promise.all([
      admin.from("autospy_entitlements").select("*").eq("tenant_id", row.tenant_id).eq("rooftop_id", row.rooftop_id),
      admin.from("autospy_watchlists").select("status, settings").eq("tenant_id", row.tenant_id).eq("rooftop_id", row.rooftop_id).eq("oem", rep?.oem ?? "").maybeSingle(),
      admin.from("tenant_members").select("role").eq("tenant_id", row.tenant_id).eq("user_id", row.recipient_user_id).maybeSingle(),
      admin.from("autospy_release_controls").select("scope, enabled").in("scope", ["global", `tenant:${row.tenant_id}`]),
    ]);
    const releaseOn = (ctl ?? []).some((c) => c.scope === "global" && c.enabled) && !(ctl ?? []).some((c) => c.scope !== "global" && c.enabled === false);
    const access = decideAccess({
      now, releaseEnabled: releaseOn, tenantId: row.tenant_id, rooftopId: row.rooftop_id, tenantRooftopIds: [row.rooftop_id], memberRole: (member?.role as string) ?? null,
      entitlements: (ents ?? []).filter((e) => e.oem === rep?.oem).map((e) => ({ tenantId: e.tenant_id, rooftopId: e.rooftop_id, oem: e.oem, plan: e.plan, status: e.status, paidThrough: e.paid_through, cancelAtPeriodEnd: e.cancel_at_period_end, source: e.source }) as EntitlementRecord),
    });
    const settings: MonitoringSettings = { ...DEFAULT_SETTINGS, ...((wl?.settings ?? {}) as Partial<MonitoringSettings>) };
    const verdict = deliveryVerdict({
      access, watchlistActive: wl?.status === "active", settings, recipientUserId: row.recipient_user_id, recipientIsMember: !!member,
      recipientRole: (member?.role as string) ?? null, channel: row.channel, attempts: row.attempts,
    });
    if (!verdict.send) {
      await admin.from("autospy_outbox").update({ status: "suppressed", last_error: verdict.reason }).eq("id", row.id);
      suppressed++;
      continue;
    }
    try {
      if (row.channel === "email") {
        const { data: user } = await admin.auth.admin.getUserById(row.recipient_user_id);
        const to = user?.user?.email;
        const key = Deno.env.get("RESEND_API_KEY");
        if (!rep || !to || !key) throw new Error(!rep ? "report_missing" : !to ? "recipient_email_missing" : "sender_not_configured");
        const report = rep.report as MorningReport & { allClear?: boolean };
        const { data: names } = await admin.from("autospy_directory").select("id, name").in("id", report.selectedDealerIds);
        const nameOf = (id: string) => (names ?? []).find((n) => n.id === id)?.name ?? "Selected dealer";
        const { subject, text } = digestText(report, nameOf);
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": row.idempotency_key },
          body: JSON.stringify({ from: Deno.env.get("AUTOSPY_DIGEST_FROM") || "AutoLabels <reports@autolabels.io>", to, subject, text }),
        });
        if (!res.ok) throw new Error(`sender_${res.status}`);
      }
      await admin.from("autospy_outbox").update({ status: "sent", sent_at: new Date().toISOString(), last_error: null }).eq("id", row.id);
      sent++;
    } catch (e) {
      const msg = (e as Error).message.slice(0, 120);
      await admin.from("autospy_outbox").update({ status: row.attempts + 1 >= 3 ? "failed" : "queued", last_error: msg }).eq("id", row.id);
      failed++;
    }
  }
  return json(200, { sent, suppressed, failed });
}
