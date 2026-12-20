#!/usr/bin/env bash
# Network-isolated, disposable PostgreSQL benchmark; no hosted connections.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MAJOR="${1:-17}"
case "$MAJOR" in 16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
docker image inspect "postgres:$MAJOR" >/dev/null
CID="$(docker run --pull=never --rm -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust --mount "type=bind,source=$ROOT,target=/workspace,readonly" "postgres:$MAJOR")"
trap 'docker rm -f "$CID" >/dev/null 2>&1 || true' EXIT
ready=0
for i in $(seq 1 60); do
 if docker exec "$CID" pg_isready -U postgres >/dev/null 2>&1 && docker exec "$CID" psql -X -U postgres -d postgres -Atc "SELECT 1" >/dev/null 2>&1; then ready=1; break; fi
 sleep 1
done
[ "$ready" = 1 ]
docker exec "$CID" createdb -U postgres mp_perf
sql(){ docker exec -i "$CID" psql -X -v ON_ERROR_STOP=1 -U postgres -d mp_perf "$@"; }
sql -f /workspace/supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null
sql -f /workspace/supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
sql -f /workspace/supabase/tests/marketpass_artwork_exchange/00_entitlements_stub.sql >/dev/null
for file in "$ROOT"/supabase/migrations/20261210*_marketpass_*.sql; do
 sql -f "/workspace/supabase/migrations/$(basename "$file")" >/dev/null
done
sql -f /workspace/supabase/tests/marketpass_snapshot/71_lookup_inlining_candidate.sql
sql -f /workspace/supabase/tests/marketpass_performance/00_fixture.sql >/dev/null
sql -f /workspace/supabase/tests/marketpass_performance/40_bench_populate.sql >/dev/null
sql -c "SELECT version()"
counts="$(sql -At -c "SELECT (SELECT count(*) FROM public.mp_inventory_stays)||':'||(SELECT count(*) FROM public.mp_media_renditions)||':'||(SELECT count(*) FROM public.mp_media_delivery_heads)||':'||(SELECT count(*) FROM public.mp_media_result_intake)||':'||(SELECT count(*) FROM cert3.bench)")"
echo "Fixture stays:renditions:heads:quarantine:bench = $counts"
[ "$counts" = "5000:5000:5000:1000:4000" ] || { echo "FAILED: benchmark fixture incomplete" >&2; exit 1; }
# Parameterized production-shaped single-row query; one client; prepared protocol.
docker exec -i "$CID" sh -c 'cat > /tmp/lookup.pgb' <<'PG'
\set id random(1,4000)
SELECT t AS tt,s AS ss,stay AS st,sett AS se,v AS vv,bg AS bb FROM cert3.bench WHERE id=:id \gset
SELECT * FROM public.mp_private_rendition_lookup_candidate(:tt::uuid,:ss::uuid,:st::uuid,'marketpass','wide-16x9','policy',:se,:vv::uuid,'factory',repeat('e',64),repeat('d',64),:bb) \gset
PG
docker exec -e PGOPTIONS="-c search_path=pg_catalog" -w /tmp "$CID" pgbench -U postgres -n -M prepared -c 1 -j 1 -t 1500 -f lookup.pgb -l --log-prefix=mp_lookup mp_perf
docker exec "$CID" sh -c 'cat /tmp/mp_lookup.*' | awk '{print $3/1000}' | sort -n | awk '
 {a[NR]=$1} END {
  if(NR!=1500){print "FAILED: incomplete benchmark samples";exit 1}
  p95=a[int((NR*95+99)/100)]
  printf "n=%d p50=%.3f p95=%.3f p99=%.3f max=%.3f ms\n",NR,a[int((NR*50+99)/100)],p95,a[int((NR*99+99)/100)],a[NR]
  if(p95>=10){print "FAILED: local p95 target <10 ms";exit 1}
  print "PASS: disposable lookup target; hosted latency not certified"
 }'
