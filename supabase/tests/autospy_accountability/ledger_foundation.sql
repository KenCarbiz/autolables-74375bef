-- Disposable own-listing stand-in. Never run in a hosted project.
CREATE TABLE public.vehicle_listings(
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 owning_store_id uuid, store_id uuid, vin text, price numeric,
 condition text,status text,archived_at timestamptz,mc_raw jsonb,ymm text
);
