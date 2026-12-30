INSERT INTO public.customer_engagement_events (tenant_id, store_id, session_id, event_type, surface, referrer, metadata, occurred_at) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','v1','passport_opened','vehicle_passport','https://www.autofilm.io','{}','2026-12-10'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','v1','document_opened','document_viewer','https://notautofilm.io','{}','2026-12-11'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s2','v2','passport_opened','vehicle_passport','https://autofilm.io.evil.example','{}','2026-12-12'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','srv_x','share_clicked','vehicle_passport',NULL,'{}','2026-12-09'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','delivery_1','document_downloaded','document_packet',NULL,'{"delivery_outbox_id":"o"}','2026-12-13'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','v9','passport_opened','vehicle_passport',NULL,'{}','2026-11-30'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','v9','passport_opened','vehicle_passport',NULL,'{}','2026-12-20'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','s1','vb','lead_submitted','lead_form','https://autofilm.io','{}','2026-12-10');
INSERT INTO public.vehicle_listings VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','car-1'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s2','car-2'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','s1','car-b');
INSERT INTO public.passport_engagement VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','car-1','d1',10,'2026-12-10'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','car-1','d1',5,'2026-12-11'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','car-2','d2',7,'2026-12-12'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','gone','d3',3,'2026-12-12'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','car-b','db',100,'2026-12-10');

CREATE FUNCTION pg_temp.expect(label text, got jsonb, want jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAILED %: got % want %', label, got, want; END IF;
  RAISE NOTICE 'ok %', label;
END $$;

SET ROLE service_role;
SELECT pg_temp.expect('events, whole tenant',
  public.integrity_evidence_counts('events','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,'2026-12-01','2026-12-20') - 'last_event_at',
  '{"total":4,"by_type":{"passport_opened":2,"document_opened":1,"share_clicked":1},"by_surface":{"vehicle_passport":3,"document_viewer":1},"sessions":2,"autofilm_referred":1}');
SELECT pg_temp.expect('events, one store',
  public.integrity_evidence_counts('events','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s2','2026-12-01','2026-12-20') -> 'total', '1');
SELECT pg_temp.expect('events, empty window',
  public.integrity_evidence_counts('events','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,'2026-10-01','2026-10-02'),
  '{"total":0,"by_type":{},"by_surface":{},"sessions":0,"last_event_at":null,"autofilm_referred":0}');
SELECT pg_temp.expect('dwell, whole tenant',
  public.integrity_evidence_counts('dwell','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,'2026-12-01','2026-12-20') - 'last_at',
  '{"sessions":3,"seconds":25,"unattributed":1}');
SELECT pg_temp.expect('dwell, one store',
  public.integrity_evidence_counts('dwell','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','s1','2026-12-01','2026-12-20') - 'last_at',
  '{"sessions":1,"seconds":15,"unattributed":1}');
RESET ROLE;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_function_privilege(r, 'public.integrity_evidence_counts(text,uuid,text,timestamptz,timestamptz)', 'EXECUTE') THEN
      RAISE EXCEPTION 'FAILED % may execute', r;
    END IF;
    RAISE NOTICE 'ok % may not execute', r;
  END LOOP;
  IF (SELECT provolatile FROM pg_proc WHERE proname = 'integrity_evidence_counts') <> 's' THEN
    RAISE EXCEPTION 'FAILED not STABLE';
  END IF;
  RAISE NOTICE 'ok stable';
END $$;
