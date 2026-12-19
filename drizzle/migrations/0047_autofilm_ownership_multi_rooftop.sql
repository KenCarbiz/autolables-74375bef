-- A dealer group is one AutoLabels tenant with several stores, and each store
-- is its own AutoFilm rooftop. Key connections on the AutoFilm rooftop so one
-- tenant can connect many rooftops; a rooftop still maps to exactly one tenant.
-- Additive and idempotent; autofilm_ownership_apply already checks the pair.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conrelid = 'public.autofilm_ownership_connections'::regclass
                AND contype = 'p'
                AND pg_get_constraintdef(oid) = 'PRIMARY KEY (tenant_id)') THEN
    EXECUTE (SELECT format('ALTER TABLE public.autofilm_ownership_connections DROP CONSTRAINT %I', conname)
               FROM pg_constraint
              WHERE conrelid = 'public.autofilm_ownership_connections'::regclass AND contype = 'p');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.autofilm_ownership_connections'::regclass AND contype = 'p') THEN
    ALTER TABLE public.autofilm_ownership_connections
      ADD CONSTRAINT autofilm_ownership_connections_pkey PRIMARY KEY (autofilm_rooftop_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS autofilm_ownership_connections_tenant_idx
  ON public.autofilm_ownership_connections (tenant_id);

NOTIFY pgrst, 'reload schema';
