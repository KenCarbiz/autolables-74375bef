// ──────────────────────────────────────────────────────────────────────
// epa-fuel-economy — official EPA fuel economy from fueleconomy.gov (public
// domain; no key required). Matches a listing's year/make/model against the
// EPA vehicle menu with the powertrain-, drivetrain- and engine-aware rules in
// _shared/epaMatch.ts (refusing rather than guessing), and persists the record so the
// customer passport can show a Monroney-style fuel economy panel and the
// Buying Report can use the government annual-fuel-cost figure instead of an
// assumption.
//
// Body: { vin?, tenant_id?, batch?, force? }
// ──────────────────────────────────────────────────────────────────────
import { json, preflight } from "../_shared/http.ts";
import { adminClient, isServiceOrCron } from "../_shared/supabase.ts";
import { epaLookupDue, lookupEpa, verifiedEpaRecord as verifiedRecord, type EpaRecord } from "../_shared/epaLookup.ts";

const validVin = (vin: string) => /^[A-HJ-NPR-Z0-9]{17}$/i.test(vin);

Deno.serve(async (req) => {
  const pf = preflight(req); if (pf) return pf;
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));
  const tenantId: string | null = body.tenant_id || null;

  // ── Auth gate: service-role / cron secret bypasses; otherwise require a
  // signed-in member of the requested tenant (or platform admin).
  if (!isServiceOrCron(req)) {
    const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: ures, error: uerr } = await admin.auth.getUser(auth);
    const userId = ures?.user?.id;
    if (uerr || !userId) return json(401, { error: "authentication required" });
    if (!tenantId) return json(400, { error: "tenant_id required" });
    const { data: isAdmin } = await admin.from("user_roles")
      .select("role").eq("user_id", userId).eq("role", "admin").maybeSingle();
    if (!isAdmin) {
      const { data: membership } = await admin.from("tenant_members")
        .select("tenant_id").eq("user_id", userId).eq("tenant_id", tenantId).maybeSingle();
      if (!membership) return json(403, { error: "not a member of this tenant" });
    }
  }

  // deno-lint-ignore no-explicit-any
  const persist = async (id: string, rec: EpaRecord) =>
    await (admin as any).from("vehicle_listings")
      .update({ epa_economy: rec, epa_checked_at: rec.checkedAt })
      .eq("id", id);

  // Stamp the attempt so an unmatched model isn't retried every sweep. A
  // definite refusal also clears a stored match: the earlier matcher's record
  // for a car the new one will not match is not this car's data. A network
  // failure leaves what is stored.
  // A record a verified matcher (v3 on) wrote is kept: a later refusal is a
  // tie or a gap in the service, not evidence that the stored figure is wrong.
  const refuse = async (id: string, reason: string, stored?: Record<string, unknown> | null) =>
    // deno-lint-ignore no-explicit-any
    await (admin as any).from("vehicle_listings")
      .update(reason === "timeout_or_network" || verifiedRecord(stored)
        ? { epa_checked_at: new Date().toISOString() }
        : { epa_economy: null, epa_checked_at: new Date().toISOString() })
      .eq("id", id);

  if (body.batch) {
    // Batch sweep: all tenants under cron; pinned to one tenant for a JWT
    // caller. EPA data is static per model-year, so a matched car is
    // re-checked every 30 days; a car with no match is retried daily, since
    // a later NeoVIN decode can supply the facts the matcher was missing.
    // Never-checked cars go first so the 400-row page cannot starve them.
    const force = !!body.force;
    let q = admin.from("vehicle_listings")
      .select("id, vin, ymm, trim, mc_attributes, epa_economy, epa_checked_at")
      .order("epa_checked_at", { ascending: true, nullsFirst: true })
      .limit(400);
    if (tenantId) q = q.eq("tenant_id", tenantId);
    const { data: vehicles } = await q;
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    let checked = 0, matched = 0, skipped = 0, errors = 0;
    for (const v of (vehicles || []) as { id: string; vin: string | null; ymm: string | null; trim: string | null; mc_attributes: Record<string, unknown> | null; epa_economy: Record<string, unknown> | null; epa_checked_at: string | null }[]) {
      if (!v.ymm) { skipped++; continue; }
      // A record written by a pre-v3 matcher is re-checked whatever its age.
      if (!force && v.epa_economy && verifiedRecord(v.epa_economy) && v.epa_checked_at && new Date(v.epa_checked_at).getTime() > cutoff) { skipped++; continue; }
      if (!force && !v.epa_economy && !epaLookupDue(v, null)) { skipped++; continue; }
      const r = await lookupEpa({ ymm: v.ymm, trim: v.trim, mc: v.mc_attributes || {} });
      checked++;
      if ("error" in r) {
        errors++;
        await refuse(v.id, r.error, v.epa_economy);
      } else { await persist(v.id, r); matched++; }
      await new Promise((res) => setTimeout(res, 150));
    }
    return json(200, { batch: true, checked, matched, skipped, errors });
  }

  const vin = String(body.vin || "").toUpperCase().trim();
  if (!validVin(vin)) return json(400, { error: "invalid_vin" });
  let lq = admin.from("vehicle_listings").select("id, ymm, trim, mc_attributes, epa_economy").eq("vin", vin);
  if (tenantId) lq = lq.eq("tenant_id", tenantId);
  const { data: listing } = await lq.maybeSingle();
  if (!listing) return json(404, { error: "listing_not_found" });

  const r = await lookupEpa({ ymm: listing.ymm as string | null, trim: (listing.trim as string | null) ?? null, mc: (listing.mc_attributes as Record<string, unknown>) || {} });
  if ("error" in r) { await refuse(listing.id as string, r.error, listing.epa_economy as Record<string, unknown> | null); return json(200, { vin, available: false, error: r.error }); }
  await persist(listing.id as string, r);
  return json(200, { vin, available: true, ...r });
});
