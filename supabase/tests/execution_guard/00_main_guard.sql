-- Test-only: install main's addendum execution guard (drizzle 0033) on a
-- scratch stub, so the branch's signing paths are exercised under it. The
-- stub tables lack the price-verification audit columns the guard reads.
ALTER TABLE public.addendums ADD COLUMN IF NOT EXISTS price_verified_at timestamptz;
ALTER TABLE public.addendums ADD COLUMN IF NOT EXISTS price_verification_method text;
ALTER TABLE public.addendums ADD COLUMN IF NOT EXISTS price_verification_delta numeric;
\i drizzle/migrations/0033_default_deny_addendum_execution_guard.sql
DROP TRIGGER IF EXISTS trg_enforce_price_verified ON public.addendums;
CREATE TRIGGER trg_enforce_price_verified
  BEFORE INSERT OR UPDATE ON public.addendums
  FOR EACH ROW EXECUTE FUNCTION public.enforce_price_verified_before_sign();
-- A new row may not arrive already price-verified under the guard; hosted
-- rows default to unverified too (the stubs default to verified for the
-- older suites).
ALTER TABLE public.addendums ALTER COLUMN price_verified SET DEFAULT false;
