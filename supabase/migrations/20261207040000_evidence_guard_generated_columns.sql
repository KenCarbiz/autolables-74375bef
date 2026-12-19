-- Evidence append-only guard ignores generated columns (AutoLabels handoff
-- V2, Phase E).
--
-- In a BEFORE UPDATE trigger PostgreSQL has not computed generated columns
-- yet, so NEW.is_verified on install_proofs reads NULL while OLD holds the
-- stored value. evidence_append_only_guard (20261206230000) compared the
-- whole row and refused every update of an install proof, including the
-- episode link written by vehicle_instance_isolation_backfill. The staging
-- regression on Dec 6 caught it; the scratch fixture had declared
-- is_verified as a plain column, which is why the suite passed.
--
-- The generated value is derived from columns the guard still compares, so
-- leaving it out weakens nothing. Idempotent: CREATE OR REPLACE only.
-- Rollback: re-run the function from 20261206230000.

DO $$
BEGIN
  IF to_regclass('public.evidence_integrity_tables') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206230000_evidence_integrity.sql first';
  END IF;
END $$;

-- SECURITY INVOKER on purpose: current_user must be the caller, so a
-- retention delete is honoured only inside evidence_retention_purge.
CREATE OR REPLACE FUNCTION public.evidence_append_only_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.evidence_integrity_tables;
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb;
  c text;
  v_generated text[];
BEGIN
  r := public._evidence_table_config(TG_TABLE_NAME);
  IF TG_OP = 'DELETE' THEN
    IF coalesce(current_setting('evidence.retention_purge', true), '') = 'on'
       AND current_user NOT IN ('anon', 'authenticated', 'sandbox_exec')
       AND NOT public.evidence_row_on_hold(nullif(v_old->>r.tenant_column, '')::uuid,
                                           CASE WHEN r.vin_column IS NULL THEN NULL ELSE v_old->>r.vin_column END) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'evidence_append_only: % records cannot be deleted', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Generated columns are not computed yet in a BEFORE trigger, so NEW
  -- carries NULL for them; they derive from columns compared below anyway.
  SELECT coalesce(array_agg(attname::text), '{}') INTO v_generated
    FROM pg_attribute WHERE attrelid = TG_RELID AND attgenerated <> '' AND NOT attisdropped;
  v_old := v_old - v_generated;
  v_new := to_jsonb(NEW) - v_generated;
  FOREACH c IN ARRAY r.nullable_fk_columns LOOP
    IF (v_new->c) IS DISTINCT FROM (v_old->c) AND v_new->>c IS NOT NULL THEN
      RAISE EXCEPTION 'evidence_append_only: %.% can only be cleared', TG_TABLE_NAME, c
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  FOREACH c IN ARRAY r.set_once_columns LOOP
    IF (v_new->c) IS DISTINCT FROM (v_old->c) AND v_old->>c IS NOT NULL THEN
      RAISE EXCEPTION 'evidence_append_only: %.% is already set', TG_TABLE_NAME, c
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  IF (v_new - r.mutable_columns - r.nullable_fk_columns - r.set_once_columns
            - ARRAY['vehicle_instance_id', 'vehicle_instance_link'])
     IS DISTINCT FROM
     (v_old - r.mutable_columns - r.nullable_fk_columns - r.set_once_columns
            - ARRAY['vehicle_instance_id', 'vehicle_instance_link']) THEN
    RAISE EXCEPTION 'evidence_append_only: % records cannot be changed', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

NOTIFY pgrst, 'reload schema';
