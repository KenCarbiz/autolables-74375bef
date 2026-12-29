-- Scratch-only additions to the existing AutoSpy test foundation.
ALTER TABLE public.tenant_members ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid();
ALTER TABLE public.tenant_members ADD COLUMN accepted_at timestamptz;
CREATE TABLE public.dealer_stores(
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 status text NOT NULL
);
