#!/usr/bin/env bash
# Two actual PostgreSQL sessions. Invoked ONLY inside the disposable combined runner.
set -euo pipefail
[[ "$#" -eq 1 && "$1" = mp_combined && "$MP_DISPOSABLE_TEST" = 1 ]] || { echo "Disposable combined harness required" >&2; exit 2; }
unset PGHOSTADDR PGSERVICE PGSERVICEFILE
export PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres PGDATABASE=mp_combined
export PGOPTIONS="-c statement_timeout=30000 -c lock_timeout=20000 -c idle_in_transaction_session_timeout=30000"
P=(psql -X -qAt -v ON_ERROR_STOP=1)
sql(){ "${P[@]}" "$@"; }
[[ "$(sql -c "SELECT to_regclass('public.mp_test_global_admins') IS NOT NULL")" = t ]] || exit 2
TMP=$(mktemp -d)
HOLDER= CONTENDER=
cleanup(){
  exec 3>&- || true
  if [[ -n "$HOLDER" ]]; then kill "$HOLDER" 2>/dev/null || true; wait "$HOLDER" 2>/dev/null || true; fi
  if [[ -n "$CONTENDER" ]]; then kill "$CONTENDER" 2>/dev/null || true; wait "$CONTENDER" 2>/dev/null || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT
assert(){ [[ "$1" = "$2" ]] || { echo "FAILED $3: expected $2 got $1" >&2; exit 1; }; echo "ok  $3"; }
# Isolated synthetic scopes, one per scenario. No real dealership or provider.
sql <<'SQL'
CREATE TABLE public.mp_test_media_race_fixture (
 name text PRIMARY KEY,tenant uuid NOT NULL,store uuid NOT NULL,stay uuid NOT NULL,instance uuid NOT NULL,job uuid,lease uuid);
REVOKE ALL ON public.mp_test_media_race_fixture FROM public,anon,authenticated,service_role,sandbox_exec;
INSERT INTO public.mp_test_global_admins(id) VALUES('66000000-0000-4000-8000-000000000001');
DO $$
DECLARE nm text; t uuid; st uuid; grp uuid; inv uuid; vi uuid; stay uuid; j uuid; l uuid;
BEGIN
 UPDATE public.mp_media_platform_control SET revision=21,enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton;
 FOREACH nm IN ARRAY ARRAY['reserve','cap','claim','dispatch','freeze','suspend','preference','sale','intent-first','pause'] LOOP
  t:=gen_random_uuid();st:=gen_random_uuid();grp:=gen_random_uuid();inv:=gen_random_uuid();vi:=gen_random_uuid();j:=NULL;l:=NULL;
  INSERT INTO public.tenants(id) VALUES(t);
  INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Race group');
  INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Race store','active','subscribed');
  INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,'1HGCM82633A004352','used');
  INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,'1HGCM82633A004352');
  stay:=public.mp_open_stay(t,st,inv,vi,'race-'||nm);
  IF stay IS NULL OR NOT public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1') THEN RAISE EXCEPTION 'race fixture failed'; END IF;
  INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,paid_generation,marketpass,used_enhancement)
    VALUES(t,st,7,true,true,true,true,true);
  INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,season_mode,channels)
    VALUES(t,st,3,21,7,'original','actual-enhanced','original','year-round',ARRAY['marketpass']);
  INSERT INTO public.mp_media_budgets(tenant_id,store_id,period_start,cap_cents,enabled) VALUES(t,st,'2026-12-01',100,true);
  IF nm NOT IN ('reserve','cap') THEN
   j:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,'2026-12-01',repeat('a',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:21:7:3',100,'marketpass','actual-enhanced');
   IF j IS NULL THEN RAISE EXCEPTION 'reserve fixture failed %',nm; END IF;
   IF nm<>'claim' THEN l:=public.mp_claim_media_job(t,st,j,300); IF l IS NULL THEN RAISE EXCEPTION 'claim fixture failed %',nm; END IF; END IF;
  END IF;
  INSERT INTO public.mp_test_media_race_fixture VALUES(nm,t,st,stay,vi,j,l);
 END LOOP;
END $$;
SQL
scope(){ IFS='|' read -r T S ST VI J L < <(sql -F '|' -c "SELECT tenant,store,stay,instance,job,lease FROM public.mp_test_media_race_fixture WHERE name='$1'"); }
reserve(){ echo "SELECT 'result:'||coalesce(public.mp_reserve_controlled_media_job_candidate('$T','$S','$ST','2026-12-01',repeat('$1',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:21:7:3',100,'marketpass','actual-enhanced')::text,'null');"; }
claim(){ echo "SELECT 'result:'||coalesce(public.mp_claim_media_job('$T','$S','$J',300)::text,'null');"; }
dispatch(){ echo "SELECT 'result:'||public.mp_stage_media_dispatch('$T','$S','$J','$L','synthetic-no-network','$1')::text;"; }
freeze(){ echo "UPDATE public.mp_media_budgets SET frozen=true WHERE tenant_id='$T' AND store_id='$S' AND period_start='2026-12-01';"; }
admin="SET LOCAL request.jwt.claims = '{\"sub\":\"66000000-0000-4000-8000-000000000001\"}';"
await_true(){
 local query="$1" desc="$2"
 for i in $(seq 1 100); do
  if [[ "$(sql -c "$query")" = t ]]; then return; fi
  sleep 0.05
 done
 echo "FAILED did not observe $desc" >&2
 cat "$TMP/holder.out" "$TMP/contender.out" >&2 || true
 exit 1
}
race(){
 local first="$1" second="$2" label="$3"
 rm -f "$TMP/fifo"; mkfifo "$TMP/fifo"; : > "$TMP/holder.out"; : > "$TMP/contender.out"
 PGAPPNAME=mp_media_race_holder "${P[@]}" < "$TMP/fifo" > "$TMP/holder.out" 2>&1 & HOLDER=$!
 exec 3>"$TMP/fifo"
 printf '%s\n' 'BEGIN;' "$first" "SELECT 'holder_ready';" >&3
 await_true "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='mp_media_race_holder' AND state='idle in transaction' AND query LIKE '%holder_ready%')" "$label holder transaction"
 PGAPPNAME=mp_media_race_contender "${P[@]}" -c "BEGIN; $second COMMIT;" > "$TMP/contender.out" 2>&1 3>&- & CONTENDER=$!
 await_true "SELECT EXISTS(SELECT 1 FROM pg_stat_activity c JOIN pg_stat_activity h ON h.pid=ANY(pg_blocking_pids(c.pid)) WHERE c.application_name='mp_media_race_contender' AND h.application_name='mp_media_race_holder')" "$label actual blocked contender"
 printf '%s\n' 'COMMIT;' >&3; exec 3>&-
 wait "$HOLDER" || { cat "$TMP/holder.out"; exit 1; }; HOLDER=
 wait "$CONTENDER" || { cat "$TMP/contender.out"; exit 1; }; CONTENDER=
 R1=$(sed -n 's/^result://p' "$TMP/holder.out")
 R2=$(sed -n 's/^result://p' "$TMP/contender.out")
 echo "ok  $label observed real transaction blocking"
}
ledger(){ sql -c "SELECT reserved_cents||'|'||settled_cents||'|'||(SELECT count(*) FROM public.mp_media_budget_events WHERE tenant_id='$T' AND event_kind='reserve')||'|'||(SELECT count(*) FROM public.mp_media_jobs WHERE tenant_id='$T') FROM public.mp_media_budgets WHERE tenant_id='$T'"; }
no_intent(){ assert "$(sql -c "SELECT dispatch_key IS NULL FROM public.mp_media_jobs WHERE id='$J'")" t "$1 no dispatch written"; assert "$(ledger)" '100|0|1|1' "$1 reservation preserved"; }
scope reserve
race "$(reserve a)" "$(reserve a)" "duplicate reservation"
[[ "$R1" =~ ^[0-9a-f-]{36}$ ]] || exit 1
assert "$R2" "$R1" "same identity returns same job"
assert "$(ledger)" '100|0|1|1' "one reservation event"
scope cap
race "$(reserve a)" "$(reserve b)" "competing reservations at cap"
[[ "$R1" =~ ^[0-9a-f-]{36}$ ]] || exit 1
assert "$R2" null "second reservation exceeds budget"
assert "$(ledger)" '100|0|1|1' "cap is not exceeded"
scope claim
race "$(claim)" "$(claim)" "competing worker claims"
[[ "$R1" =~ ^[0-9a-f-]{36}$ ]] || exit 1
assert "$R2" null "second worker denied"
assert "$(sql -c "SELECT attempt||'|'||lease_token FROM public.mp_media_jobs WHERE id='$J'")" "1|$R1" "one lease and attempt"
scope dispatch
race "$(dispatch first-intent)" "$(dispatch second-intent)" "competing dispatch intents"
assert "$R1|$R2" 'true|false' "only first dispatch intent committed"
assert "$(sql -c "SELECT dispatch_key FROM public.mp_media_jobs WHERE id='$J'")" first-intent "first intent preserved"
scope freeze
race "$(freeze)" "$(dispatch freeze-race)" "budget freeze before intent"
assert "$R2" false "frozen budget blocks waiting worker"
no_intent freeze
scope suspend
race "UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id='$S';" "$(dispatch suspend-race)" "subscription suspension before intent"
assert "$R2" false "suspension blocks waiting worker"
no_intent suspension
scope preference
race "$admin SELECT public.mp_set_dealer_media_preferences_candidate('$T','$S',21,7,3,'original','original','original','year-round',ARRAY['marketpass'],'synthetic race');" "$(dispatch preference-race)" "preference change before intent"
assert "$R2" false "old settings block waiting worker"
no_intent preference
assert "$(sql -c "SELECT count(*) FROM public.mp_dealer_media_preference_audit WHERE tenant_id='$T' AND revision=4")" 1 "preference audit recorded"
scope sale
race "SET LOCAL ROLE service_role; SELECT public.vehicle_history_record_milestone('$VI','sold',clock_timestamp(),NULL,'integration',NULL,NULL);" "$(dispatch sale-race)" "sale before intent"
assert "$R2" false "sold vehicle blocks waiting worker"
no_intent sale
assert "$(sql -c "SELECT custody_state FROM public.vehicle_instances WHERE id='$VI'")" sold "custody transition recorded"
scope intent-first
race "$(dispatch already-staged)" "$(freeze)" "intent before freeze"
assert "$R1" true "authorized intent committed before freeze"
assert "$(sql -c "SELECT dispatch_key FROM public.mp_media_jobs WHERE id='$J'")" already-staged "uncertain intent remains"
assert "$(sql -c "SELECT public.mp_cancel_undispatched_media_job('$T','$S','$J')")" f "uncertain charge cannot be released"
assert "$(ledger)" '100|0|1|1' "uncertain reservation retained"
scope pause
race "$admin SELECT public.mp_set_platform_media_controls_candidate(21,'{\"enabled\":false,\"preparation\":false,\"paid_generation\":false,\"delivery\":false}'::jsonb,'synthetic pause race');" "$(dispatch global-pause-race)" "global pause before intent"
assert "$R2" false "global pause blocks waiting worker"
no_intent pause
assert "$(sql -c "SELECT count(*) FROM public.mp_media_control_audit WHERE scope='platform' AND revision=22")" 1 "platform pause audit recorded"
echo "10 controlled media concurrency scenarios passed; no external provider or network dispatch."
