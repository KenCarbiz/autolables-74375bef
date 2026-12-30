-- NOT APPLIED. Creates one read-only function and changes no table or data.
--
-- integrity_evidence_counts returns aggregates only (counts, a sum, latest times and the event type
-- and surface names they are grouped by) for one tenant, optionally one store, over [_since, _until).
-- Read by the integrity-evidence edge function; service_role only.
--
--   _section 'events': customer_engagement_events by occurred_at. Staff, preview and Global Privacy
--     Control views are never stored, so there is nothing to subtract for them. The one row written by
--     send-passport-document-deliveries (a server delivery, not a shopper) is left out. Session ids
--     the server made up for an event that sent none ('srv_...') are not counted as visits.
--   _section 'dwell': passport_engagement rows last updated in the window. It has no store column, so
--     a store is matched through the listing slug; rows matching no listing are counted apart.

CREATE OR REPLACE FUNCTION public.integrity_evidence_counts(
  _section text, _tenant uuid, _store text, _since timestamptz, _until timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  result jsonb;
BEGIN
  IF _tenant IS NULL OR _since IS NULL OR _until IS NULL THEN
    RAISE EXCEPTION 'tenant and window are required';
  END IF;

  IF _section = 'events' THEN
    WITH scoped AS (
      SELECT event_type, surface, session_id, occurred_at, referrer
        FROM public.customer_engagement_events
       WHERE tenant_id = _tenant::text
         AND (_store IS NULL OR store_id = _store)
         AND occurred_at >= _since AND occurred_at < _until
         AND NOT (session_id LIKE 'delivery\_%' AND metadata ? 'delivery_outbox_id')
    )
    SELECT jsonb_build_object(
      'total', count(*),
      'by_type', coalesce((SELECT jsonb_object_agg(event_type, n)
                             FROM (SELECT event_type, count(*) AS n FROM scoped GROUP BY event_type) t), '{}'::jsonb),
      'by_surface', coalesce((SELECT jsonb_object_agg(surface, n)
                                FROM (SELECT surface, count(*) AS n FROM scoped GROUP BY surface) s), '{}'::jsonb),
      'sessions', count(DISTINCT session_id) FILTER (WHERE session_id NOT LIKE 'srv\_%'),
      'last_event_at', max(occurred_at),
      'autofilm_referred', count(*) FILTER (WHERE referrer ~* '^https://([a-z0-9-]+\.)*autofilm\.io(/|$)')
    ) INTO result FROM scoped;

  ELSIF _section = 'dwell' THEN
    WITH scoped AS (
      SELECT p.session_id, p.seconds, p.last_at,
             EXISTS (SELECT 1 FROM public.vehicle_listings l
                      WHERE l.tenant_id = p.tenant_id AND l.slug = p.slug AND l.store_id IS NOT NULL) AS attributed,
             (_store IS NULL OR EXISTS (SELECT 1 FROM public.vehicle_listings l
                      WHERE l.tenant_id = p.tenant_id AND l.slug = p.slug AND l.store_id::text = _store)) AS in_scope
        FROM public.passport_engagement p
       WHERE p.tenant_id = _tenant
         AND p.last_at >= _since AND p.last_at < _until
    )
    SELECT jsonb_build_object(
      'sessions', count(DISTINCT session_id) FILTER (WHERE in_scope),
      'seconds', coalesce(sum(seconds) FILTER (WHERE in_scope), 0),
      'last_at', max(last_at) FILTER (WHERE in_scope),
      'unattributed', count(*) FILTER (WHERE NOT attributed)
    ) INTO result FROM scoped;

  ELSE
    RAISE EXCEPTION 'unknown section';
  END IF;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.integrity_evidence_counts(text, uuid, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integrity_evidence_counts(text, uuid, text, timestamptz, timestamptz) TO service_role;
