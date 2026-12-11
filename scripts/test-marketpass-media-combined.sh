#!/usr/bin/env bash
# Disposable, network-isolated PostgreSQL only. Never connects to a hosted DB.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MAJOR="${1:-16}"
case "$MAJOR" in 16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
command -v docker >/dev/null
docker image inspect "postgres:$MAJOR" >/dev/null || { echo "Preload postgres:$MAJOR locally first" >&2; exit 2; }
CID="$(docker run --pull=never --rm -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust --mount "type=bind,source=$ROOT,target=/workspace,readonly" "postgres:$MAJOR")"
trap 'docker rm -f "$CID" >/dev/null 2>&1 || true' EXIT
ready=0
for i in $(seq 1 60); do
 if docker exec "$CID" pg_isready -U postgres >/dev/null 2>&1 && docker exec "$CID" psql -X -U postgres -d postgres -Atc "SELECT 1" >/dev/null 2>&1; then ready=1; break; fi
 sleep 1
done
[ "$ready" = 1 ] || { echo "Disposable DB not ready" >&2; exit 1; }
sql(){ docker exec -i "$CID" psql -X -v ON_ERROR_STOP=1 -U postgres -d mp_combined "$@"; }
docker exec "$CID" createdb -U postgres mp_combined
sql -c 'SELECT version()'
sql -f /workspace/supabase/tests/marketpass_snapshot/00_stub.sql
# Test-only role stand-in; does not establish production auth semantics.
sql <<'SQL'
CREATE TYPE public.app_role AS ENUM ('admin','user');
CREATE TABLE public.mp_test_global_admins(id uuid PRIMARY KEY);
CREATE FUNCTION public.has_role(p_user uuid,p_role public.app_role) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_role='admin'::public.app_role AND EXISTS(SELECT 1 FROM public.mp_test_global_admins WHERE id=p_user) $$;
REVOKE ALL ON public.mp_test_global_admins FROM public,anon,authenticated,service_role,sandbox_exec;
SQL
sql -f /workspace/supabase/migrations/20261210110000_marketpass_snapshot_repository.sql
sql -f /workspace/supabase/migrations/20261210111000_marketpass_snapshot_lifecycle.sql
sql -f /workspace/supabase/migrations/20261210112000_marketpass_snapshot_publication.sql
sql -f /workspace/supabase/migrations/20261210113000_marketpass_media_catalog.sql
sql -f /workspace/supabase/migrations/20261210114000_marketpass_custody_binding.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/20_custody_binding.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/30_media_catalog.sql
sql -f /workspace/supabase/migrations/20261210115000_marketpass_media_review.sql
sql -f /workspace/supabase/migrations/20261210115100_marketpass_media_review_rpc.sql
sql -f /workspace/supabase/migrations/20261210115200_marketpass_media_delivery_versions.sql
sql -f /workspace/supabase/migrations/20261210115300_marketpass_delivery_review_fence.sql
sql -f /workspace/supabase/migrations/20261210115400_marketpass_media_assignment_candidate.sql
sql -f /workspace/supabase/migrations/20261210115500_marketpass_media_job_budget.sql
sql -f /workspace/supabase/migrations/20261210115600_marketpass_media_reservation_candidate.sql
sql -f /workspace/supabase/migrations/20261210115700_marketpass_media_worker_lease_candidate.sql
sql -f /workspace/supabase/migrations/20261210115800_marketpass_media_dispatch_candidate.sql
sql -f /workspace/supabase/migrations/20261210115900_marketpass_media_settlement_candidate.sql
sql -f /workspace/supabase/migrations/20261210115910_marketpass_media_release_candidate.sql
sql -f /workspace/supabase/migrations/20261210115920_marketpass_media_immutable_catalog_candidate.sql
sql -f /workspace/supabase/migrations/20261210115930_marketpass_media_digest_revocation_candidate.sql
sql -f /workspace/supabase/migrations/20261210116000_marketpass_snapshot_invalidation.sql
sql -f /workspace/supabase/migrations/20261210116100_marketpass_media_lifecycle_fence_candidate.sql
sql -f /workspace/supabase/migrations/20261210116200_marketpass_snapshot_hero_reference_candidate.sql
sql -f /workspace/supabase/migrations/20261210116300_marketpass_shared_hero_channel_candidate.sql
sql -f /workspace/supabase/migrations/20261210116400_marketpass_verified_object_registration_candidate.sql
sql -f /workspace/supabase/migrations/20261210116500_marketpass_appearance_evidence_candidate.sql
sql -f /workspace/supabase/migrations/20261210116600_marketpass_platform_diagnostics_candidate.sql
sql -f /workspace/supabase/migrations/20261210116700_marketpass_media_controls_candidate.sql
sql -f /workspace/supabase/migrations/20261210116800_marketpass_media_control_transactions_candidate.sql
sql -f /workspace/supabase/migrations/20261210116900_marketpass_dealer_preferences_candidate.sql
sql -f /workspace/supabase/migrations/20261210117000_marketpass_runtime_control_fence_candidate.sql
sql -f /workspace/supabase/migrations/20261210117100_marketpass_atomic_processing_fence_candidate.sql
sql -f /workspace/supabase/migrations/20261210117200_marketpass_private_gateway_candidate.sql
sql -f /workspace/supabase/migrations/20261210117300_marketpass_gateway_snapshot_fence_candidate.sql
sql -f /workspace/supabase/migrations/20261210117400_marketpass_result_intake_candidate.sql
sql -f /workspace/supabase/migrations/20261210117500_marketpass_local_rendition_release_candidate.sql
# Test-only: the ownership stub's tenant_members lacks the hosted role/accepted_at columns.
sql -c 'ALTER TABLE public.tenant_members ADD COLUMN IF NOT EXISTS role text, ADD COLUMN IF NOT EXISTS accepted_at timestamptz'
sql -f /workspace/supabase/migrations/20261210117600_marketpass_dealer_admin_authority_candidate.sql
sql -f /workspace/supabase/migrations/20261210119100_marketpass_assignment_control_fence_candidate.sql
sql -f /workspace/supabase/migrations/20261210119200_marketpass_lookup_inlining_candidate.sql
sql -f /workspace/supabase/migrations/20261210119300_marketpass_image_studio_write_candidate.sql
# Temp assertion helper and registration test share a single psql session.
sql -c "CREATE FUNCTION pg_temp.ok(p_cond boolean,p_name text) RETURNS void LANGUAGE plpgsql AS \$\$ BEGIN IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok  %',p_name; END \$\$" -f /workspace/supabase/tests/marketpass_snapshot/50_media_storage_registration_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/50_invalidation.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/60_media_control_transactions_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/61_dealer_preferences_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/62_runtime_control_fence_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/63_atomic_processing_fence_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/64_private_gateway_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/65_gateway_snapshot_fence_candidate.sql
# Regression R1: replay the previously replayable security-chain migrations.
# The approval definition and ACL must be identical after each transaction,
# and the actual provider quarantine/local-release fixtures must still pass.
approval_fingerprint(){ sql -Atq -c "SELECT md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) FROM pg_proc p WHERE p.oid='public.mp_media_approval_current(uuid,text,uuid,text,text)'::regprocedure"; }
APPROVAL_BEFORE="$(approval_fingerprint)"
[ -n "$APPROVAL_BEFORE" ] || { echo "Approval fingerprint missing" >&2; exit 1; }
for prefix in 110000 111000 112000 113000 114000 115920 115930 116000 116300 116400 116600 117000 117300; do
  files=("$ROOT"/supabase/migrations/20261210${prefix}_marketpass_*.sql)
  [ "${#files[@]}" -eq 1 ] && [ -f "${files[0]}" ] || { echo "Missing or ambiguous replay migration $prefix" >&2; exit 1; }
  sql -f "/workspace/supabase/migrations/$(basename "${files[0]}")"
  [ "$(approval_fingerprint)" = "$APPROVAL_BEFORE" ] || { echo "FAILED: approval security changed replaying $prefix" >&2; exit 1; }
