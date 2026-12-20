#!/usr/bin/env bash
# Times the one read a consumer makes (mp_read_rooftop_snapshot) on a scratch
# database holding N prepared vehicles across several tenants. A local, single
# machine measurement of the database step only: not a field measurement and
# not a page load. DISPOSABLE DATABASE ONLY.
set -euo pipefail
cd "$(dirname "$0")/../../.."
DB="${TEST_DB:-marketpass_snapshot_bench}"; N="${N:-5000}"; KB="${KB:-40}"
case "$DB" in *prod*|postgres) echo "refusing database name $DB" >&2; exit 2;; esac
P="psql -v ON_ERROR_STOP=1 -q -t -A"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d "$DB" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
for f in supabase/migrations/2026121011[0-6]000_marketpass_*.sql; do $P -d "$DB" -f "$f" >/dev/null 2>&1; done
$P -d "$DB" -v n="$N" -v kb="$KB" <<'SQL'
-- 10 tenants, one store each, :n vehicles spread across them, every one prepared.
INSERT INTO public.tenants SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid FROM generate_series(1, 10) g;
INSERT INTO public.dealer_groups (id, tenant_id, name) SELECT ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'G' FROM generate_series(1, 10) g;
INSERT INTO public.dealer_stores (id, group_id, tenant_id, display_name, status, subscription_status)
  SELECT ('20000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'Store', 'active', 'subscribed' FROM generate_series(1, 10) g;
CREATE TEMP TABLE v AS SELECT g, (g % 10) + 1 AS t, 'JN8AZ3CC0T' || lpad(g::text, 7, '0') AS vin FROM generate_series(1, :n) g;
INSERT INTO public.store_inventory (id, store_id, group_id, vin)
  SELECT ('30000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('20000000-0000-4000-8000-' || lpad(t::text, 12, '0'))::uuid, ('10000000-0000-4000-8000-' || lpad(t::text, 12, '0'))::uuid, vin FROM v;
INSERT INTO public.vehicle_instances (id, tenant_id, vin)
  SELECT ('40000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad(t::text, 12, '0'))::uuid, vin FROM v;
INSERT INTO public.mp_inventory_stays (id, inventory_id, tenant_id, store_id, vin, episode_key, instance_id)
  SELECT ('50000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('30000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad(t::text, 12, '0'))::uuid,
         ('20000000-0000-4000-8000-' || lpad(t::text, 12, '0'))::uuid, vin, 'e', ('40000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid FROM v;
INSERT INTO public.mp_snapshot_content (stay_id, revision, sha, contract_version, body, expires_at)
  SELECT ('50000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 1, md5(g::text) || md5(g::text), 'marketpass-shared-1.0.1',
         jsonb_build_object('contractVersion', 'marketpass-shared-1.0.1', 'vehicle', jsonb_build_object('vin', vin),
           'page', (SELECT jsonb_object_agg('k' || i, md5(i::text || g::text) || md5(g::text || i::text)) FROM generate_series(1, :kb * 14) i)),
         clock_timestamp() + interval '14 minutes' FROM v;
INSERT INTO public.mp_snapshot_state (stay_id, tenant_id, store_id, vin, revision, source_revision, publication_revision, media_revision, ready_sha, custody_seq)
  SELECT s.id, s.tenant_id, s.store_id, s.vin, 1, 's', 'p', 'none', c.sha, 0 FROM public.mp_inventory_stays s JOIN public.mp_snapshot_content c ON c.stay_id = s.id;
-- Some custody history per vehicle, all before the snapshot's fence would matter.
INSERT INTO public.mp_autofilm_rooftop_stores (autofilm_rooftop_id, tenant_id, store_id, enabled)
  SELECT ('e0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('20000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, true FROM generate_series(1, 10) g;
UPDATE public.mp_snapshot_controls SET serving_paused = false;
ANALYZE;
SELECT 'prepared vehicles: ' || count(*) || ', mean body bytes: ' || round(avg(octet_length(body::text))) FROM public.mp_snapshot_content;
SQL
# First call on a fresh connection (plan and catalog caches cold; the OS cache is not dropped).
for i in 1 2 3; do
  $P -d "$DB" -c "SELECT 'first call on a fresh connection, ms: ' || round((extract(epoch FROM clock_timestamp() - t0) * 1000)::numeric, 2) FROM (SELECT clock_timestamp() AS t0) a, LATERAL (SELECT count(*) FROM public.mp_read_rooftop_snapshot('e0000000-0000-4000-8000-000000000003', 'JN8AZ3CC0T000$((i))002') OFFSET 0) r"
done
$P -d "$DB" <<'SQL'
DO $$
DECLARE t0 timestamptz; ms numeric[] := '{}'; i integer; g integer; hit integer := 0; n integer; total integer;
BEGIN
  SELECT count(*) INTO total FROM public.mp_inventory_stays;
  FOR i IN 1..2000 LOOP
    g := 1 + (random() * (total - 1))::integer;
    t0 := clock_timestamp();
    SELECT count(*) INTO n FROM public.mp_read_rooftop_snapshot(('e0000000-0000-4000-8000-' || lpad(((g % 10) + 1)::text, 12, '0'))::uuid, 'JN8AZ3CC0T' || lpad(g::text, 7, '0'));
    ms := ms || (extract(epoch FROM clock_timestamp() - t0) * 1000)::numeric;
    hit := hit + n;
  END LOOP;
  RAISE NOTICE 'warm reads on one connection: 2000 calls, % hits, p50 % ms, p95 % ms, p99 % ms, max % ms', hit,
    round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY x) FROM unnest(ms) x)::numeric, 3),
    round((SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY x) FROM unnest(ms) x)::numeric, 3),
    round((SELECT percentile_cont(0.99) WITHIN GROUP (ORDER BY x) FROM unnest(ms) x)::numeric, 3),
    round((SELECT max(x) FROM unnest(ms) x)::numeric, 3);
  t0 := clock_timestamp();
  FOR i IN 1..500 LOOP
    PERFORM 1 FROM public.mp_read_rooftop_snapshot('e0000000-0000-4000-8000-000000000001', 'JN8AZ3CC0T9999999');
  END LOOP;
  RAISE NOTICE 'miss (VIN not prepared): mean % ms over 500 calls', round((extract(epoch FROM clock_timestamp() - t0) * 1000 / 500)::numeric, 3);
END $$;
SQL
$P -d postgres -c "DROP DATABASE IF EXISTS $DB"
