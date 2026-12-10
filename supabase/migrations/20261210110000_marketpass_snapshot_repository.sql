-- Isolated foundation. Apply only to a disposable database until release approved.
-- Replay-safe: every statement is guarded, so a second run changes nothing.
BEGIN;
CREATE TABLE IF NOT EXISTS public.mp_inventory_stays (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 inventory_id uuid NOT NULL REFERENCES public.store_inventory(id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
 vin text NOT NULL CHECK(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 episode_key text NOT NULL CHECK(length(episode_key) BETWEEN 1 AND 128),
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_at timestamptz,
 UNIQUE(inventory_id,episode_key),
 UNIQUE(id,tenant_id,store_id,vin),
 CHECK(closed_at IS NULL OR closed_at>=opened_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_one_open_stay ON public.mp_inventory_stays(inventory_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS public.mp_snapshot_state (
 stay_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, vin text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 source_revision text NOT NULL CHECK(length(source_revision) BETWEEN 1 AND 256),
 publication_revision text NOT NULL CHECK(length(publication_revision) BETWEEN 1 AND 256),
 media_revision text NOT NULL CHECK(length(media_revision) BETWEEN 1 AND 256),
 ready_sha text CHECK(ready_sha ~ '^[a-f0-9]{64}$'),
 FOREIGN KEY(stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS public.mp_snapshot_content (
 stay_id uuid NOT NULL REFERENCES public.mp_inventory_stays(id) ON DELETE RESTRICT,
 revision bigint NOT NULL CHECK(revision>0),
 sha text NOT NULL CHECK(sha ~ '^[a-f0-9]{64}$'),
 contract_version text NOT NULL CHECK(contract_version='marketpass-shared-1.0.0'),
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND octet_length(body::text)<=262144),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(stay_id,revision),
 UNIQUE(stay_id,revision,sha)
);
DO $fk$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mp_ready_content_fk' AND conrelid='public.mp_snapshot_state'::regclass) THEN
  ALTER TABLE public.mp_snapshot_state ADD CONSTRAINT mp_ready_content_fk
   FOREIGN KEY(stay_id,revision,ready_sha) REFERENCES public.mp_snapshot_content(stay_id,revision,sha);
 END IF;
END $fk$;
ALTER TABLE public.mp_inventory_stays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_snapshot_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_snapshot_content ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_inventory_stays,public.mp_snapshot_state,public.mp_snapshot_content FROM public,anon,authenticated,service_role;
-- Hosted Lovable Cloud gives the sandbox_exec role (BYPASSRLS) default SELECT and
-- INSERT on every new public table; row security does not stop it.
DO $sbx$ DECLARE t text; BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  FOREACH t IN ARRAY ARRAY['mp_inventory_stays','mp_snapshot_state','mp_snapshot_content'] LOOP EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec', t); END LOOP;
 END IF;
END $sbx$;
-- No direct table access, even by service role, until scoped RPCs are installed.
COMMIT;
