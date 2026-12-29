-- PROPOSED FIX, STAGING KIT ONLY. Not a migration: never apply to production without
-- the owner's approval through Lovable.
--
-- An AutoFilm event for a repair order the dealer has not mapped yet is stored as
-- 'unmatched' with no VIN. The production integration_replay_inbox flips every row
-- back to 'received', which breaks integration_inbox_check (vin IS NOT NULL OR status
-- = 'unmatched') for a VIN-less row, so the whole replay fails and the event stays
-- stuck. This version re-resolves the VIN from the dealer's own repair-order mapping
-- first. A row that still has no VIN stays unmatched with outcome
-- 'replay_vin_unresolved' and is not counted; the rest of the batch is replayed.
-- Everything else (authorization, reason, batch cap, scope check, audit) is unchanged.

CREATE OR REPLACE FUNCTION public.integration_replay_inbox(p_tenant uuid, p_ids uuid[], p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_cap integer;
  v_n integer;
BEGIN
  IF NOT (public.vehicle_history_is_manager(p_tenant) OR public.vehicle_history_is_platform_admin() OR public.vehicle_history_is_service()) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 5 THEN RAISE EXCEPTION 'reason_required'; END IF;
  v_cap := (public.vehicle_history_effective_setting(p_tenant, NULL, 'integration.replay_max_batch')->>'value')::integer;
  IF cardinality(p_ids) > v_cap THEN RAISE EXCEPTION 'replay_batch_exceeds_cap: % > %', cardinality(p_ids), v_cap; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_ids) x WHERE NOT EXISTS (
       SELECT 1 FROM public.integration_inbox i WHERE i.id = x AND i.tenant_id = p_tenant AND i.status IN ('dead','unmatched'))) THEN
    RAISE EXCEPTION 'replay_scope_mismatch';
  END IF;

  UPDATE public.integration_inbox i
     SET vin = m.vin,
         envelope = jsonb_set(i.envelope, '{vin}', to_jsonb(m.vin))
    FROM (
      SELECT DISTINCT ON (i2.id) i2.id, vi.vin
        FROM public.integration_inbox i2
        JOIN public.vehicle_external_refs r
          ON r.tenant_id = i2.tenant_id AND r.app = i2.producer
         AND r.external_id = i2.envelope #>> '{payload,ro_key}'
        JOIN public.vehicle_instances vi
          ON vi.id = r.instance_id AND vi.tenant_id = r.tenant_id AND vi.status = 'active'
       WHERE i2.id = ANY (p_ids) AND i2.tenant_id = p_tenant AND i2.vin IS NULL
       ORDER BY i2.id, vi.vin
    ) m
   WHERE i.id = m.id;

  UPDATE public.integration_inbox SET outcome_code = 'replay_vin_unresolved', claimed_until = NULL
   WHERE id = ANY (p_ids) AND tenant_id = p_tenant AND status = 'unmatched' AND vin IS NULL;

  UPDATE public.integration_inbox SET status = 'received', attempts = 0, next_attempt_at = now(), claimed_until = NULL,
         outcome_code = 'replayed'
   WHERE id = ANY (p_ids) AND tenant_id = p_tenant AND status IN ('dead','unmatched') AND vin IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.vehicle_identity_quarantine q SET status = 'resolved', resolution = 'replayed', resolved_by = (SELECT auth.uid()), resolved_at = now()
   WHERE q.inbox_id = ANY (p_ids) AND q.status = 'open'
     AND EXISTS (SELECT 1 FROM public.integration_inbox i WHERE i.id = q.inbox_id AND i.status = 'received');
  PERFORM public.vehicle_history_audit_write(p_tenant, 'integration.replay', 'integration_inbox', array_to_string(p_ids, ','), p_reason,
    NULL, jsonb_build_object('count', v_n,
      'vin_unresolved', (SELECT count(*) FROM public.integration_inbox
                          WHERE id = ANY (p_ids) AND tenant_id = p_tenant AND outcome_code = 'replay_vin_unresolved')));
  RETURN v_n;
END; $function$
;
