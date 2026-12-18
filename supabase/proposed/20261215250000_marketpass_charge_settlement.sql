-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215240000_marketpass_plate_production_authority.
--
-- A recorded provider charge is always settled exactly once against its
-- authorization and the monthly budget:
--  * completion must report exactly the recorded charge (no under- or
--    over-report of money already charged);
--  * a job that ends failed or cancelled while holding a recorded charge
--    (a charged retry cancelled by a deactivation, an owner cancel, a final
--    failure) settles that charge as it releases its reservation;
--  * each settlement is written once to an append-only ledger.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_generation_charge_settlements (
 dispatch_key text PRIMARY KEY REFERENCES public.mp_generation_provider_charges(dispatch_key),
 job_id uuid NOT NULL REFERENCES public.mp_generation_jobs(id),
 cents integer NOT NULL CHECK (cents>=0),
 settled_via text NOT NULL CHECK (settled_via IN ('completion','release')),
 settled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mp_generation_charge_settlements ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_generation_charge_settlements FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.mp_generation_charge_settlements FROM '||r; END IF;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_generation_charge_settlements_immutable ON public.mp_generation_charge_settlements;
CREATE TRIGGER mp_generation_charge_settlements_immutable BEFORE UPDATE OR DELETE ON public.mp_generation_charge_settlements
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_generation_charge_settlements_no_truncate ON public.mp_generation_charge_settlements;
CREATE TRIGGER mp_generation_charge_settlements_no_truncate BEFORE TRUNCATE ON public.mp_generation_charge_settlements
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

-- A dispatch whose provider request was recorded (so it may have been billed)
-- but which ended with no recorded charge: kept for reconciliation, and an
-- Inventory activation blocker until reconciled out of band.
CREATE TABLE IF NOT EXISTS public.mp_generation_unreconciled_dispatches (
 dispatch_key text PRIMARY KEY REFERENCES public.mp_generation_provider_requests(dispatch_key),
 job_id uuid NOT NULL REFERENCES public.mp_generation_jobs(id),
 ended_state text NOT NULL CHECK (ended_state IN ('failed','cancelled')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mp_generation_unreconciled_dispatches ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_generation_unreconciled_dispatches FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.mp_generation_unreconciled_dispatches FROM '||r; END IF;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_generation_unreconciled_immutable ON public.mp_generation_unreconciled_dispatches;
CREATE TRIGGER mp_generation_unreconciled_immutable BEFORE UPDATE OR DELETE ON public.mp_generation_unreconciled_dispatches
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_generation_unreconciled_no_truncate ON public.mp_generation_unreconciled_dispatches;
CREATE TRIGGER mp_generation_unreconciled_no_truncate BEFORE TRUNCATE ON public.mp_generation_unreconciled_dispatches
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_generation_charge_settlement_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c public.mp_generation_provider_charges%ROWTYPE; cap integer;
BEGIN
 IF NEW.state NOT IN ('succeeded','failed','cancelled') OR OLD.state IN ('succeeded','failed','cancelled') THEN RETURN NEW; END IF;
 -- A job that ends without ever being dispatched sent nothing: its job slot
 -- returns to the authorization (its reservation is released by the caller).
 IF coalesce(OLD.dispatch_key,NEW.dispatch_key) IS NULL THEN
  IF NEW.state IN ('failed','cancelled') THEN
   UPDATE public.mp_generation_authorizations SET used_jobs=greatest(used_jobs-1,0) WHERE id=NEW.authorization_id;
  END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO c FROM public.mp_generation_provider_charges WHERE dispatch_key=coalesce(OLD.dispatch_key,NEW.dispatch_key);
 IF NOT FOUND THEN
  IF EXISTS(SELECT 1 FROM public.mp_generation_provider_requests q WHERE q.dispatch_key=coalesce(OLD.dispatch_key,NEW.dispatch_key)) THEN
   IF NEW.state='succeeded' THEN
    RAISE EXCEPTION 'a dispatch with a recorded provider request completes only after its charge is recorded' USING ERRCODE='42501'; END IF;
   INSERT INTO public.mp_generation_unreconciled_dispatches(dispatch_key,job_id,ended_state) VALUES (coalesce(OLD.dispatch_key,NEW.dispatch_key),NEW.id,NEW.state)
    ON CONFLICT DO NOTHING;
   PERFORM public.mp_generation_audit(NEW.id,NEW.authorization_id,'unreconciled-provider-request','system',
    jsonb_build_object('dispatchKey',coalesce(OLD.dispatch_key,NEW.dispatch_key),'state',NEW.state));
  END IF;
  RETURN NEW;
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_generation_charge_settlements s WHERE s.dispatch_key=c.dispatch_key) THEN RETURN NEW; END IF;
 IF NEW.state='succeeded' THEN
  -- The completion has already settled actual_cents; it must be the recorded charge.
  IF NEW.actual_cents IS DISTINCT FROM c.cents THEN
   RAISE EXCEPTION 'completion reports % cents but the recorded provider charge is %',NEW.actual_cents,c.cents USING ERRCODE='42501'; END IF;
  INSERT INTO public.mp_generation_charge_settlements(dispatch_key,job_id,cents,settled_via) VALUES (c.dispatch_key,NEW.id,c.cents,'completion');
  RETURN NEW;
 END IF;
 -- Released while holding a charge: the reservation is returned by the release,
 -- and the money already charged is settled here.
 UPDATE public.mp_generation_authorizations SET settled_cents=settled_cents+c.cents,
  status=CASE WHEN reserved_cents+settled_cents+c.cents>max_total_cents THEN 'frozen' ELSE status END WHERE id=NEW.authorization_id;
 UPDATE public.mp_generation_budget SET settled_cents=settled_cents+c.cents,
  frozen=frozen OR reserved_cents+settled_cents+c.cents>cap_cents WHERE period_start=NEW.period_start;
 INSERT INTO public.mp_generation_charge_settlements(dispatch_key,job_id,cents,settled_via) VALUES (c.dispatch_key,NEW.id,c.cents,'release');
 PERFORM public.mp_generation_audit(NEW.id,NEW.authorization_id,'settle-charge-on-release','system',
  jsonb_build_object('dispatchKey',c.dispatch_key,'chargeId',c.charge_id,'cents',c.cents,'state',NEW.state));
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_generation_charge_settlement_gate ON public.mp_generation_jobs;
CREATE TRIGGER mp_generation_charge_settlement_gate BEFORE UPDATE OF state ON public.mp_generation_jobs
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_charge_settlement_gate();

DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON FUNCTION public.mp_generation_charge_settlement_gate() FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_charge_settlement_gate() FROM '||r; END IF;
 END LOOP;
END $$;
COMMIT;