done
# Targeted replay again in isolation, then run the actual behavior checks.
sql -f /workspace/supabase/migrations/20261210115930_marketpass_media_digest_revocation_candidate.sql
[ "$(approval_fingerprint)" = "$APPROVAL_BEFORE" ] || { echo "FAILED: approval security changed on repeat replay" >&2; exit 1; }
echo "Approval security definition and ACL preserved across supported replay subset"
# Reassert the final private invoker optimization after earlier definitions replay.
sql -f /workspace/supabase/migrations/20261210119200_marketpass_lookup_inlining_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/71_lookup_inlining_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/67_result_intake_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/68_local_rendition_release_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/70_dealer_admin_authority_candidate.sql
sql -f /workspace/supabase/tests/marketpass_snapshot/72_image_studio_write_candidate.sql
# Baseline concurrency uses fresh connection(s), inside the disposable container.
docker exec -w /workspace -e PGUSER=postgres "$CID" bash supabase/tests/marketpass_snapshot/40_concurrency.sh mp_combined
docker exec -w /workspace -e MP_DISPOSABLE_TEST=1 "$CID" bash supabase/tests/marketpass_snapshot/66_media_processing_concurrency.sh mp_combined
MP_DISPOSABLE_TEST=1 node "$ROOT/scripts/marketpass-media/test-runtime-http.mjs" "$CID"
echo "Combined initial application and included SQL checks passed on PG$MAJOR. This is not full production certification or replay certification."
