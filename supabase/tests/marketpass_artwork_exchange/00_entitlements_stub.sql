-- Disposable database only. Stand-in for public.app_entitlements with the columns
-- and constraints of 20260417030000 and 20260419020000 that the authority read
-- touches. The real table has UNIQUE(tenant_id, app_slug); the duplicate-row case
-- is exercised by dropping that constraint inside a rolled-back transaction.
CREATE TABLE public.app_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  app_slug text NOT NULL CHECK (app_slug IN ('autolabels','autocurb','autoframe','autofilm','autovideo')),
  plan_tier text NOT NULL DEFAULT 'sticker',
  status text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','canceled','past_due','paused')),
  expires_at timestamptz,
  CONSTRAINT app_entitlements_tenant_id_app_slug_key UNIQUE (tenant_id, app_slug));
REVOKE ALL ON public.app_entitlements FROM public,anon,authenticated,service_role,sandbox_exec;
