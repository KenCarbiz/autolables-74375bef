-- DRAFT, not applied. APPLY BEFORE deploying the record-engagement change in the same PR.
-- The Data-Verified Report emits 14 verification_* events that were in neither the function's
-- allow-list nor this CHECK, so none has ever been stored. This extends the CHECK with exactly those
-- 14 names, keeping every type the 20260705120000 constraint allows.
-- Order matters: if the function is deployed first, a verification event reaches the insert, the CHECK
-- refuses it, and the whole batch answers 503 and is resent.
ALTER TABLE public.customer_engagement_events
  DROP CONSTRAINT IF EXISTS customer_engagement_events_event_type_check;

ALTER TABLE public.customer_engagement_events
  ADD CONSTRAINT customer_engagement_events_event_type_check CHECK (event_type IN (
    'passport_opened','window_sticker_scanned','public_listing_opened','packet_opened',
    'document_opened','document_downloaded','document_printed','photo_viewed','video_played',
    'cta_clicked','lead_form_opened','lead_submitted','share_clicked','call_clicked',
    'text_clicked','directions_clicked','finance_clicked','trade_clicked','scroll_depth',
    'time_on_page','engagement_ping',
    'customer_passport_opened','customer_passport_closed','customer_passport_reserve_clicked',
    'customer_passport_trade_clicked','customer_passport_call_clicked','customer_passport_contact_clicked',
    'verification_report_viewed', 'verification_exception_viewed', 'verification_evidence_opened',
    'verification_source_viewed', 'verification_contact_clicked', 'verification_pdf_downloaded',
    'verification_report_shared', 'verification_report_printed', 'verification_methodology_opened',
    'verification_traceability_opened', 'verification_report_verified', 'verification_official_source_opened',
    'verification_bubble_opened', 'verification_bubble_action_clicked'
  ));
