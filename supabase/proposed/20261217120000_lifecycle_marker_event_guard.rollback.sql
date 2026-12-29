-- Rollback for 20261217120000_lifecycle_marker_event_guard.sql.
DROP TRIGGER IF EXISTS trg_lifecycle_marker_event_guard ON public.document_lifecycle_events;
DROP FUNCTION IF EXISTS public.lifecycle_marker_event_guard();
