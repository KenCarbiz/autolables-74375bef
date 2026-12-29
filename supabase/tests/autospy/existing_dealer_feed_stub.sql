-- Scratch-only stand-in for the existing Files.com inventory tables.
-- Column names and types are copied from drizzle/migrations/
-- 0006_multistore_inventory_network.sql; existingDealerFeedStub.test.ts keeps
-- them in step. Never a production migration.
BEGIN;
CREATE TABLE IF NOT EXISTS public.dealer_groups (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
ALTER TABLE public.dealer_stores
  ADD COLUMN IF NOT EXISTS group_id uuid,
  ADD COLUMN IF NOT EXISTS inventory_feed_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS feed_import_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS listing_sync_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.vehicle_listings ADD COLUMN IF NOT EXISTS inventory_record_id uuid;
CREATE TABLE IF NOT EXISTS public.inventory_feed_controls (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ingestion_paused boolean NOT NULL DEFAULT true,
  emergency_stop boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS public.inventory_feed_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path text NOT NULL,
  tenant_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','disabled')),
  approved_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.inventory_feed_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path text NOT NULL,
  binding_id uuid,
  report jsonb
);
CREATE TABLE IF NOT EXISTS public.inventory_source_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_dealer_id text NOT NULL,
  group_id uuid NOT NULL,
  store_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','revoked','rejected')),
  observed_identity jsonb NOT NULL,
  approved_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.inventory_store_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid,
  path text NOT NULL,
  source_dealer_id text NOT NULL,
  store_id uuid,
  group_id uuid,
  mapping_id uuid,
  source_mtime timestamptz NOT NULL,
  content_sha256 text NOT NULL,
  clean boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'staged' CHECK (status IN ('staged','applied','quarantined','rejected','superseded','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.inventory_snapshot_vehicles (
  snapshot_id uuid NOT NULL,
  vin text NOT NULL,
  row_number integer NOT NULL,
  PRIMARY KEY (snapshot_id, vin)
);
CREATE TABLE IF NOT EXISTS public.inventory_store_state (
  store_id uuid PRIMARY KEY,
  last_applied_snapshot_id uuid
);
CREATE TABLE IF NOT EXISTS public.store_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL,
  group_id uuid NOT NULL,
  vin text NOT NULL,
  condition text NOT NULL CHECK (condition IN ('new','used','cpo')),
  make text,
  feed_price numeric(12,2) CHECK (feed_price IS NULL OR feed_price > 0),
  feed_price_status text NOT NULL CHECK (feed_price_status IN ('known','unknown','zero')),
  presence text NOT NULL DEFAULT 'present' CHECK (presence IN ('present','missing','retirement_review','retired','transferred')),
  last_snapshot_id uuid,
  listing_id uuid
);
COMMIT;
