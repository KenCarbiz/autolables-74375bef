-- DRAFT, not applied. Makes a resent engagement event a database-level duplicate.
-- record-engagement stamps metadata.ingest_key (tenant, vehicle, session, client event id) on every
-- event that carries an event_id. Without this index the function still checks for the key before
-- inserting; with it, two concurrent sends of the same event cannot both be kept (23505 is settled
-- by the function as a verified duplicate). Events without an event_id are unaffected.
create unique index if not exists customer_engagement_events_ingest_key_uidx
  on public.customer_engagement_events ((metadata ->> 'ingest_key'))
  where metadata ? 'ingest_key';
