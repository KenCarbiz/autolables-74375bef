// Scratch-only helpers for the fixtures that drive the real collector against
// supabase/proposed/autospy_v2_syndication_economics.sql. They record the
// owner-side evidence a production run needs (certified contract rate,
// verified licensing terms, verified rooftop identifiers) with synthetic values.
type Quote = (s: unknown) => string;
type Arr = (v: unknown[]) => string;
type Sql = (statement: string, service?: boolean) => Promise<string>;

export const FIXTURE_PAGE_MICROUSD = 1_000_000;

export function certifiedRate(contractRef: string, validUntil: string, approvedAt: string, microusd = FIXTURE_PAGE_MICROUSD) {
  return { contractRef, path: "/v2/dealerships/inventory", microusd, validUntil, evidenceRef: "synthetic-rate-only",
    basis: "contract" as const, approvedBy: "fixture-owner", approvedAt };
}

export async function recordOwnerEvidence(sql: Sql, q: Quote, contract: string, until: string): Promise<void> {
  await sql("UPDATE public.autospy_v2_license SET cross_tenant_reuse='permitted',terms_evidence_ref='synthetic-terms',terms_verified_by='fixture-owner',terms_verified_at=now()-interval '1 minute' WHERE provider='marketcheck';" +
    "INSERT INTO public.autospy_v2_contract_rate VALUES (" + [q(contract), q("dealer_inventory_syndication"), q("/v2/dealerships/inventory"),
      String(FIXTURE_PAGE_MICROUSD), "1500", "10", q("contract"), q("synthetic-rate-only"), q("fixture-owner"), "now()-interval '1 day'",
      "now()-interval '1 day'", q(until) + "::timestamptz", "NULL"].join(",") + ") ON CONFLICT DO NOTHING;" +
    // Fixture directory rows are recorded as operator-verified rooftop IDs.
    "CREATE OR REPLACE FUNCTION public.zz_fixture_verified_rooftop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN " +
    "IF NEW.provider_id_type='unverified' THEN NEW.provider_id_type:='mc_rooftop_id'; NEW.provider_id_evidence_ref:='synthetic-mapping'; " +
    "NEW.provider_id_verified_by:='fixture-ops'; NEW.provider_id_verified_at:=now()-interval '1 minute'; END IF; RETURN NEW; END $f$;" +
    "DROP TRIGGER IF EXISTS zz_fixture_verified_rooftop ON public.autospy_directory;" +
    "CREATE TRIGGER zz_fixture_verified_rooftop BEFORE INSERT ON public.autospy_directory FOR EACH ROW EXECUTE FUNCTION public.zz_fixture_verified_rooftop();");
}

// Parameter lists for the proposal's RPCs; raw marks a text (not JSON) result.
export function economicsCall(name: string, a: Record<string, unknown>, q: Quote, arr: Arr): { params: string[]; raw: boolean } | null {
  const num = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) ? String(v) : "NULL";
  switch (name) {
    case "autospy_v2_reserve_syndication_page":
      return { raw: false, params: ["ARRAY[" + (a.p_watchlists as string[]).map(q).join(",") + "]::uuid[]", q(a.p_contract), q(a.p_request) + "::uuid",
        q(a.p_total) + "::bigint", arr(a.p_provider_ids as string[]), q(a.p_claim) + "::uuid", num(a.p_page) + "::integer"] };
    case "autospy_v2_page_dispatched":
      return { raw: false, params: [q(a.p_request) + "::uuid"] };
    case "autospy_v2_page_settle":
      return { raw: true, params: [q(a.p_request) + "::uuid", num(a.p_http_status) + "::integer", num(a.p_num_found) + "::integer", num(a.p_rows) + "::integer"] };
    default:
      return null;
  }
}
