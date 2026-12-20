-- PROPOSED, not applied. Role check on lifecycle marker events.
--
-- document_lifecycle_events has one FOR ALL policy: any accepted member of the
-- tenant may insert, update or delete any event. Two events are decisions,
-- not notes:
--   get_ready_authorized        the Get Ready Command's one-shot dispatch marker
--                               (deleting it re-opens a dispatch that re-sends
--                               every work order and vendor email);
--   lot_addendum_batch_printed  the lot addendum batch receipt.
-- This trigger lets only the roles the app grants those actions write them
-- (the server mirror of canDispatchGetReady and can_print, which are the same
-- eight roles), requires actor_id to be the caller, and makes the two events
-- append-only for clients. Service-role writers (auth.uid() is null) and
-- platform admins pass. Every other event type is untouched.
-- Rollback: 20261217120000_lifecycle_marker_event_guard.rollback.sql.

CREATE OR REPLACE FUNCTION public.lifecycle_marker_event_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_row public.document_lifecycle_events%ROWTYPE;
BEGIN
  v_row := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  IF TG_OP = 'UPDATE' AND OLD.event_type IN ('get_ready_authorized', 'lot_addendum_batch_printed') THEN
    v_row := OLD;
  END IF;
  IF v_row.event_type NOT IN ('get_ready_authorized', 'lot_addendum_batch_printed') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF v_uid IS NULL OR public.has_role(v_uid, 'admin'::public.app_role) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'lifecycle_marker_append_only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.tenant_role_in(NEW.tenant_id, ARRAY['owner','general_manager','gsm','admin','manager',
      'sales_manager','used_car_manager','inventory_manager']) THEN
    RAISE EXCEPTION 'lifecycle_marker_not_permitted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.actor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'lifecycle_marker_actor_mismatch' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lifecycle_marker_event_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_lifecycle_marker_event_guard ON public.document_lifecycle_events;
CREATE TRIGGER trg_lifecycle_marker_event_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.document_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION public.lifecycle_marker_event_guard();
