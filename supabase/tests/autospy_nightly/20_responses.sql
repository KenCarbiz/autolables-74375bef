\set ON_ERROR_STOP 1
BEGIN;
SELECT pg_temp.nightly_setup();
DO $$
DECLARE p uuid; w uuid; d uuid; repeated_d uuid; began boolean; request bigint; payload jsonb; summaries jsonb; response_content text;
 selected_ids text[]; expected text; before_count bigint; i integer; response_status integer; response_timeout boolean; response_error text;
BEGIN
 FOR i IN 1..24 LOOP
  p:=pg_temp.nightly_plan(200+i); SELECT watchlist_id,dealer_ids INTO w,selected_ids FROM public.autospy_v2_nightly_plan_candidate WHERE id=p;
  PERFORM pg_temp.nightly_enable(p); d:=public.autospy_v2_nightly_dispatch_candidate(p);
  SELECT request_id INTO request FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d;
  IF i NOT IN (7,13) THEN
   began:=public.autospy_v2_begin_dispatch_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
   PERFORM pg_temp.nightly_ok(began,'synthetic response case begins once');
  END IF;
  SELECT jsonb_object_agg(x,jsonb_build_object('status','fresh','reason',NULL,'persisted',true,'rows',1,'events',0))
   INTO summaries FROM unnest(selected_ids) x;
  payload:=jsonb_build_object('watchlistId',w,'dispatchId',d,'schemaVersion','autospy/2-collection',
   'selected',5,'claimed',5,'summaries',summaries,'expenseEvidence','reserved_not_reconciled');
  expected:='succeeded'; response_status:=200; response_timeout:=false; response_error:=NULL;
  CASE i
   WHEN 1 THEN NULL;
   WHEN 2 THEN payload:=jsonb_set(payload,ARRAY['summaries',selected_ids[1],'status'],'"baseline_pending"'); expected:='baseline_pending';
   WHEN 3 THEN payload:=jsonb_set(payload,ARRAY['summaries',selected_ids[1]],jsonb_build_object('status','failed','reason','SYNTHETIC_RESPONSE_SECRET_NOT_FOR_AUDIT','persisted',false,'rows',0,'events',0)); expected:='partial';
   WHEN 4 THEN SELECT jsonb_object_agg(x,jsonb_build_object('status','failed','reason','not_collected','persisted',false,'rows',0,'events',0)) INTO summaries FROM unnest(selected_ids) x;
    payload:=jsonb_set(payload,'{summaries}',summaries); expected:='failed';
   WHEN 5 THEN payload:=jsonb_set(jsonb_set(payload,'{claimed}','0'),'{summaries}','{}'); expected:='no_claims';
   WHEN 6 THEN payload:=jsonb_set(jsonb_set(payload,'{claimed}','2'),'{summaries}',jsonb_build_object(selected_ids[1],summaries->selected_ids[1],selected_ids[2],summaries->selected_ids[2])); expected:='partial';
   WHEN 7 THEN response_status:=401; payload:=jsonb_build_object('error','SYNTHETIC_RESPONSE_SECRET_NOT_FOR_AUDIT'); expected:='rejected';
   WHEN 8 THEN payload:='{"skipped":"v2_not_authorized_or_configured"}'; expected:='blocked';
   WHEN 9 THEN payload:=jsonb_set(payload,'{watchlistId}',to_jsonb(gen_random_uuid()::text)); expected:='unknown';
   WHEN 10 THEN expected:='unknown';
   WHEN 11 THEN response_timeout:=true; response_error:='SYNTHETIC_RESPONSE_SECRET_NOT_FOR_AUDIT'; expected:='unknown';
   WHEN 12 THEN expected:='unknown';
   WHEN 13 THEN expected:='unknown'; -- A 200 without the required begin receipt is not certified execution.
   WHEN 14 THEN payload:=jsonb_set(payload,'{dispatchId}',to_jsonb(gen_random_uuid()::text)); expected:='unknown';
   WHEN 15 THEN payload:=jsonb_set(payload,ARRAY['summaries',selected_ids[1],'persisted'],'"true"'); expected:='unknown';
   WHEN 16 THEN expected:='unknown';
   WHEN 17 THEN response_status:=503; expected:='unknown';
   WHEN 18 THEN payload:=jsonb_set(payload,'{selected}','6'); expected:='unknown';
   WHEN 19 THEN payload:='{"skipped":"provider_not_configured"}'; expected:='blocked';
   WHEN 20 THEN payload:='{"skipped":"license_unavailable"}'; expected:='blocked';
   WHEN 21 THEN response_status:=409; expected:='rejected';
   WHEN 22 THEN payload:=payload||jsonb_build_object('morningReport',jsonb_build_object('state','published',
    'reportId',gen_random_uuid(),'publishedAt',clock_timestamp(),'expiresAt',clock_timestamp()+interval '1 hour','notificationsHeld',1));
   WHEN 23 THEN payload:=payload||'{"morningReport":{"state":"unavailable"}}'::jsonb;
   WHEN 24 THEN payload:=jsonb_set(jsonb_set(payload,'{claimed}','0'),'{summaries}','{}')||
    '{"morningReport":{"state":"replayed","notificationsHeld":1}}'::jsonb; expected:='no_claims';
  END CASE;
  response_content:=CASE WHEN i=10 THEN '{malformed JSON' WHEN i=16 THEN repeat('x',65537) ELSE payload::text END;
  IF i=12 THEN
   UPDATE public.autospy_v2_nightly_dispatch_candidate SET queued_at=clock_timestamp()-interval '10 minutes',
    queue_deadline=clock_timestamp()-interval '9 minutes',response_deadline=clock_timestamp()-interval '1 minute' WHERE id=d;
  ELSE
   INSERT INTO net._http_response(id,status_code,content,timed_out,error_msg) VALUES(request,response_status,response_content,response_timeout,response_error);
  END IF;
  PERFORM public.autospy_v2_nightly_reconcile_candidate(p);
  PERFORM pg_temp.nightly_ok((SELECT state=expected FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),
   'HTTP/contract case '||i||' records '||expected||', not cron queue success');
  PERFORM pg_temp.nightly_ok((SELECT to_jsonb(x)::text NOT LIKE '%SYNTHETIC_RESPONSE_SECRET_NOT_FOR_AUDIT%' FROM public.autospy_v2_nightly_dispatch_candidate x WHERE id=d),
   'raw response and transport details never enter durable receipt');
  IF i>=22 THEN
   PERFORM pg_temp.nightly_ok((SELECT NOT(outcome ? 'morningReport') AND NOT(outcome ? 'notificationsHeld')
    FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),
    'publication status remains separate from collection outcome and never implies notification delivery');
  END IF;
  before_count:=(SELECT count(*) FROM net.synthetic_requests);
  repeated_d:=public.autospy_v2_nightly_dispatch_candidate(p);
  PERFORM pg_temp.nightly_ok(repeated_d=d AND (SELECT count(*) FROM net.synthetic_requests)=before_count,
   'terminal or unknown outcome does not trigger a same-day request');
  IF i=12 THEN
   PERFORM pg_temp.nightly_ok(NOT public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),
    'missing-response execution deadline suppresses later provider pages');
   INSERT INTO net._http_response(id,status_code,content,timed_out) VALUES(request,200,payload::text,false);
   PERFORM public.autospy_v2_nightly_reconcile_candidate(p);
   PERFORM pg_temp.nightly_ok((SELECT state='succeeded' AND response_observed_at IS NOT NULL FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),
    'late bound response resolves unknown without another request');
  END IF;
  DELETE FROM net._http_response WHERE id=request;
  PERFORM public.autospy_v2_nightly_reconcile_candidate(p);
  PERFORM pg_temp.nightly_ok((SELECT response_observed_at IS NOT NULL FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),
   'interpreted outcome survives temporary pg_net response deletion');
  PERFORM pg_temp.nightly_stop(p);
 END LOOP;
END $$;
ROLLBACK;
