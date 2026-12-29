-- Rollback for 20261220120000_getready_notification_deliveries.sql. Roll back
-- notify-getready first: the per-recipient version refuses to send without
-- these functions. Dropping the table discards the delivery history; export it
-- first if it is needed.
DROP FUNCTION IF EXISTS public.getready_delivery_finish(uuid, boolean, integer, text);
DROP FUNCTION IF EXISTS public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid);
DROP TABLE IF EXISTS public.getready_notification_deliveries;
DROP FUNCTION IF EXISTS public.getready_delivery_transition_guard();
