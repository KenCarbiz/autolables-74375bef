-- RooftopOS staging: production's live spine schema, read-only extract of AutoLabels
-- production on 2026-12-21 (regenerate with extract_production_spine.sql).
-- STAGING ONLY: production already has every object here. Apply once to an EMPTY
-- staging project in place of 01_dependencies.sql + rooftopos_spine.sql.
-- Idempotent. Omitted (listed inline): triggers that call other subsystems, and
-- policies for roles that exist only in production.
SET check_function_bodies = off;
DO $t$ BEGIN CREATE TYPE public.app_role AS ENUM ('admin', 'user'); EXCEPTION WHEN duplicate_object THEN NULL; END $t$;
CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  domain text,
  primary_email text,
  billing_email text,
  source text DEFAULT 'autolabels'::text NOT NULL,
  autocurb_tenant_id text,
  stripe_customer_id text,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  carfax_dealer_id text,
  autocheck_dealer_id text,
  autocurb_profile jsonb,
  autocurb_synced_at timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public.tenant_members (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid,
  invited_email text,
  role text DEFAULT 'staff'::text NOT NULL,
  accepted_at timestamp with time zone,
  invited_at timestamp with time zone DEFAULT now() NOT NULL,
  invited_by uuid,
  autospy_authority_generation uuid DEFAULT gen_random_uuid() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  role app_role NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_listings (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  store_id text NOT NULL,
  vin text NOT NULL,
  slug text NOT NULL,
  ymm text,
  "trim" text,
  mileage integer,
  condition text,
  price numeric(10,2),
  sticker_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
  dealer_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
  value_props jsonb DEFAULT '[]'::jsonb NOT NULL,
  documents jsonb DEFAULT '[]'::jsonb NOT NULL,
  videos jsonb DEFAULT '[]'::jsonb NOT NULL,
  prep_status jsonb,
  status text DEFAULT 'draft'::text NOT NULL,
  published_at timestamp with time zone,
  view_count integer DEFAULT 0 NOT NULL,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  tenant_id uuid,
  recall_check jsonb,
  recall_override_by uuid,
  recall_override_notes text,
  recall_override_at timestamp with time zone,
  photos jsonb DEFAULT '[]'::jsonb NOT NULL,
  description text,
  features jsonb DEFAULT '[]'::jsonb NOT NULL,
  key_specs jsonb DEFAULT '{}'::jsonb NOT NULL,
  certification jsonb,
  factory_sticker_url text,
  scrape_source_url text,
  scrape_last_synced_at timestamp with time zone,
  payment_estimate jsonb,
  default_locale text DEFAULT 'en'::text NOT NULL,
  install_token uuid DEFAULT gen_random_uuid() NOT NULL,
  vehicle_file_id uuid,
  service_records jsonb DEFAULT '[]'::jsonb NOT NULL,
  warranty_info jsonb DEFAULT '{}'::jsonb NOT NULL,
  available_accessories jsonb DEFAULT '[]'::jsonb NOT NULL,
  feed_source text,
  source_url text,
  hero_image_url text,
  photo_count integer,
  mc_attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
  recall_status text,
  recall_checked_at timestamp with time zone,
  open_recall_count integer,
  closed_recall_count integer,
  recall_payload jsonb,
  market_value numeric(10,2),
  market_position text,
  market_checked_at timestamp with time zone,
  market_payload jsonb,
  packet_modules jsonb DEFAULT '{}'::jsonb NOT NULL,
  oem_sticker_url text,
  oem_sticker_checked_at timestamp with time zone,
  mc_raw jsonb,
  market_meta jsonb,
  comparables jsonb,
  blackbook jsonb,
  enriched_at timestamp with time zone,
  history_payload jsonb,
  in_service_date date,
  advertised_price_before_doc numeric,
  doc_fee numeric,
  website_sale_price numeric,
  dealer_discount numeric,
  retail_cash numeric,
  price_source_url text,
  price_last_verified_at timestamp with time zone,
  price_parse_status text,
  price_parse_notes text,
  orchestrated_at timestamp with time zone,
  history_report_url text,
  assigned_agent_id text,
  epa_economy jsonb,
  epa_checked_at timestamp with time zone,
  suppressed_programs jsonb DEFAULT '[]'::jsonb NOT NULL,
  website_price_term text,
  passport_version text DEFAULT 'inherit'::text NOT NULL,
  deal_processed_at timestamp with time zone,
  archived_at timestamp with time zone,
  archive_reason text,
  group_similar jsonb DEFAULT '[]'::jsonb NOT NULL,
  title_verification jsonb,
  price_recalculated_at timestamp with time zone,
  owning_store_id uuid,
  inventory_record_id uuid,
  reconciled_into_listing_id uuid,
  reconciliation_operation_id uuid,
  nhtsa_safety jsonb
);
CREATE TABLE IF NOT EXISTS public.vehicles (
  vin text NOT NULL,
  first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  id uuid DEFAULT gen_random_uuid() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_instances (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  vin text NOT NULL,
  store_id uuid,
  acquired_at timestamp with time zone,
  acquisition_channel text DEFAULT 'unknown'::text NOT NULL,
  disposed_at timestamp with time zone,
  disposition text,
  status text DEFAULT 'active'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  listing_id uuid,
  opened_reason text DEFAULT 'initial'::text NOT NULL,
  previous_instance_id uuid,
  custody_state text DEFAULT 'in_stock'::text NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_external_refs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  app text NOT NULL,
  external_id text NOT NULL,
  source_version bigint,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.integration_connections (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  app text NOT NULL,
  display_name text NOT NULL,
  endpoint_url text,
  adapter text DEFAULT 'rooftop.v1'::text NOT NULL,
  external_rooftop_ref text,
  scopes text[] DEFAULT '{}'::text[] NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  last_success_at timestamp with time zone,
  last_error_at timestamp with time zone,
  last_error_code text,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.integration_connection_keys (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  connection_id uuid NOT NULL,
  key_id text NOT NULL,
  vault_secret_name text NOT NULL,
  status text DEFAULT 'active'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  not_after timestamp with time zone,
  revoked_at timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public.integration_inbox (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  connection_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  producer text NOT NULL,
  event_id uuid NOT NULL,
  event_type text NOT NULL,
  schema_version text NOT NULL,
  idempotency_key text NOT NULL,
  payload_checksum text NOT NULL,
  source_record_id text NOT NULL,
  source_version bigint NOT NULL,
  vin text,
  adapter text DEFAULT 'rooftop.v1'::text NOT NULL,
  visibility text DEFAULT 'tenant_private'::text NOT NULL,
  requested_visibility text DEFAULT 'tenant_private'::text NOT NULL,
  envelope jsonb NOT NULL,
  status text DEFAULT 'received'::text NOT NULL,
  outcome_code text,
  attempts integer DEFAULT 0 NOT NULL,
  next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
  claimed_until timestamp with time zone,
  received_at timestamp with time zone DEFAULT now() NOT NULL,
  applied_at timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public.integration_source_versions (
  connection_id uuid NOT NULL,
  source_record_id text NOT NULL,
  latest_version bigint NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.integration_outbox (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  event_id uuid NOT NULL,
  event_type text NOT NULL,
  envelope jsonb NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  attempts integer DEFAULT 0 NOT NULL,
  next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
  last_error_code text,
  delivered_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.integration_direction_flags (
  tenant_id uuid NOT NULL,
  direction text NOT NULL,
  enabled boolean DEFAULT false NOT NULL,
  updated_by uuid,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.service_visits (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  store_id uuid,
  vin text NOT NULL,
  instance_id uuid,
  source_app text NOT NULL,
  source_record_id text NOT NULL,
  ro_number text,
  opened_at timestamp with time zone,
  closed_at timestamp with time zone,
  odometer_value numeric,
  odometer_unit text,
  intake_verification text NOT NULL,
  status text DEFAULT 'open'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_files (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid,
  store_id uuid,
  vin text NOT NULL,
  year text DEFAULT ''::text NOT NULL,
  make text DEFAULT ''::text NOT NULL,
  model text DEFAULT ''::text NOT NULL,
  "trim" text DEFAULT ''::text NOT NULL,
  stock_number text DEFAULT ''::text NOT NULL,
  condition text DEFAULT 'used'::text NOT NULL,
  mileage integer DEFAULT 0 NOT NULL,
  msrp numeric(12,2) DEFAULT 0 NOT NULL,
  market_value numeric(12,2) DEFAULT 0 NOT NULL,
  factory_equipment jsonb DEFAULT '[]'::jsonb NOT NULL,
  aftermarket_installs jsonb DEFAULT '[]'::jsonb NOT NULL,
  stickers jsonb DEFAULT '[]'::jsonb NOT NULL,
  signings jsonb DEFAULT '[]'::jsonb NOT NULL,
  attached_documents jsonb DEFAULT '[]'::jsonb NOT NULL,
  deal_qr_token uuid DEFAULT gen_random_uuid() NOT NULL,
  deal_status text DEFAULT 'stickered'::text NOT NULL,
  customer_name text DEFAULT ''::text NOT NULL,
  customer_phone text DEFAULT ''::text NOT NULL,
  customer_email text DEFAULT ''::text NOT NULL,
  cobuyer_name text DEFAULT ''::text NOT NULL,
  cobuyer_phone text DEFAULT ''::text NOT NULL,
  cobuyer_email text DEFAULT ''::text NOT NULL,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  service_records jsonb DEFAULT '[]'::jsonb NOT NULL,
  warranty_info jsonb DEFAULT '{}'::jsonb NOT NULL,
  available_accessories jsonb DEFAULT '[]'::jsonb NOT NULL,
  customer_info jsonb DEFAULT '{}'::jsonb NOT NULL,
  sold_at timestamp with time zone,
  feed_source text,
  archived_at timestamp with time zone,
  archive_reason text
);
CREATE TABLE IF NOT EXISTS public.inspection_evidence (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  instance_id uuid,
  source_app text NOT NULL,
  source_record_id text NOT NULL,
  source_version bigint NOT NULL,
  inspected_at timestamp with time zone,
  odometer_miles integer,
  measurements jsonb DEFAULT '{}'::jsonb NOT NULL,
  evidence_refs text[] DEFAULT '{}'::text[] NOT NULL,
  technician_verified boolean DEFAULT false NOT NULL,
  visibility text DEFAULT 'tenant_private'::text NOT NULL,
  revoked_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  vin text,
  service_visit_id uuid,
  odometer_unit text,
  vehicle_instance_id uuid,
  vehicle_instance_link text
);
CREATE TABLE IF NOT EXISTS public.repair_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  instance_id uuid,
  source_app text NOT NULL,
  source_record_id text NOT NULL,
  finding_ref text,
  item text,
  severity text,
  status text NOT NULL,
  verified_by text,
  verified_evidence_ref text,
  visibility text DEFAULT 'tenant_private'::text NOT NULL,
  source_version bigint NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  vin text,
  service_visit_id uuid
);
CREATE TABLE IF NOT EXISTS public.repair_item_status_history (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  repair_item_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  from_status text,
  to_status text NOT NULL,
  source_version bigint NOT NULL,
  evidence_ref text,
  changed_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.acquisition_records (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  channel text,
  appraised_at timestamp with time zone,
  appraisal_value numeric,
  acquisition_cost numeric,
  source_record_id text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_history_setting_keys (
  key text NOT NULL,
  value_type text NOT NULL,
  combine text NOT NULL,
  safe_default jsonb NOT NULL,
  allowed_scopes text[] NOT NULL,
  min_value integer,
  max_value integer,
  consumer text NOT NULL,
  policy_status text NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_history_settings (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  scope_type text NOT NULL,
  scope_id uuid,
  tenant_id uuid,
  key text NOT NULL,
  value jsonb NOT NULL,
  version integer NOT NULL,
  set_by uuid,
  reason text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_history_audit (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid,
  actor uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  reason text,
  before jsonb,
  after jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vehicle_identity_quarantine (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL,
  store_id uuid,
  raw_vin text NOT NULL,
  reason text NOT NULL,
  source_app text NOT NULL,
  source_ref text,
  inbox_id uuid,
  status text DEFAULT 'open'::text NOT NULL,
  resolution text,
  resolved_by uuid,
  resolved_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.audit_log (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  store_id text,
  user_id uuid,
  user_email text,
  ip_address text,
  user_agent text,
  content_hash text,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  prev_hash text,
  row_hash text
);
DO $c$ BEGIN ALTER TABLE public.tenants ADD CONSTRAINT tenants_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenants ADD CONSTRAINT tenants_slug_key UNIQUE (slug); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenants ADD CONSTRAINT tenants_source_check CHECK ((source = ANY (ARRAY['autocurb'::text, 'autolabels'::text, 'manual'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'general_manager'::text, 'gsm'::text, 'sales_manager'::text, 'salesperson'::text, 'used_car_manager'::text, 'inventory_manager'::text, 'service_manager'::text, 'service_advisor'::text, 'office'::text, 'detail'::text, 'third_party_vendor'::text, 'finance'::text, 'compliance'::text, 'biller'::text, 'readonly'::text, 'manager'::text, 'staff'::text, 'sales'::text, 'viewer'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_tenant_id_invited_email_key UNIQUE (tenant_id, invited_email); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_tenant_id_user_id_key UNIQUE (tenant_id, user_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_condition_check CHECK ((condition = ANY (ARRAY['new'::text, 'used'::text, 'cpo'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_passport_version_check CHECK ((passport_version = ANY (ARRAY['inherit'::text, 'current'::text, 'v3'::text, 'experiment'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_slug_key UNIQUE (slug); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_pkey PRIMARY KEY (vin); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_vin_check CHECK ((vin ~ '^[A-HJ-NPR-Z0-9]{17}$'::text)); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_acquisition_channel_check CHECK ((acquisition_channel = ANY (ARRAY['trade'::text, 'auction'::text, 'street_purchase'::text, 'transfer'::text, 'new_allocation'::text, 'unknown'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_custody_state_check CHECK ((custody_state = ANY (ARRAY['in_stock'::text, 'sold'::text, 'awaiting_delivery'::text, 'delivered'::text, 'transferred_out'::text, 'archived'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_disposition_check CHECK (((disposition IS NULL) OR (disposition = ANY (ARRAY['retail_sale'::text, 'wholesale'::text, 'transfer'::text, 'return'::text, 'cancelled'::text])))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_id_tenant_id_key UNIQUE (id, tenant_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_opened_reason_check CHECK ((opened_reason = ANY (ARRAY['initial'::text, 'reacquisition'::text, 'restore'::text, 'transfer_in'::text, 'backfill'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disposed'::text, 'cancelled'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_external_refs ADD CONSTRAINT vehicle_external_refs_app_check CHECK ((app = ANY (ARRAY['autolabels'::text, 'autofilm'::text, 'autocurb'::text, 'dms'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_external_refs ADD CONSTRAINT vehicle_external_refs_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_external_refs ADD CONSTRAINT vehicle_external_refs_tenant_id_app_external_id_key UNIQUE (tenant_id, app, external_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_adapter_check CHECK ((adapter = ANY (ARRAY['rooftop.v1'::text, 'autofilm.v1'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_app_check CHECK ((app = ANY (ARRAY['autofilm'::text, 'autocurb'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_check CHECK (((adapter <> 'autofilm.v1'::text) OR ((app = 'autofilm'::text) AND (external_rooftop_ref IS NOT NULL)))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'paused'::text, 'revoked'::text, 'error'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connection_keys ADD CONSTRAINT integration_connection_keys_key_id_key UNIQUE (key_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connection_keys ADD CONSTRAINT integration_connection_keys_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connection_keys ADD CONSTRAINT integration_connection_keys_status_check CHECK ((status = ANY (ARRAY['active'::text, 'retiring'::text, 'revoked'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_adapter_check CHECK ((adapter = ANY (ARRAY['rooftop.v1'::text, 'autofilm.v1'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_check CHECK (((vin IS NOT NULL) OR (status = 'unmatched'::text))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_connection_id_event_id_key UNIQUE (connection_id, event_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_connection_id_idempotency_key_key UNIQUE (connection_id, idempotency_key); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_requested_visibility_check CHECK ((requested_visibility = ANY (ARRAY['tenant_private'::text, 'custody_shared'::text, 'customer_public'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_status_check CHECK ((status = ANY (ARRAY['received'::text, 'held'::text, 'applied'::text, 'superseded'::text, 'stale'::text, 'conflict'::text, 'rejected'::text, 'unmatched'::text, 'dead'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_visibility_check CHECK ((visibility = ANY (ARRAY['tenant_private'::text, 'custody_shared'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_source_versions ADD CONSTRAINT integration_source_versions_pkey PRIMARY KEY (connection_id, source_record_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_outbox ADD CONSTRAINT integration_outbox_event_id_key UNIQUE (event_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_outbox ADD CONSTRAINT integration_outbox_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_outbox ADD CONSTRAINT integration_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'delivering'::text, 'delivered'::text, 'dead'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_direction_flags ADD CONSTRAINT integration_direction_flags_direction_check CHECK ((direction = ANY (ARRAY['labels_to_film'::text, 'film_to_labels'::text, 'labels_to_curb'::text, 'curb_to_labels'::text, 'film_to_curb'::text, 'curb_to_film'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_direction_flags ADD CONSTRAINT integration_direction_flags_pkey PRIMARY KEY (tenant_id, direction); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_check CHECK (((odometer_value IS NULL) = (odometer_unit IS NULL))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_id_tenant_id_key UNIQUE (id, tenant_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_intake_verification_check CHECK ((intake_verification = ANY (ARRAY['verified_ro'::text, 'connection_attested'::text, 'staff_confirmed'::text, 'unverified'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_odometer_unit_check CHECK (((odometer_unit IS NULL) OR (odometer_unit = ANY (ARRAY['mi'::text, 'km'::text])))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_odometer_value_check CHECK (((odometer_value IS NULL) OR (odometer_value >= (0)::numeric))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_source_app_check CHECK ((source_app = ANY (ARRAY['autofilm'::text, 'autolabels'::text, 'dms'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text, 'voided'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_tenant_id_source_app_source_record_id_key UNIQUE (tenant_id, source_app, source_record_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_files ADD CONSTRAINT vehicle_files_condition_check CHECK ((condition = ANY (ARRAY['new'::text, 'used'::text, 'cpo'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_files ADD CONSTRAINT vehicle_files_deal_status_check CHECK ((deal_status = ANY (ARRAY['stickered'::text, 'presented'::text, 'pending_sign'::text, 'signed'::text, 'delivered'::text, 'unwound'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_files ADD CONSTRAINT vehicle_files_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_files ADD CONSTRAINT vehicle_files_tenant_id_vin_key UNIQUE (tenant_id, vin); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_anchor_check CHECK (((instance_id IS NOT NULL) OR (service_visit_id IS NOT NULL))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_odometer_unit_check CHECK (((odometer_unit IS NULL) OR (odometer_unit = ANY (ARRAY['mi'::text, 'km'::text])))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_tenant_id_source_app_source_record_id_key UNIQUE (tenant_id, source_app, source_record_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_vehicle_instance_link_check CHECK (((vehicle_instance_link IS NULL) OR (vehicle_instance_link = ANY (ARRAY['stamped'::text, 'backfill'::text, 'quarantined'::text, 'relinked'::text])))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_visibility_check CHECK ((visibility = ANY (ARRAY['tenant_private'::text, 'custody_shared'::text, 'customer_public'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_anchor_check CHECK (((instance_id IS NOT NULL) OR (service_visit_id IS NOT NULL))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_check CHECK (((status <> 'completed_verified'::text) OR (verified_evidence_ref IS NOT NULL))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_status_check CHECK ((status = ANY (ARRAY['recommended'::text, 'approved'::text, 'declined'::text, 'deferred'::text, 'completed'::text, 'completed_verified'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_tenant_id_source_app_source_record_id_key UNIQUE (tenant_id, source_app, source_record_id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_visibility_check CHECK ((visibility = ANY (ARRAY['tenant_private'::text, 'custody_shared'::text, 'customer_public'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_item_status_history ADD CONSTRAINT repair_item_status_history_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.acquisition_records ADD CONSTRAINT acquisition_records_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_setting_keys ADD CONSTRAINT vehicle_history_setting_keys_combine_check CHECK ((combine = ANY (ARRAY['any_true'::text, 'all_true'::text, 'minimum'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_setting_keys ADD CONSTRAINT vehicle_history_setting_keys_pkey PRIMARY KEY (key); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_setting_keys ADD CONSTRAINT vehicle_history_setting_keys_policy_status_check CHECK ((policy_status = ANY (ARRAY['approved_default'::text, 'awaiting_approval'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_setting_keys ADD CONSTRAINT vehicle_history_setting_keys_value_type_check CHECK ((value_type = ANY (ARRAY['boolean'::text, 'integer'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_check CHECK (((scope_type = 'platform'::text) = (scope_id IS NULL))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_check1 CHECK (((scope_type = 'platform'::text) OR (tenant_id IS NOT NULL))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_reason_check CHECK ((length(TRIM(BOTH FROM reason)) >= 5)); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_scope_type_check CHECK ((scope_type = ANY (ARRAY['platform'::text, 'tenant'::text, 'store'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_version_check CHECK ((version >= 1)); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_audit ADD CONSTRAINT vehicle_history_audit_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_identity_quarantine ADD CONSTRAINT vehicle_identity_quarantine_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_identity_quarantine ADD CONSTRAINT vehicle_identity_quarantine_reason_check CHECK ((reason = ANY (ARRAY['vin_format'::text, 'vin_check_digit'::text, 'vin_conflict'::text, 'store_mismatch'::text, 'ro_conflict'::text, 'service_visit_vin_conflict'::text, 'unknown_vehicle'::text, 'service_only_disabled'::text, 'service_only_unverified'::text, 'other'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_identity_quarantine ADD CONSTRAINT vehicle_identity_quarantine_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text, 'rejected'::text]))); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.tenant_members ADD CONSTRAINT tenant_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_recall_override_by_fkey FOREIGN KEY (recall_override_by) REFERENCES auth.users(id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_reconciled_into_listing_id_fkey FOREIGN KEY (reconciled_into_listing_id) REFERENCES vehicle_listings(id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_vehicle_file_id_fkey FOREIGN KEY (vehicle_file_id) REFERENCES vehicle_files(id) ON DELETE SET NULL; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES vehicle_listings(id) ON DELETE SET NULL; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_previous_instance_id_fkey FOREIGN KEY (previous_instance_id) REFERENCES vehicle_instances(id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_instances ADD CONSTRAINT vehicle_instances_vin_fkey FOREIGN KEY (vin) REFERENCES vehicles(vin); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_external_refs ADD CONSTRAINT vehicle_external_refs_instance_id_tenant_id_fkey FOREIGN KEY (instance_id, tenant_id) REFERENCES vehicle_instances(id, tenant_id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_external_refs ADD CONSTRAINT vehicle_external_refs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_connection_keys ADD CONSTRAINT integration_connection_keys_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES integration_connections(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES integration_connections(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_inbox ADD CONSTRAINT integration_inbox_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_source_versions ADD CONSTRAINT integration_source_versions_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES integration_connections(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_outbox ADD CONSTRAINT integration_outbox_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES integration_connections(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_outbox ADD CONSTRAINT integration_outbox_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.integration_direction_flags ADD CONSTRAINT integration_direction_flags_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_instance_id_tenant_id_fkey FOREIGN KEY (instance_id, tenant_id) REFERENCES vehicle_instances(id, tenant_id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.service_visits ADD CONSTRAINT service_visits_vin_fkey FOREIGN KEY (vin) REFERENCES vehicles(vin); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_files ADD CONSTRAINT vehicle_files_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_files ADD CONSTRAINT vehicle_files_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_instance_restrict_fkey FOREIGN KEY (instance_id, tenant_id) REFERENCES vehicle_instances(id, tenant_id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_vehicle_instance_id_fkey FOREIGN KEY (vehicle_instance_id) REFERENCES vehicle_instances(id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_vin_fkey FOREIGN KEY (vin) REFERENCES vehicles(vin); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.inspection_evidence ADD CONSTRAINT inspection_evidence_visit_fkey FOREIGN KEY (service_visit_id, tenant_id) REFERENCES service_visits(id, tenant_id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_instance_restrict_fkey FOREIGN KEY (instance_id, tenant_id) REFERENCES vehicle_instances(id, tenant_id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_vin_fkey FOREIGN KEY (vin) REFERENCES vehicles(vin); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_items ADD CONSTRAINT repair_items_visit_fkey FOREIGN KEY (service_visit_id, tenant_id) REFERENCES service_visits(id, tenant_id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.repair_item_status_history ADD CONSTRAINT repair_item_status_history_repair_item_id_fkey FOREIGN KEY (repair_item_id) REFERENCES repair_items(id) ON DELETE RESTRICT; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.acquisition_records ADD CONSTRAINT acquisition_records_instance_id_tenant_id_fkey FOREIGN KEY (instance_id, tenant_id) REFERENCES vehicle_instances(id, tenant_id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.acquisition_records ADD CONSTRAINT acquisition_records_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_key_fkey FOREIGN KEY (key) REFERENCES vehicle_history_setting_keys(key); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_settings ADD CONSTRAINT vehicle_history_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_history_audit ADD CONSTRAINT vehicle_history_audit_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_identity_quarantine ADD CONSTRAINT vehicle_identity_quarantine_inbox_id_fkey FOREIGN KEY (inbox_id) REFERENCES integration_inbox(id) ON DELETE SET NULL; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.vehicle_identity_quarantine ADD CONSTRAINT vehicle_identity_quarantine_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;
CREATE INDEX IF NOT EXISTS idx_tenants_autocurb ON public.tenants USING btree (autocurb_tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_autocurb_tenant_id ON public.tenants USING btree (autocurb_tenant_id) WHERE (autocurb_tenant_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_tenants_domain ON public.tenants USING btree (domain);
CREATE INDEX IF NOT EXISTS idx_tenant_members_user ON public.tenant_members USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_members_user_tenant ON public.tenant_members USING btree (user_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_fk_vehicle_listings_created_by ON public.vehicle_listings USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_fk_vehicle_listings_recall_override_by ON public.vehicle_listings USING btree (recall_override_by);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_archived_at ON public.vehicle_listings USING btree (tenant_id, archived_at) WHERE (archived_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_deal_processed_at ON public.vehicle_listings USING btree (tenant_id, deal_processed_at) WHERE (deal_processed_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_install_token ON public.vehicle_listings USING btree (install_token);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_owning_store ON public.vehicle_listings USING btree (owning_store_id) WHERE (owning_store_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_reconciled_into ON public.vehicle_listings USING btree (reconciled_into_listing_id) WHERE (reconciled_into_listing_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_scrape_source ON public.vehicle_listings USING btree (scrape_source_url);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_store ON public.vehicle_listings USING btree (store_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_tenant ON public.vehicle_listings USING btree (tenant_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_vehicle_file_id ON public.vehicle_listings USING btree (vehicle_file_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_vin ON public.vehicle_listings USING btree (vin);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicle_listings_tenant_vin ON public.vehicle_listings USING btree (tenant_id, upper(TRIM(BOTH FROM vin))) WHERE ((tenant_id IS NOT NULL) AND (COALESCE(TRIM(BOTH FROM vin), ''::text) <> ''::text));
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_id_key ON public.vehicles USING btree (id);
CREATE UNIQUE INDEX IF NOT EXISTS vehicle_instances_one_active_per_tenant_vin ON public.vehicle_instances USING btree (tenant_id, vin) WHERE (status = 'active'::text);
CREATE INDEX IF NOT EXISTS vehicle_instances_vin_idx ON public.vehicle_instances USING btree (vin);
CREATE INDEX IF NOT EXISTS vehicle_external_refs_instance_idx ON public.vehicle_external_refs USING btree (instance_id);
CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_external_ref_uniq ON public.integration_connections USING btree (app, external_rooftop_ref) WHERE ((external_rooftop_ref IS NOT NULL) AND (status <> 'revoked'::text));
CREATE INDEX IF NOT EXISTS integration_connections_tenant_idx ON public.integration_connections USING btree (tenant_id, app);
CREATE INDEX IF NOT EXISTS integration_connection_keys_conn_idx ON public.integration_connection_keys USING btree (connection_id);
CREATE INDEX IF NOT EXISTS integration_inbox_status_idx ON public.integration_inbox USING btree (status, next_attempt_at, received_at);
CREATE INDEX IF NOT EXISTS integration_inbox_tenant_idx ON public.integration_inbox USING btree (tenant_id, received_at DESC);
CREATE INDEX IF NOT EXISTS integration_outbox_due_idx ON public.integration_outbox USING btree (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS integration_outbox_tenant_idx ON public.integration_outbox USING btree (tenant_id);
CREATE INDEX IF NOT EXISTS service_visits_vin_idx ON public.service_visits USING btree (tenant_id, vin, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_fk_vehicle_files_created_by ON public.vehicle_files USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_vehicle_files_deal_qr ON public.vehicle_files USING btree (deal_qr_token);
CREATE INDEX IF NOT EXISTS idx_vehicle_files_deal_status ON public.vehicle_files USING btree (deal_status);
CREATE INDEX IF NOT EXISTS idx_vehicle_files_store ON public.vehicle_files USING btree (store_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_files_tenant ON public.vehicle_files USING btree (tenant_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_files_updated ON public.vehicle_files USING btree (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_vehicle_files_vin ON public.vehicle_files USING btree (vin);
CREATE INDEX IF NOT EXISTS idx_inspection_evidence_vehicle_instance ON public.inspection_evidence USING btree (vehicle_instance_id);
CREATE INDEX IF NOT EXISTS inspection_evidence_instance_idx ON public.inspection_evidence USING btree (instance_id);
CREATE INDEX IF NOT EXISTS inspection_evidence_visit_idx ON public.inspection_evidence USING btree (service_visit_id);
CREATE INDEX IF NOT EXISTS repair_items_instance_idx ON public.repair_items USING btree (instance_id);
CREATE INDEX IF NOT EXISTS repair_items_visit_idx ON public.repair_items USING btree (service_visit_id);
CREATE INDEX IF NOT EXISTS repair_item_status_history_item_idx ON public.repair_item_status_history USING btree (repair_item_id, changed_at);
CREATE INDEX IF NOT EXISTS acquisition_records_instance_idx ON public.acquisition_records USING btree (instance_id);
CREATE UNIQUE INDEX IF NOT EXISTS vehicle_history_settings_version_key ON public.vehicle_history_settings USING btree (scope_type, COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), key, version);
CREATE INDEX IF NOT EXISTS vehicle_history_audit_tenant_idx ON public.vehicle_history_audit USING btree (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vehicle_identity_quarantine_open_idx ON public.vehicle_identity_quarantine USING btree (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.audit_log USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON public.audit_log USING btree (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_row_hash ON public.audit_log USING btree (row_hash);
CREATE INDEX IF NOT EXISTS idx_audit_store ON public.audit_log USING btree (store_id);
CREATE INDEX IF NOT EXISTS idx_audit_store_created ON public.audit_log USING btree (store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fk_audit_log_user_id ON public.audit_log USING btree (user_id);
CREATE OR REPLACE FUNCTION public.active_vehicle_instance(p_tenant uuid, p_vin text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM public.vehicle_instances
   WHERE tenant_id = p_tenant AND vin = upper(trim(coalesce(p_vin, ''))) AND status = 'active'
   ORDER BY created_at DESC LIMIT 1;
$function$
;
CREATE OR REPLACE FUNCTION public.current_tenant_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  pinned uuid;
  raw text;
BEGIN
  BEGIN
    raw := current_setting('app.current_tenant_id', true);
  EXCEPTION WHEN OTHERS THEN
    raw := NULL;
  END;
  IF raw IS NOT NULL AND raw <> '' THEN
    BEGIN
      pinned := raw::uuid;
    EXCEPTION WHEN OTHERS THEN
      pinned := NULL;
    END;
    IF pinned IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.tenant_members
      WHERE user_id = auth.uid() AND tenant_id = pinned AND accepted_at IS NOT NULL
    ) THEN
      RETURN pinned;
    END IF;
  END IF;

  RETURN (
    SELECT tenant_id FROM public.tenant_members
    WHERE user_id = auth.uid() AND accepted_at IS NOT NULL
    ORDER BY accepted_at DESC, tenant_id ASC
    LIMIT 1
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
$function$
;
CREATE OR REPLACE FUNCTION public.integration_apply_event(p_inbox_id uuid, p_plan jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  r public.integration_inbox%ROWTYPE;
  v_verdict text := p_plan->>'verdict';
  v_outcome text := COALESCE(p_plan->>'outcome', 'applied');
  v_effect jsonb := p_plan->'effect';
  v_latest bigint;
  v_instance uuid;
  v_visit public.service_visits%ROWTYPE;
  v_visit_ref text;
  v_known boolean;
  v_unit text;
BEGIN
  SELECT * INTO r FROM public.integration_inbox WHERE id = p_inbox_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;
  IF r.status NOT IN ('received','held') THEN
    RETURN jsonb_build_object('status', 'noop', 'current', r.status);
  END IF;

  IF v_verdict IN ('reject','unmatched') THEN
    UPDATE public.integration_inbox
       SET status = CASE v_verdict WHEN 'reject' THEN 'rejected' ELSE 'unmatched' END,
           outcome_code = v_outcome, attempts = attempts + 1, claimed_until = NULL
     WHERE id = r.id;
    RETURN jsonb_build_object('status', CASE v_verdict WHEN 'reject' THEN 'rejected' ELSE 'unmatched' END, 'outcome', v_outcome);
  END IF;

  INSERT INTO public.integration_source_versions (connection_id, source_record_id, latest_version)
  VALUES (r.connection_id, r.source_record_id, 0)
  ON CONFLICT (connection_id, source_record_id) DO NOTHING;
  SELECT latest_version INTO v_latest FROM public.integration_source_versions
   WHERE connection_id = r.connection_id AND source_record_id = r.source_record_id FOR UPDATE;

  SELECT id INTO v_instance FROM public.vehicle_instances
   WHERE tenant_id = r.tenant_id AND vin = r.vin AND status = 'active';

  v_visit_ref := NULLIF(r.envelope #>> '{service_visit_ref,id}', '');
  IF v_visit_ref IS NOT NULL AND NOT public.vehicle_history_flag(r.tenant_id, NULL, 'service.attach_enabled') THEN
    IF v_instance IS NULL THEN
      -- Paused, not discarded: retry later once the switch is on.
      UPDATE public.integration_inbox
         SET status = 'held', outcome_code = 'service_attach_disabled', claimed_until = NULL,
             next_attempt_at = now() + interval '1 hour'
       WHERE id = r.id;
      RETURN jsonb_build_object('status', 'held', 'outcome', 'service_attach_disabled');
    END IF;
    -- Switch off and the car is in stock: keep the spine 1.0 behaviour exactly.
    v_visit_ref := NULL;
  END IF;
  IF v_visit_ref IS NOT NULL THEN

    SELECT * INTO v_visit FROM public.service_visits
     WHERE tenant_id = r.tenant_id AND source_app = r.producer AND source_record_id = v_visit_ref;
    IF v_visit.id IS NOT NULL AND v_visit.vin <> r.vin THEN
      PERFORM public.integration_quarantine(r, 'service_visit_vin_conflict');
      UPDATE public.integration_inbox
         SET status = 'unmatched', outcome_code = 'service_visit_vin_conflict', attempts = attempts + 1, claimed_until = NULL
       WHERE id = r.id;
      RETURN jsonb_build_object('status', 'unmatched', 'outcome', 'service_visit_vin_conflict');
    END IF;

    IF v_visit.id IS NULL THEN
      v_known := EXISTS (SELECT 1 FROM public.vehicle_instances WHERE tenant_id = r.tenant_id AND vin = r.vin)
              OR EXISTS (SELECT 1 FROM public.vehicle_files WHERE tenant_id = r.tenant_id AND upper(vin) = r.vin);
      IF NOT v_known AND NOT public.vehicle_history_flag(r.tenant_id, NULL, 'service.allow_service_only_vehicle') THEN
        PERFORM public.integration_quarantine(r, 'service_only_disabled');
        UPDATE public.integration_inbox
           SET status = 'unmatched', outcome_code = 'service_only_disabled', attempts = attempts + 1, claimed_until = NULL
         WHERE id = r.id;
        RETURN jsonb_build_object('status', 'unmatched', 'outcome', 'service_only_disabled');
      END IF;
      -- A vehicle this dealer never stocked gets a service record only from verified,
      -- authorized intake: a connection that is still active, a full VIN, and a repair
      -- order number from the producer. It never opens inventory or a listing.
      IF NOT v_known AND NOT (
           EXISTS (SELECT 1 FROM public.integration_connections c WHERE c.id = r.connection_id AND c.status = 'active')
           AND r.vin ~ '^[A-HJ-NPR-Z0-9]{17}$'
           AND COALESCE(NULLIF(trim(r.envelope #>> '{payload,ro_number}'), ''), NULL) IS NOT NULL) THEN
        PERFORM public.integration_quarantine(r, 'service_only_unverified');
        UPDATE public.integration_inbox
           SET status = 'unmatched', outcome_code = 'service_only_unverified', attempts = attempts + 1, claimed_until = NULL
         WHERE id = r.id;
        RETURN jsonb_build_object('status', 'unmatched', 'outcome', 'service_only_unverified');
      END IF;
      INSERT INTO public.vehicles (vin) VALUES (r.vin) ON CONFLICT (vin) DO NOTHING;
      v_unit := CASE WHEN r.envelope #>> '{payload,odometer_unit}' IN ('mi','km') THEN r.envelope #>> '{payload,odometer_unit}' END;
      INSERT INTO public.service_visits (tenant_id, vin, instance_id, source_app, source_record_id, ro_number, opened_at,
          odometer_value, odometer_unit, intake_verification)
      VALUES (r.tenant_id, r.vin,
          -- Link the episode only when the car is in this dealer's stock (recon); never for a sold car.
          (SELECT vi.id FROM public.vehicle_instances vi WHERE vi.id = v_instance AND vi.custody_state = 'in_stock'),
          r.producer, v_visit_ref, NULLIF(r.envelope #>> '{payload,ro_number}', ''),
          COALESCE((r.envelope->>'observed_at')::timestamptz, (r.envelope->>'occurred_at')::timestamptz),
          CASE WHEN v_unit IS NOT NULL THEN NULLIF(r.envelope #>> '{payload,odometer_miles}', '')::numeric END, v_unit,
          'connection_attested')
      ON CONFLICT (tenant_id, source_app, source_record_id) DO NOTHING;
      SELECT * INTO v_visit FROM public.service_visits
       WHERE tenant_id = r.tenant_id AND source_app = r.producer AND source_record_id = v_visit_ref;
    END IF;
    v_instance := v_visit.instance_id;
  ELSIF v_instance IS NULL THEN
    PERFORM public.integration_quarantine(r, 'unknown_vehicle');
    UPDATE public.integration_inbox
       SET status = 'unmatched', outcome_code = 'no_active_instance', attempts = attempts + 1, claimed_until = NULL
     WHERE id = r.id;
    RETURN jsonb_build_object('status', 'unmatched', 'outcome', 'no_active_instance');
  END IF;

  IF r.source_version <= v_latest THEN
    UPDATE public.integration_inbox
       SET status = 'superseded', outcome_code = 'stale_version', attempts = attempts + 1, claimed_until = NULL
     WHERE id = r.id;
    RETURN jsonb_build_object('status', 'superseded', 'outcome', 'stale_version');
  END IF;

  IF v_verdict = 'apply' AND v_effect IS NOT NULL THEN
    IF v_effect->>'kind' = 'inspection_evidence_upsert' THEN
      INSERT INTO public.inspection_evidence AS e (
        tenant_id, instance_id, vin, service_visit_id, source_app, source_record_id, source_version, visibility,
        inspected_at, odometer_miles, odometer_unit, measurements, evidence_refs, technician_verified, revoked_at)
      VALUES (
        r.tenant_id, v_instance, r.vin, v_visit.id, r.producer, r.source_record_id, r.source_version, r.visibility,
        (v_effect->>'inspected_at')::timestamptz,
        (v_effect->>'odometer_miles')::integer,
        CASE WHEN v_effect->>'odometer_miles' IS NOT NULL THEN COALESCE(v_effect->>'odometer_unit', 'mi') END,
        COALESCE(v_effect->'measurements', '{}'::jsonb),
        COALESCE(ARRAY(SELECT jsonb_array_elements_text(v_effect->'evidence_refs')), '{}'::text[]),
        COALESCE((v_effect->>'technician_verified')::boolean, false),
        (v_effect->>'revoked_at')::timestamptz)
      ON CONFLICT (tenant_id, source_app, source_record_id) DO UPDATE SET
        source_version = EXCLUDED.source_version,
        visibility = EXCLUDED.visibility,
        inspected_at = CASE WHEN v_effect ? 'revoked_at' THEN e.inspected_at ELSE EXCLUDED.inspected_at END,
        odometer_miles = CASE WHEN v_effect ? 'revoked_at' THEN e.odometer_miles ELSE EXCLUDED.odometer_miles END,
        odometer_unit = CASE WHEN v_effect ? 'revoked_at' THEN e.odometer_unit ELSE EXCLUDED.odometer_unit END,
        measurements = CASE WHEN v_effect ? 'revoked_at' THEN e.measurements ELSE EXCLUDED.measurements END,
        evidence_refs = CASE WHEN v_effect ? 'revoked_at' THEN e.evidence_refs ELSE EXCLUDED.evidence_refs END,
        technician_verified = CASE WHEN v_effect ? 'revoked_at' THEN e.technician_verified ELSE EXCLUDED.technician_verified END,
        revoked_at = COALESCE(EXCLUDED.revoked_at, e.revoked_at)
      WHERE e.source_version < EXCLUDED.source_version;
    ELSIF v_effect->>'kind' = 'repair_item_upsert' THEN
      INSERT INTO public.repair_items AS ri (
        tenant_id, instance_id, vin, service_visit_id, source_app, source_record_id, source_version, visibility,
        status, finding_ref, item, severity, verified_by, verified_evidence_ref)
      VALUES (
        r.tenant_id, v_instance, r.vin, v_visit.id, r.producer, r.source_record_id, r.source_version, r.visibility,
        v_effect->>'status', v_effect->>'finding_ref', v_effect->>'item', v_effect->>'severity',
        v_effect->>'verified_by', v_effect->>'verified_evidence_ref')
      ON CONFLICT (tenant_id, source_app, source_record_id) DO UPDATE SET
        source_version = EXCLUDED.source_version,
        visibility = EXCLUDED.visibility,
        status = EXCLUDED.status,
        finding_ref = COALESCE(EXCLUDED.finding_ref, ri.finding_ref),
        item = COALESCE(EXCLUDED.item, ri.item),
        severity = COALESCE(EXCLUDED.severity, ri.severity),
        verified_by = EXCLUDED.verified_by,
        verified_evidence_ref = EXCLUDED.verified_evidence_ref
      WHERE ri.source_version < EXCLUDED.source_version;
    ELSE
      RAISE EXCEPTION 'unknown_effect_kind';
    END IF;
  END IF;

  UPDATE public.integration_source_versions
     SET latest_version = r.source_version, updated_at = now()
   WHERE connection_id = r.connection_id AND source_record_id = r.source_record_id;

  UPDATE public.integration_inbox
     SET status = 'applied', outcome_code = v_outcome, attempts = attempts + 1,
         applied_at = now(), claimed_until = NULL
   WHERE id = r.id;
  RETURN jsonb_build_object('status', 'applied', 'outcome', v_outcome, 'service_visit_id', v_visit.id, 'instance_id', v_instance);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.integration_claim_inbox(p_limit integer, p_lease_seconds integer DEFAULT 300)
 RETURNS SETOF integration_inbox
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.integration_inbox i
     SET status = 'held', outcome_code = 'direction_disabled'
   WHERE i.status = 'received'
     AND NOT EXISTS (
       SELECT 1 FROM public.integration_direction_flags f
       WHERE f.tenant_id = i.tenant_id AND f.enabled
         AND f.direction = CASE i.producer WHEN 'autofilm' THEN 'film_to_labels' WHEN 'autocurb' THEN 'curb_to_labels' END
     );

  RETURN QUERY
  WITH picked AS (
    SELECT i.id
    FROM public.integration_inbox i
    WHERE i.status IN ('received','held')
      AND i.next_attempt_at <= now()
      AND (i.claimed_until IS NULL OR i.claimed_until <= now())
      AND EXISTS (
        SELECT 1 FROM public.integration_direction_flags f
        WHERE f.tenant_id = i.tenant_id AND f.enabled
          AND f.direction = CASE i.producer WHEN 'autofilm' THEN 'film_to_labels' WHEN 'autocurb' THEN 'curb_to_labels' END
      )
      AND NOT public.vehicle_history_flag(i.tenant_id, NULL, 'integration.apply_paused')
    ORDER BY i.received_at, i.id
    LIMIT GREATEST(1, LEAST(p_limit, 100))
    FOR UPDATE OF i SKIP LOCKED
  )
  UPDATE public.integration_inbox i
     SET claimed_until = now() + make_interval(secs => GREATEST(p_lease_seconds, 1)),
         status = 'received'
    FROM picked
   WHERE i.id = picked.id
  RETURNING i.*;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.integration_connection_secrets(p_connection_id uuid)
 RETURNS TABLE(key_id text, secret text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT k.key_id, s.decrypted_secret
  FROM public.integration_connection_keys k
  JOIN public.integration_connections c ON c.id = k.connection_id
  JOIN vault.decrypted_secrets s ON s.name = k.vault_secret_name
  WHERE k.connection_id = p_connection_id
    AND k.status IN ('active','retiring')
    AND (k.not_after IS NULL OR k.not_after > now())
    AND c.status = 'active';
$function$
;
CREATE OR REPLACE FUNCTION public.integration_delivery_allowed(p_tenant uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT NOT public.vehicle_history_flag(p_tenant, NULL, 'integration.delivery_paused');
$function$
;
CREATE OR REPLACE FUNCTION public.integration_fail_inbox(p_inbox_id uuid, p_error_code text, p_delay_seconds integer, p_dead boolean)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  UPDATE public.integration_inbox
     SET attempts = attempts + 1,
         outcome_code = left(p_error_code, 64),
         claimed_until = NULL,
         next_attempt_at = now() + make_interval(secs => GREATEST(p_delay_seconds, 0)),
         status = CASE WHEN p_dead THEN 'dead' ELSE status END
   WHERE id = p_inbox_id AND status IN ('received','held')
  RETURNING attempts;
$function$
;
CREATE OR REPLACE FUNCTION public.integration_key_secret(p_key_id text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'vault'
AS $function$
  SELECT s.decrypted_secret
  FROM public.integration_connection_keys k
  JOIN public.integration_connections c ON c.id = k.connection_id
  JOIN vault.decrypted_secrets s ON s.name = k.vault_secret_name
  WHERE k.key_id = p_key_id
    AND k.status IN ('active','retiring')
    AND (k.not_after IS NULL OR k.not_after > now())
    AND c.status = 'active'
  LIMIT 1;
$function$
;
CREATE OR REPLACE FUNCTION public.integration_quarantine(r integration_inbox, p_reason text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  INSERT INTO public.vehicle_identity_quarantine (tenant_id, raw_vin, reason, source_app, source_ref, inbox_id)
  SELECT r.tenant_id, COALESCE(r.vin, ''), p_reason, r.producer, r.source_record_id, r.id
  WHERE NOT EXISTS (SELECT 1 FROM public.vehicle_identity_quarantine q WHERE q.inbox_id = r.id AND q.status = 'open');
$function$
;
CREATE OR REPLACE FUNCTION public.integration_record_source_version(p_connection_id uuid, p_source_record_id text, p_version bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.integration_source_versions (connection_id, source_record_id, latest_version, updated_at)
  VALUES (p_connection_id, p_source_record_id, p_version, now())
  ON CONFLICT (connection_id, source_record_id) DO UPDATE
    SET latest_version = GREATEST(public.integration_source_versions.latest_version, EXCLUDED.latest_version),
        updated_at = now();
$function$
;
CREATE OR REPLACE FUNCTION public.integration_replay_inbox(p_tenant uuid, p_ids uuid[], p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_cap integer;
  v_n integer;
BEGIN
  IF NOT (public.vehicle_history_is_manager(p_tenant) OR public.vehicle_history_is_platform_admin() OR public.vehicle_history_is_service()) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 5 THEN RAISE EXCEPTION 'reason_required'; END IF;
  v_cap := (public.vehicle_history_effective_setting(p_tenant, NULL, 'integration.replay_max_batch')->>'value')::integer;
  IF cardinality(p_ids) > v_cap THEN RAISE EXCEPTION 'replay_batch_exceeds_cap: % > %', cardinality(p_ids), v_cap; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_ids) x WHERE NOT EXISTS (
       SELECT 1 FROM public.integration_inbox i WHERE i.id = x AND i.tenant_id = p_tenant AND i.status IN ('dead','unmatched'))) THEN
    RAISE EXCEPTION 'replay_scope_mismatch';
  END IF;
  UPDATE public.integration_inbox SET status = 'received', attempts = 0, next_attempt_at = now(), claimed_until = NULL,
         outcome_code = 'replayed'
   WHERE id = ANY (p_ids) AND tenant_id = p_tenant AND status IN ('dead','unmatched');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.vehicle_identity_quarantine SET status = 'resolved', resolution = 'replayed', resolved_by = (SELECT auth.uid()), resolved_at = now()
   WHERE inbox_id = ANY (p_ids) AND status = 'open';
  PERFORM public.vehicle_history_audit_write(p_tenant, 'integration.replay', 'integration_inbox', array_to_string(p_ids, ','), p_reason,
    NULL, jsonb_build_object('count', v_n));
  RETURN v_n;
END; $function$
;
CREATE OR REPLACE FUNCTION public.is_tenant_manager(_tenant_id uuid, _user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenant_members tm
    WHERE tm.tenant_id = _tenant_id
      AND tm.user_id = _user_id
      AND tm.role = ANY (ARRAY['owner'::text, 'admin'::text])
      AND tm.accepted_at IS NOT NULL
  );
$function$
;
CREATE OR REPLACE FUNCTION public.repair_items_record_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.repair_item_status_history (repair_item_id, tenant_id, from_status, to_status, source_version, evidence_ref)
    VALUES (NEW.id, NEW.tenant_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, NEW.source_version, NEW.verified_evidence_ref);
  END IF;
  RETURN NEW;
END; $function$
;
CREATE OR REPLACE FUNCTION public.set_tenant_id_vehicle_files()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.tenant_id IS NULL THEN
    NEW.tenant_id := public.current_tenant_id();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'append_only: % rows cannot be changed or deleted', TG_TABLE_NAME;
END; $function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_audit_write(p_tenant uuid, p_action text, p_entity_type text, p_entity_id text, p_reason text, p_before jsonb, p_after jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  INSERT INTO public.vehicle_history_audit (tenant_id, actor, action, entity_type, entity_id, reason, before, after)
  VALUES (p_tenant, (SELECT auth.uid()), p_action, p_entity_type, p_entity_id, p_reason, p_before, p_after);
$function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_effective_setting(p_tenant uuid, p_store uuid, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  k public.vehicle_history_setting_keys%ROWTYPE;
  v_vals jsonb[] := '{}';
  v_src text[] := '{}';
  v_row record;
  v_out jsonb;
  v_source text;
BEGIN
  SELECT * INTO k FROM public.vehicle_history_setting_keys WHERE key = p_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown_setting %', p_key; END IF;

  FOR v_row IN
    SELECT DISTINCT ON (s.scope_type) s.scope_type, s.value
    FROM public.vehicle_history_settings s
    WHERE s.key = p_key AND (
      s.scope_type = 'platform'
      OR (s.scope_type = 'tenant' AND s.scope_id = p_tenant)
      OR (s.scope_type = 'store' AND p_store IS NOT NULL AND s.scope_id = p_store AND s.tenant_id = p_tenant))
    ORDER BY s.scope_type, s.version DESC
  LOOP
    v_vals := v_vals || v_row.value;
    v_src := v_src || v_row.scope_type;
  END LOOP;

  IF cardinality(v_vals) = 0 THEN
    RETURN jsonb_build_object('value', k.safe_default, 'source', 'safe_default', 'policy_status', k.policy_status);
  END IF;
  -- An enable (all_true) needs the platform to say yes. With no platform row the
  -- safe default stands in for it, so a dealer cannot switch on a policy alone.
  IF k.combine = 'all_true' AND NOT ('platform' = ANY (v_src)) THEN
    v_vals := v_vals || k.safe_default;
    v_src := v_src || 'safe_default'::text;
  END IF;

  IF k.combine = 'any_true' THEN
    v_out := to_jsonb(EXISTS (SELECT 1 FROM unnest(v_vals) x WHERE x = 'true'::jsonb));
  ELSIF k.combine = 'all_true' THEN
    v_out := to_jsonb(NOT EXISTS (SELECT 1 FROM unnest(v_vals) x WHERE x <> 'true'::jsonb));
  ELSE
    v_out := to_jsonb((SELECT min((x #>> '{}')::integer) FROM unnest(v_vals) x));
  END IF;
  v_source := array_to_string(v_src, '+');
  RETURN jsonb_build_object('value', v_out, 'source', v_source, 'policy_status', k.policy_status);
END; $function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_flag(p_tenant uuid, p_store uuid, p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT (public.vehicle_history_effective_setting(p_tenant, p_store, p_key)->'value') = 'true'::jsonb;
$function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_is_manager(p_tenant uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.tenant_members m
    WHERE m.tenant_id = p_tenant AND m.user_id = (SELECT auth.uid())
      AND m.accepted_at IS NOT NULL AND m.role IN ('owner','admin'));
$function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_is_platform_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = (SELECT auth.uid()) AND r.role::text = 'admin');
$function$
;
CREATE OR REPLACE FUNCTION public.vehicle_history_is_service()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- current_user is the definer inside SECURITY DEFINER callers, so read the session
  -- role (SET ROLE by PostgREST) and the JWT claim instead.
  SELECT COALESCE(current_setting('role', true), '') = 'service_role'
      OR COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role';
$function$
;
CREATE OR REPLACE FUNCTION public.vehicle_instance_link_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (to_jsonb(NEW)->>'vehicle_instance_id') IS DISTINCT FROM (to_jsonb(OLD)->>'vehicle_instance_id')
     OR (to_jsonb(NEW)->>'vehicle_instance_link') IS DISTINCT FROM (to_jsonb(OLD)->>'vehicle_instance_link') THEN
    IF coalesce(current_setting('vehicle_instance.relink', true), '') <> 'on' THEN
      RAISE EXCEPTION 'vehicle_instance_link_immutable';
    END IF;
  END IF;
  RETURN NEW;
END; $function$
;
CREATE OR REPLACE FUNCTION public.vehicle_instance_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_row jsonb := to_jsonb(NEW); v_inst uuid;
BEGIN
  IF v_row->>'vehicle_instance_id' IS NOT NULL THEN RETURN NEW; END IF;
  v_inst := public.active_vehicle_instance((v_row->>'tenant_id')::uuid, v_row->>TG_ARGV[0]);
  IF v_inst IS NULL THEN RETURN NEW; END IF;
  RETURN jsonb_populate_record(NEW, jsonb_build_object(
    'vehicle_instance_id', v_inst, 'vehicle_instance_link', 'stamped'));
END; $function$
;
CREATE OR REPLACE FUNCTION public.vehicle_instances_custody_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE p public.vehicle_instances%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.previous_instance_id IS NOT NULL THEN
      SELECT * INTO p FROM public.vehicle_instances WHERE id = NEW.previous_instance_id;
      IF NOT FOUND OR p.tenant_id <> NEW.tenant_id OR p.vin <> NEW.vin OR p.status <> 'disposed' THEN
        RAISE EXCEPTION 'invalid_predecessor_episode';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.vin IS DISTINCT FROM OLD.vin
     OR NEW.previous_instance_id IS DISTINCT FROM OLD.previous_instance_id
     OR NEW.opened_reason IS DISTINCT FROM OLD.opened_reason
     OR (OLD.store_id IS NOT NULL AND NEW.store_id IS DISTINCT FROM OLD.store_id) THEN
    RAISE EXCEPTION 'episode_identity_immutable';
  END IF;
  IF OLD.custody_state IN ('delivered','transferred_out')
     AND (NEW.custody_state IS DISTINCT FROM OLD.custody_state OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'terminal_custody: % episode cannot change state', OLD.custody_state;
  END IF;
  IF OLD.status <> 'active' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'terminal_custody: % episode cannot reopen', OLD.status;
  END IF;
  IF (NEW.custody_state IS DISTINCT FROM OLD.custody_state OR NEW.status IS DISTINCT FROM OLD.status
      OR NEW.disposed_at IS DISTINCT FROM OLD.disposed_at OR NEW.disposition IS DISTINCT FROM OLD.disposition)
     AND COALESCE(current_setting('vehicle_history.custody_writer', true), '') <> 'on' THEN
    RAISE EXCEPTION 'custody_write_requires_rpc';
  END IF;
  RETURN NEW;
END; $function$
;
REVOKE ALL ON FUNCTION active_vehicle_instance(uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION current_tenant_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION has_role(uuid,app_role) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_apply_event(uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_claim_inbox(integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_connection_secrets(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_delivery_allowed(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_fail_inbox(uuid,text,integer,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_key_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_quarantine(integration_inbox,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_record_source_version(uuid,text,bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_replay_inbox(uuid,uuid[],text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION is_tenant_manager(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION repair_items_record_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION set_tenant_id_vehicle_files() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION update_updated_at_column() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_append_only() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_audit_write(uuid,text,text,text,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_effective_setting(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_flag(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_is_manager(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_is_platform_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_history_is_service() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_instance_link_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_instance_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION vehicle_instances_custody_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION active_vehicle_instance(uuid,text) TO anon;
GRANT EXECUTE ON FUNCTION active_vehicle_instance(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION active_vehicle_instance(uuid,text) TO public;
GRANT EXECUTE ON FUNCTION active_vehicle_instance(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION current_tenant_id() TO authenticated;
GRANT EXECUTE ON FUNCTION current_tenant_id() TO service_role;
GRANT EXECUTE ON FUNCTION has_role(uuid,app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION has_role(uuid,app_role) TO service_role;
GRANT EXECUTE ON FUNCTION integration_apply_event(uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION integration_claim_inbox(integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION integration_connection_secrets(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION integration_delivery_allowed(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION integration_fail_inbox(uuid,text,integer,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION integration_key_secret(text) TO service_role;
GRANT EXECUTE ON FUNCTION integration_quarantine(integration_inbox,text) TO service_role;
GRANT EXECUTE ON FUNCTION integration_record_source_version(uuid,text,bigint) TO service_role;
GRANT EXECUTE ON FUNCTION integration_replay_inbox(uuid,uuid[],text) TO service_role;
GRANT EXECUTE ON FUNCTION is_tenant_manager(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION is_tenant_manager(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION repair_items_record_status() TO anon;
GRANT EXECUTE ON FUNCTION repair_items_record_status() TO authenticated;
GRANT EXECUTE ON FUNCTION repair_items_record_status() TO public;
GRANT EXECUTE ON FUNCTION repair_items_record_status() TO service_role;
GRANT EXECUTE ON FUNCTION set_tenant_id_vehicle_files() TO service_role;
GRANT EXECUTE ON FUNCTION update_updated_at_column() TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_append_only() TO anon;
GRANT EXECUTE ON FUNCTION vehicle_history_append_only() TO authenticated;
GRANT EXECUTE ON FUNCTION vehicle_history_append_only() TO public;
GRANT EXECUTE ON FUNCTION vehicle_history_append_only() TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_audit_write(uuid,text,text,text,text,jsonb,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_effective_setting(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_flag(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_is_manager(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_is_platform_admin() TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_history_is_service() TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_instance_link_guard() TO anon;
GRANT EXECUTE ON FUNCTION vehicle_instance_link_guard() TO authenticated;
GRANT EXECUTE ON FUNCTION vehicle_instance_link_guard() TO public;
GRANT EXECUTE ON FUNCTION vehicle_instance_link_guard() TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_instance_stamp() TO anon;
GRANT EXECUTE ON FUNCTION vehicle_instance_stamp() TO authenticated;
GRANT EXECUTE ON FUNCTION vehicle_instance_stamp() TO public;
GRANT EXECUTE ON FUNCTION vehicle_instance_stamp() TO service_role;
GRANT EXECUTE ON FUNCTION vehicle_instances_custody_guard() TO anon;
GRANT EXECUTE ON FUNCTION vehicle_instances_custody_guard() TO authenticated;
GRANT EXECUTE ON FUNCTION vehicle_instances_custody_guard() TO public;
GRANT EXECUTE ON FUNCTION vehicle_instances_custody_guard() TO service_role;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenants FROM anon, authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.tenants TO anon;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.tenants TO authenticated;
ALTER TABLE public.tenant_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_members FROM anon, authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.tenant_members TO authenticated;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_roles FROM anon, authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.user_roles TO anon;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.user_roles TO authenticated;
ALTER TABLE public.vehicle_listings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_listings FROM anon, authenticated;
GRANT DELETE, INSERT, UPDATE ON public.vehicle_listings TO anon;
GRANT DELETE, INSERT, SELECT, UPDATE ON public.vehicle_listings TO authenticated;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicles FROM anon, authenticated;
ALTER TABLE public.vehicle_instances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_instances FROM anon, authenticated;
GRANT SELECT ON public.vehicle_instances TO authenticated;
ALTER TABLE public.vehicle_external_refs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_external_refs FROM anon, authenticated;
GRANT SELECT ON public.vehicle_external_refs TO authenticated;
ALTER TABLE public.integration_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_connections FROM anon, authenticated;
GRANT SELECT ON public.integration_connections TO authenticated;
ALTER TABLE public.integration_connection_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_connection_keys FROM anon, authenticated;
ALTER TABLE public.integration_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_inbox FROM anon, authenticated;
GRANT SELECT ON public.integration_inbox TO authenticated;
ALTER TABLE public.integration_source_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_source_versions FROM anon, authenticated;
ALTER TABLE public.integration_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_outbox FROM anon, authenticated;
GRANT SELECT ON public.integration_outbox TO authenticated;
ALTER TABLE public.integration_direction_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_direction_flags FROM anon, authenticated;
GRANT SELECT ON public.integration_direction_flags TO authenticated;
ALTER TABLE public.service_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_visits FROM anon, authenticated;
GRANT SELECT ON public.service_visits TO authenticated;
ALTER TABLE public.vehicle_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_files FROM anon, authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.vehicle_files TO authenticated;
ALTER TABLE public.inspection_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inspection_evidence FROM anon, authenticated;
GRANT SELECT ON public.inspection_evidence TO authenticated;
ALTER TABLE public.repair_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repair_items FROM anon, authenticated;
GRANT SELECT ON public.repair_items TO authenticated;
ALTER TABLE public.repair_item_status_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repair_item_status_history FROM anon, authenticated;
GRANT SELECT ON public.repair_item_status_history TO authenticated;
ALTER TABLE public.acquisition_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.acquisition_records FROM anon, authenticated;
ALTER TABLE public.vehicle_history_setting_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_history_setting_keys FROM anon, authenticated;
GRANT SELECT ON public.vehicle_history_setting_keys TO authenticated;
ALTER TABLE public.vehicle_history_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_history_settings FROM anon, authenticated;
GRANT SELECT ON public.vehicle_history_settings TO authenticated;
ALTER TABLE public.vehicle_history_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_history_audit FROM anon, authenticated;
GRANT SELECT ON public.vehicle_history_audit TO authenticated;
ALTER TABLE public.vehicle_identity_quarantine ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_identity_quarantine FROM anon, authenticated;
GRANT SELECT ON public.vehicle_identity_quarantine TO authenticated;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_log FROM anon, authenticated;
GRANT INSERT ON public.audit_log TO anon;
GRANT INSERT, REFERENCES, SELECT, TRIGGER ON public.audit_log TO authenticated;
DROP POLICY IF EXISTS "Admins delete tenants" ON public.tenants;
CREATE POLICY "Admins delete tenants" ON public.tenants AS PERMISSIVE FOR DELETE TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins read all tenants" ON public.tenants;
CREATE POLICY "Admins read all tenants" ON public.tenants AS PERMISSIVE FOR SELECT TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins update all tenants" ON public.tenants;
CREATE POLICY "Admins update all tenants" ON public.tenants AS PERMISSIVE FOR UPDATE TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role))
  WITH CHECK (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Members see their tenant" ON public.tenants;
CREATE POLICY "Members see their tenant" ON public.tenants AS PERMISSIVE FOR SELECT TO authenticated
  USING ((id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS "Owners can update their tenant" ON public.tenants;
CREATE POLICY "Owners can update their tenant" ON public.tenants AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.role = ANY (ARRAY['owner'::text, 'admin'::text])) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS "Admins delete members" ON public.tenant_members;
CREATE POLICY "Admins delete members" ON public.tenant_members AS PERMISSIVE FOR DELETE TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins insert members" ON public.tenant_members;
CREATE POLICY "Admins insert members" ON public.tenant_members AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins read all members" ON public.tenant_members;
CREATE POLICY "Admins read all members" ON public.tenant_members AS PERMISSIVE FOR SELECT TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins update all members" ON public.tenant_members;
CREATE POLICY "Admins update all members" ON public.tenant_members AS PERMISSIVE FOR UPDATE TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role))
  WITH CHECK (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Members see their own memberships" ON public.tenant_members;
CREATE POLICY "Members see their own memberships" ON public.tenant_members AS PERMISSIVE FOR SELECT TO authenticated
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR is_tenant_manager(tenant_id, ( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "Owners can invite members" ON public.tenant_members;
CREATE POLICY "Owners can invite members" ON public.tenant_members AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((tenant_id IN ( SELECT tm.tenant_id
   FROM tenant_members tm
  WHERE ((tm.user_id = ( SELECT auth.uid() AS uid)) AND (tm.role = ANY (ARRAY['owner'::text, 'admin'::text])) AND (tm.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS "Users can accept their own membership" ON public.tenant_members;
CREATE POLICY "Users can accept their own membership" ON public.tenant_members AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)))
  WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (role = ( SELECT tm.role
   FROM tenant_members tm
  WHERE (tm.id = tenant_members.id))) AND (tenant_id = ( SELECT tm.tenant_id
   FROM tenant_members tm
  WHERE (tm.id = tenant_members.id))) AND (user_id = ( SELECT tm.user_id
   FROM tenant_members tm
  WHERE (tm.id = tenant_members.id)))));
DROP POLICY IF EXISTS "Admins can view all roles" ON public.user_roles;
CREATE POLICY "Admins can view all roles" ON public.user_roles AS PERMISSIVE FOR SELECT TO public
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Users can view own roles" ON public.user_roles;
CREATE POLICY "Users can view own roles" ON public.user_roles AS PERMISSIVE FOR SELECT TO public
  USING ((( SELECT auth.uid() AS uid) = user_id));
DROP POLICY IF EXISTS "Admins can delete listings" ON public.vehicle_listings;
CREATE POLICY "Admins can delete listings" ON public.vehicle_listings AS PERMISSIVE FOR DELETE TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS "Tenant members insert listings" ON public.vehicle_listings;
CREATE POLICY "Tenant members insert listings" ON public.vehicle_listings AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((created_by = ( SELECT auth.uid() AS uid)) AND ((tenant_id IS NULL) OR (tenant_id = current_tenant_id()))));
DROP POLICY IF EXISTS "Tenant members update listings" ON public.vehicle_listings;
CREATE POLICY "Tenant members update listings" ON public.vehicle_listings AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((tenant_id = current_tenant_id()) OR ((tenant_id IS NULL) AND (created_by = ( SELECT auth.uid() AS uid))) OR has_role(( SELECT auth.uid() AS uid), 'admin'::app_role)));
DROP POLICY IF EXISTS "Tenant members view listings" ON public.vehicle_listings;
CREATE POLICY "Tenant members view listings" ON public.vehicle_listings AS PERMISSIVE FOR SELECT TO authenticated
  USING ((((tenant_id IS NULL) AND (created_by = ( SELECT auth.uid() AS uid))) OR (tenant_id = current_tenant_id())));
DROP POLICY IF EXISTS vehicle_instances_tenant_select ON public.vehicle_instances;
CREATE POLICY vehicle_instances_tenant_select ON public.vehicle_instances AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS vehicle_external_refs_tenant_select ON public.vehicle_external_refs;
CREATE POLICY vehicle_external_refs_tenant_select ON public.vehicle_external_refs AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS integration_connections_tenant_select ON public.integration_connections;
CREATE POLICY integration_connections_tenant_select ON public.integration_connections AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS integration_inbox_tenant_select ON public.integration_inbox;
CREATE POLICY integration_inbox_tenant_select ON public.integration_inbox AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS integration_outbox_tenant_select ON public.integration_outbox;
CREATE POLICY integration_outbox_tenant_select ON public.integration_outbox AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS integration_direction_flags_tenant_select ON public.integration_direction_flags;
CREATE POLICY integration_direction_flags_tenant_select ON public.integration_direction_flags AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS service_visits_tenant_select ON public.service_visits;
CREATE POLICY service_visits_tenant_select ON public.service_visits AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS "Tenant members delete vehicle_files" ON public.vehicle_files;
CREATE POLICY "Tenant members delete vehicle_files" ON public.vehicle_files AS PERMISSIVE FOR DELETE TO authenticated
  USING ((tenant_id = current_tenant_id()));
DROP POLICY IF EXISTS "Tenant members insert vehicle_files" ON public.vehicle_files;
CREATE POLICY "Tenant members insert vehicle_files" ON public.vehicle_files AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((tenant_id IS NULL) OR (tenant_id = current_tenant_id())));
DROP POLICY IF EXISTS "Tenant members update vehicle_files" ON public.vehicle_files;
CREATE POLICY "Tenant members update vehicle_files" ON public.vehicle_files AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((tenant_id = current_tenant_id()));
DROP POLICY IF EXISTS "Tenant members view vehicle_files" ON public.vehicle_files;
CREATE POLICY "Tenant members view vehicle_files" ON public.vehicle_files AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id = current_tenant_id()));
DROP POLICY IF EXISTS inspection_evidence_tenant_select ON public.inspection_evidence;
CREATE POLICY inspection_evidence_tenant_select ON public.inspection_evidence AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS repair_items_tenant_select ON public.repair_items;
CREATE POLICY repair_items_tenant_select ON public.repair_items AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS repair_item_status_history_tenant_select ON public.repair_item_status_history;
CREATE POLICY repair_item_status_history_tenant_select ON public.repair_item_status_history AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS "Platform admins read history setting keys" ON public.vehicle_history_setting_keys;
CREATE POLICY "Platform admins read history setting keys" ON public.vehicle_history_setting_keys AS PERMISSIVE FOR SELECT TO authenticated
  USING (has_role(( SELECT auth.uid() AS uid), 'admin'::app_role));
DROP POLICY IF EXISTS vehicle_history_settings_read ON public.vehicle_history_settings;
CREATE POLICY vehicle_history_settings_read ON public.vehicle_history_settings AS PERMISSIVE FOR SELECT TO authenticated
  USING (((scope_type = 'platform'::text) OR (tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL))))));
DROP POLICY IF EXISTS vehicle_history_audit_manager_select ON public.vehicle_history_audit;
CREATE POLICY vehicle_history_audit_manager_select ON public.vehicle_history_audit AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL) AND (tenant_members.role = ANY (ARRAY['owner'::text, 'admin'::text]))))));
DROP POLICY IF EXISTS vehicle_identity_quarantine_tenant_select ON public.vehicle_identity_quarantine;
CREATE POLICY vehicle_identity_quarantine_tenant_select ON public.vehicle_identity_quarantine AS PERMISSIVE FOR SELECT TO authenticated
  USING ((tenant_id IN ( SELECT tenant_members.tenant_id
   FROM tenant_members
  WHERE ((tenant_members.user_id = ( SELECT auth.uid() AS uid)) AND (tenant_members.accepted_at IS NOT NULL)))));
DROP POLICY IF EXISTS "Anon can insert shopper audit events" ON public.audit_log;
CREATE POLICY "Anon can insert shopper audit events" ON public.audit_log AS PERMISSIVE FOR INSERT TO anon
  WITH CHECK (((user_id IS NULL) AND (action = ANY (ARRAY['addendum_viewed'::text, 'addendum_consent_given'::text, 'addendum_signed'::text, 'listing_viewed'::text, 'vehicle_inquiry'::text]))));
DROP POLICY IF EXISTS "Audit log readable by admins, owner, or tenant members" ON public.audit_log;
CREATE POLICY "Audit log readable by admins, owner, or tenant members" ON public.audit_log AS PERMISSIVE FOR SELECT TO authenticated
  USING ((has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) OR (user_id = ( SELECT auth.uid() AS uid)) OR ((store_id IS NOT NULL) AND (store_id IN ( SELECT (tm.tenant_id)::text AS tenant_id
   FROM tenant_members tm
  WHERE ((tm.user_id = ( SELECT auth.uid() AS uid)) AND (tm.accepted_at IS NOT NULL)))))));
DROP POLICY IF EXISTS "Auth users can insert audit events" ON public.audit_log;
CREATE POLICY "Auth users can insert audit events" ON public.audit_log AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((((user_id IS NULL) OR (user_id = ( SELECT auth.uid() AS uid))) AND ((store_id IS NULL) OR has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) OR (store_id IN ( SELECT (tm.tenant_id)::text AS tenant_id
   FROM tenant_members tm
  WHERE ((tm.user_id = ( SELECT auth.uid() AS uid)) AND (tm.accepted_at IS NOT NULL)))))));
DROP TRIGGER IF EXISTS update_tenants_updated_at ON public.tenants;
CREATE TRIGGER update_tenants_updated_at BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS update_vehicle_listings_updated_at ON public.vehicle_listings;
CREATE TRIGGER update_vehicle_listings_updated_at BEFORE UPDATE ON public.vehicle_listings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS vehicle_instances_custody_guard ON public.vehicle_instances;
CREATE TRIGGER vehicle_instances_custody_guard BEFORE INSERT OR UPDATE ON public.vehicle_instances FOR EACH ROW EXECUTE FUNCTION vehicle_instances_custody_guard();
DROP TRIGGER IF EXISTS vehicle_instances_set_updated_at ON public.vehicle_instances;
CREATE TRIGGER vehicle_instances_set_updated_at BEFORE UPDATE ON public.vehicle_instances FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS integration_connections_set_updated_at ON public.integration_connections;
CREATE TRIGGER integration_connections_set_updated_at BEFORE UPDATE ON public.integration_connections FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_tenant_id_vehicle_files ON public.vehicle_files;
CREATE TRIGGER set_tenant_id_vehicle_files BEFORE INSERT OR UPDATE ON public.vehicle_files FOR EACH ROW EXECUTE FUNCTION set_tenant_id_vehicle_files();
DROP TRIGGER IF EXISTS vehicle_instance_link_guard ON public.inspection_evidence;
CREATE TRIGGER vehicle_instance_link_guard BEFORE UPDATE ON public.inspection_evidence FOR EACH ROW EXECUTE FUNCTION vehicle_instance_link_guard();
DROP TRIGGER IF EXISTS vehicle_instance_stamp ON public.inspection_evidence;
CREATE TRIGGER vehicle_instance_stamp BEFORE INSERT ON public.inspection_evidence FOR EACH ROW EXECUTE FUNCTION vehicle_instance_stamp('vin');
DROP TRIGGER IF EXISTS repair_items_set_updated_at ON public.repair_items;
CREATE TRIGGER repair_items_set_updated_at BEFORE UPDATE ON public.repair_items FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS repair_items_status_history ON public.repair_items;
CREATE TRIGGER repair_items_status_history AFTER INSERT OR UPDATE ON public.repair_items FOR EACH ROW EXECUTE FUNCTION repair_items_record_status();
DROP TRIGGER IF EXISTS repair_item_status_history_append_only ON public.repair_item_status_history;
CREATE TRIGGER repair_item_status_history_append_only BEFORE DELETE OR UPDATE ON public.repair_item_status_history FOR EACH ROW EXECUTE FUNCTION vehicle_history_append_only();
DROP TRIGGER IF EXISTS vehicle_history_settings_append_only ON public.vehicle_history_settings;
CREATE TRIGGER vehicle_history_settings_append_only BEFORE DELETE OR UPDATE ON public.vehicle_history_settings FOR EACH ROW EXECUTE FUNCTION vehicle_history_append_only();
DROP TRIGGER IF EXISTS vehicle_history_audit_append_only ON public.vehicle_history_audit;
CREATE TRIGGER vehicle_history_audit_append_only BEFORE DELETE OR UPDATE ON public.vehicle_history_audit FOR EACH ROW EXECUTE FUNCTION vehicle_history_append_only();
-- OMITTED trigger autospy_membership_generation on tenant_members (calls autospy_membership_generation_candidate, outside the integration closure)
-- OMITTED trigger enforce_seat_limit_tenant_members on tenant_members (calls enforce_seat_limit, outside the integration closure)
-- OMITTED policy autospy_boundary_autospy_grant_admin_select on tenant_members (its role exists only in production)
-- OMITTED policy autospy_boundary_autospy_grant_admin_update on tenant_members (its role exists only in production)
-- OMITTED policy autospy_boundary_autospy_runtime_select on tenant_members (its role exists only in production)
-- OMITTED trigger trg_prevent_tenant_member_self_escalation on tenant_members (calls prevent_tenant_member_self_escalation, outside the integration closure)
-- OMITTED trigger enforce_prep_gate_vehicle_listings on vehicle_listings (calls enforce_prep_gate, outside the integration closure)
-- OMITTED trigger mp_inv_vehicle_listings on vehicle_listings (calls mp_on_vehicle_listing_change, outside the integration closure)
-- OMITTED trigger set_tenant_id_vehicle_listings on vehicle_listings (calls set_tenant_id_on_insert, outside the integration closure)
-- OMITTED trigger trg_description_case_follow_listing on vehicle_listings (calls description_case_follow_listing_status, outside the integration closure)
-- OMITTED trigger trg_factory_sticker_on_listing_archive on vehicle_listings (calls factory_sticker_on_listing_archive, outside the integration closure)
-- OMITTED trigger trg_factory_sticker_on_listing_delete on vehicle_listings (calls factory_sticker_on_listing_archive, outside the integration closure)
-- OMITTED trigger trg_fire_recall_service_task on vehicle_listings (calls fire_recall_service_task, outside the integration closure)
-- OMITTED trigger trg_lifecycle_on_listing_delete on vehicle_listings (calls lifecycle_on_listing_delete, outside the integration closure)
-- OMITTED trigger trg_recall_unpublish_guard on vehicle_listings (calls unpublish_on_do_not_drive_recall, outside the integration closure)
-- OMITTED trigger trg_vehicle_listings_link_vf on vehicle_listings (calls link_vehicle_file_by_store, outside the integration closure)
-- OMITTED trigger trg_vehicle_listings_priced_columns_guard on vehicle_listings (calls vehicle_listings_guard_priced_columns, outside the integration closure)
-- OMITTED trigger vehicle_instance_on_listing_insert on vehicle_listings (calls vehicle_instance_on_listing_change, outside the integration closure)
-- OMITTED trigger vehicle_instance_on_listing_unarchive on vehicle_listings (calls vehicle_instance_on_listing_change, outside the integration closure)
-- OMITTED policy autospy_boundary_autospy_runtime_select on vehicle_listings (its role exists only in production)
-- OMITTED trigger vehicle_listings_reconciled_guard on vehicle_listings (calls vehicle_listings_reconciled_guard, outside the integration closure)
-- OMITTED trigger vehicle_listings_store_feed_guard on vehicle_listings (calls vehicle_listings_store_feed_guard, outside the integration closure)
-- OMITTED trigger trg_get_ready_on_episode on vehicle_instances (calls get_ready_on_episode_trigger, outside the integration closure)
-- OMITTED trigger audit_log_chain_before_insert on audit_log (calls _audit_chain_before_insert, outside the integration closure)
-- OMITTED trigger trg_evidence_append_only on audit_log (calls evidence_append_only_guard, outside the integration closure)
INSERT INTO public.vehicle_history_setting_keys SELECT * FROM json_populate_recordset(NULL::public.vehicle_history_setting_keys, '[{"key":"lifecycle.emergency_hold","value_type":"boolean","combine":"any_true","safe_default":false,"allowed_scopes":["platform","tenant","store"],"min_value":null,"max_value":null,"consumer":"vehicle_history_record_milestone, vehicle_history_resolve_reappearance","policy_status":"approved_default"}, 
 {"key":"service.attach_enabled","value_type":"boolean","combine":"all_true","safe_default":false,"allowed_scopes":["platform","tenant","store"],"min_value":null,"max_value":null,"consumer":"integration_apply_event (service visit path)","policy_status":"awaiting_approval"}, 
 {"key":"service.allow_service_only_vehicle","value_type":"boolean","combine":"all_true","safe_default":false,"allowed_scopes":["platform","tenant"],"min_value":null,"max_value":null,"consumer":"integration_apply_event (vehicle with no custody history at this dealer)","policy_status":"awaiting_approval"}, 
 {"key":"integration.apply_paused","value_type":"boolean","combine":"any_true","safe_default":false,"allowed_scopes":["platform","tenant"],"min_value":null,"max_value":null,"consumer":"integration_claim_inbox","policy_status":"approved_default"}, 
 {"key":"integration.delivery_paused","value_type":"boolean","combine":"any_true","safe_default":false,"allowed_scopes":["platform","tenant"],"min_value":null,"max_value":null,"consumer":"integration-dispatch via integration_delivery_allowed","policy_status":"approved_default"}, 
 {"key":"integration.outbound_capture_enabled","value_type":"boolean","combine":"all_true","safe_default":false,"allowed_scopes":["platform","tenant"],"min_value":null,"max_value":null,"consumer":"vehicle_history_record_milestone (outbox write)","policy_status":"awaiting_approval"}, 
 {"key":"integration.replay_max_batch","value_type":"integer","combine":"minimum","safe_default":25,"allowed_scopes":["platform","tenant"],"min_value":1,"max_value":500,"consumer":"integration_replay_inbox","policy_status":"awaiting_approval"}, 
 {"key":"access.prior_owner_keeps_transaction_records","value_type":"boolean","combine":"all_true","safe_default":false,"allowed_scopes":["platform","tenant"],"min_value":null,"max_value":null,"consumer":"vehicle_history_owner_view","policy_status":"awaiting_approval"}]') ON CONFLICT DO NOTHING;
