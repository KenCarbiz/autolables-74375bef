-- 1. Title upload: only a title-upload link may attach or replace title documents.
CREATE OR REPLACE FUNCTION public.attach_title_document(_token text, _doc_type text, _path text, _filename text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r public.dept_signoff_tokens%ROWTYPE;
  v_prefix text;
BEGIN
  IF _doc_type NOT IN ('title_front','title_back','mco_front','mco_back') THEN RETURN jsonb_build_object('ok',false,'reason','invalid_doc_type'); END IF;
  SELECT * INTO r FROM public.dept_signoff_tokens WHERE token = _token LIMIT 1;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','not_found'); END IF;
  IF r.purpose IS DISTINCT FROM 'title_upload' THEN RETURN jsonb_build_object('ok',false,'reason','not_found'); END IF;
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('ok',false,'reason','used_or_revoked'); END IF;
  IF r.expires_at <= now() THEN RETURN jsonb_build_object('ok',false,'reason','expired'); END IF;
  v_prefix := r.tenant_id::text || '/' || r.vin || '/';
  IF _path IS NULL OR length(_path) > 400 OR length(_path) <= length(v_prefix)
     OR left(_path, length(v_prefix)) <> v_prefix
     OR position('..' in _path) > 0
     OR position('/' in substr(_path, length(v_prefix) + 1)) > 0 THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_path');
  END IF;
  DELETE FROM public.vehicle_documents WHERE tenant_id = r.tenant_id AND vin = r.vin AND doc_type = _doc_type;
  INSERT INTO public.vehicle_documents (tenant_id, vehicle_listing_id, vin, doc_type, url, filename, customer_facing, uploaded_via)
  VALUES (r.tenant_id, r.vehicle_listing_id, r.vin, _doc_type, _path, left(_filename, 200), false, 'qr');
  RETURN jsonb_build_object('ok',true,'doc_type',_doc_type);
END; $function$;

-- 2. Suspended dealerships: members no longer read or write the dealership profile.
DROP POLICY IF EXISTS "Members read profile" ON public.onboarding_profiles;
CREATE POLICY "Members read profile"
  ON public.onboarding_profiles FOR SELECT TO authenticated
  USING (
    tenant_id IN (
      SELECT tm.tenant_id
        FROM public.tenant_members tm
        JOIN public.tenants t ON t.id = tm.tenant_id
       WHERE tm.user_id = (SELECT auth.uid())
         AND tm.accepted_at IS NOT NULL
         AND t.is_active IS NOT FALSE
    )
  );

DROP POLICY IF EXISTS "Admins write profile" ON public.onboarding_profiles;
CREATE POLICY "Admins write profile"
  ON public.onboarding_profiles FOR ALL TO authenticated
  USING (
    tenant_id IN (
      SELECT tm.tenant_id
        FROM public.tenant_members tm
        JOIN public.tenants t ON t.id = tm.tenant_id
       WHERE tm.user_id = (SELECT auth.uid())
         AND tm.role = ANY (ARRAY['owner'::text, 'admin'::text])
         AND tm.accepted_at IS NOT NULL
         AND t.is_active IS NOT FALSE
    )
  )
  WITH CHECK (
    tenant_id IN (
      SELECT tm.tenant_id
        FROM public.tenant_members tm
        JOIN public.tenants t ON t.id = tm.tenant_id
       WHERE tm.user_id = (SELECT auth.uid())
         AND tm.role = ANY (ARRAY['owner'::text, 'admin'::text])
         AND tm.accepted_at IS NOT NULL
         AND t.is_active IS NOT FALSE
    )
  );

-- 3. Document warnings: clearing one needs review authority; reviewer is stamped server-side.
CREATE OR REPLACE FUNCTION public.guard_stale_flag_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  NEW.tenant_id := OLD.tenant_id;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      public.tenant_role_in(OLD.tenant_id, ARRAY['owner','admin','general_manager','gsm','manager','sales_manager','used_car_manager','inventory_manager','office','finance','compliance'])
      OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'manager authority required to review a document flag' USING ERRCODE = '42501';
    END IF;
    NEW.reviewed_by := (SELECT auth.uid());
    NEW.reviewed_at := now();
  ELSE
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
  END IF;
  RETURN NEW;
END; $function$;
REVOKE EXECUTE ON FUNCTION public.guard_stale_flag_review() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_stale_flag_review ON public.stale_document_flags;
CREATE TRIGGER trg_guard_stale_flag_review
  BEFORE UPDATE ON public.stale_document_flags
  FOR EACH ROW EXECUTE FUNCTION public.guard_stale_flag_review();

-- 4. Automation rules: members read, owners and managers change.
DROP POLICY IF EXISTS automation_settings_tenant_rw ON public.dealer_automation_settings;
DROP POLICY IF EXISTS automation_settings_member_read ON public.dealer_automation_settings;
DROP POLICY IF EXISTS automation_settings_manager_insert ON public.dealer_automation_settings;
DROP POLICY IF EXISTS automation_settings_manager_update ON public.dealer_automation_settings;
DROP POLICY IF EXISTS automation_settings_manager_delete ON public.dealer_automation_settings;

CREATE POLICY automation_settings_member_read
  ON public.dealer_automation_settings FOR SELECT TO authenticated
  USING (
    tenant_id IN (
      SELECT tm.tenant_id FROM public.tenant_members tm
       WHERE tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL
    )
  );
CREATE POLICY automation_settings_manager_insert
  ON public.dealer_automation_settings FOR INSERT TO authenticated
  WITH CHECK (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager']));
CREATE POLICY automation_settings_manager_update
  ON public.dealer_automation_settings FOR UPDATE TO authenticated
  USING (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager']))
  WITH CHECK (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager']));
CREATE POLICY automation_settings_manager_delete
  ON public.dealer_automation_settings FOR DELETE TO authenticated
  USING (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager']));

-- 5. Signing timeline: the customer link records only customer steps.
CREATE OR REPLACE FUNCTION public.record_addendum_event(_signing_token uuid, _event text, _channel text DEFAULT NULL::text, _details jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _id uuid; _status text; _signed_at timestamptz; _new text; _safe jsonb;
BEGIN
  IF _event IS NULL OR _event NOT IN ('customer_opened','reviewing','initials_added','customer_signed') THEN RETURN; END IF;

  SELECT id, status, customer_signed_at INTO _id, _status, _signed_at
    FROM public.addendums WHERE signing_token = _signing_token LIMIT 1;
  IF _id IS NULL THEN RETURN; END IF;

  IF _event = 'customer_signed' AND _status IS DISTINCT FROM 'signed' AND _signed_at IS NULL THEN RETURN; END IF;

  _safe := COALESCE(_details, '{}'::jsonb);
  IF jsonb_typeof(_safe) <> 'object' OR pg_column_size(_safe) > 4096 THEN _safe := '{}'::jsonb; END IF;

  INSERT INTO public.addendum_events (addendum_id, signing_token, event, channel, actor, details)
  VALUES (_id, _signing_token, _event, left(_channel, 40), 'customer', _safe);

  _new := CASE _event WHEN 'customer_opened' THEN 'customer_opened'
                      WHEN 'reviewing' THEN 'customer_opened'
                      WHEN 'customer_signed' THEN 'partially_signed' ELSE NULL END;

  IF _new IS NOT NULL THEN
    PERFORM set_config('app.allow_lifecycle_update', 'on', true);
    UPDATE public.addendums SET lifecycle_status = _new
     WHERE id = _id AND lifecycle_status NOT IN ('partially_signed','fully_executed','archived')
       AND lifecycle_status <> _new;
  END IF;
END; $function$;

-- 6. Usage records: quantities must be positive.
ALTER TABLE public.autolabels_usage_events
  DROP CONSTRAINT IF EXISTS autolabels_usage_events_quantity_positive;
ALTER TABLE public.autolabels_usage_events
  ADD CONSTRAINT autolabels_usage_events_quantity_positive CHECK (quantity > 0);

-- 7. Platform administrator: no role is granted from a sign-up email address.
DROP TRIGGER IF EXISTS bootstrap_super_admin ON auth.users;
CREATE OR REPLACE FUNCTION public.bootstrap_super_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN NEW;
END;
$function$;

-- 8. Vehicle descriptions: a signed-in caller always needs approval authority.
CREATE OR REPLACE FUNCTION public.archive_description_case(p_case_id uuid, p_reason text DEFAULT NULL::text, p_system boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_tenant uuid; v_vin text; v_uid uuid := (SELECT auth.uid());
BEGIN
  SELECT tenant_id, vin INTO v_tenant, v_vin FROM public.description_cases WHERE id = p_case_id;
  IF v_tenant IS NULL THEN RETURN false; END IF;

  IF v_uid IS NOT NULL AND NOT public.has_description_authority(v_tenant, 'approve') THEN
    RETURN false;
  END IF;

  UPDATE public.description_cases
     SET status='ARCHIVED', archived_at = now(), publication_eligibility='blocked',
         open_exception_count = 0, lock_version = lock_version + 1, updated_at = now()
   WHERE id = p_case_id;
  UPDATE public.description_exceptions
     SET status='dismissed', resolution = COALESCE(p_reason,'vehicle archived'), resolved_at = now()
   WHERE description_case_id = p_case_id AND status IN ('open','in_progress');
  UPDATE public.description_jobs SET status='cancelled', updated_at = now()
   WHERE description_case_id = p_case_id AND status IN ('queued','running');

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('description_archived','description_case', p_case_id::text, v_tenant::text, v_uid,
          jsonb_build_object('vin', v_vin, 'reason', p_reason, 'system', v_uid IS NULL));
  RETURN true;
END $function$;

-- 9. Installer invoices: marking paid needs office or manager authority.
CREATE OR REPLACE FUNCTION public.guard_invoice_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE v_touch boolean;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    v_touch := NEW.status = 'paid' OR NEW.paid_at IS NOT NULL;
  ELSE
    NEW.tenant_id := OLD.tenant_id;
    v_touch := NEW.status IS DISTINCT FROM OLD.status
            OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
            OR (OLD.status = 'paid' AND NEW.total IS DISTINCT FROM OLD.total);
  END IF;
  IF v_touch THEN
    IF NOT (
      public.tenant_role_in(NEW.tenant_id, ARRAY['owner','admin','general_manager','gsm','manager','service_manager','office','office_manager','finance','finance_manager','controller'])
      OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'office or manager authority required to change invoice payment status' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'paid' THEN
      IF TG_OP = 'UPDATE' AND OLD.status = 'paid' THEN
        NEW.paid_at := OLD.paid_at;
      ELSE
        NEW.paid_at := now();
      END IF;
    ELSE
      NEW.paid_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END; $function$;
REVOKE EXECUTE ON FUNCTION public.guard_invoice_payment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_invoice_payment ON public.get_ready_invoices;
CREATE TRIGGER trg_guard_invoice_payment
  BEFORE INSERT OR UPDATE ON public.get_ready_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_payment();

-- 10. Email recipient list: members read, owners, managers and office change.
DROP POLICY IF EXISTS "tenant members insert email_recipients" ON public.email_recipients;
DROP POLICY IF EXISTS "tenant members update email_recipients" ON public.email_recipients;
DROP POLICY IF EXISTS "tenant members delete email_recipients" ON public.email_recipients;
DROP POLICY IF EXISTS "managers insert email_recipients" ON public.email_recipients;
DROP POLICY IF EXISTS "managers update email_recipients" ON public.email_recipients;
DROP POLICY IF EXISTS "managers delete email_recipients" ON public.email_recipients;

CREATE POLICY "managers insert email_recipients"
  ON public.email_recipients FOR INSERT TO authenticated
  WITH CHECK (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager','office','office_manager','finance','finance_manager']));
CREATE POLICY "managers update email_recipients"
  ON public.email_recipients FOR UPDATE TO authenticated
  USING (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager','office','office_manager','finance','finance_manager']))
  WITH CHECK (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager','office','office_manager','finance','finance_manager']));
CREATE POLICY "managers delete email_recipients"
  ON public.email_recipients FOR DELETE TO authenticated
  USING (public.tenant_role_in(tenant_id, ARRAY['owner','admin','general_manager','gsm','manager','office','office_manager','finance','finance_manager']));