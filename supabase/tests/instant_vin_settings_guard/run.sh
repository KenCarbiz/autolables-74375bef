#!/usr/bin/env bash
# Runs the proposed Instant VIN settings guard against throwaway databases on a
# scratch PostgreSQL 16. Never point it at a hosted database. Usage:
#   PGHOST=127.0.0.1 PGPORT=55443 PGUSER=postgres supabase/tests/instant_vin_settings_guard/run.sh
# Two parts: 20261223090200 on 0093 alone (10_behaviour.sql), then the guard
# after the follow-up, in the order 0093 -> instant_vin_decode_claims ->
# 20261223090100 -> 20261223090200 -> 20261223100000 (20_followup.sql).
set -euo pipefail
cd "$(dirname "$0")"
DB="ivguard_$$"
DB2="ivguard_followup_$$"
RAW="$(mktemp)"
cleanup() { dropdb --if-exists "$DB" >/dev/null 2>&1 || true; dropdb --if-exists "$DB2" >/dev/null 2>&1 || true; rm -f "$RAW"; }
trap cleanup EXIT
createdb "$DB"
out=$(psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$DB" -f ../instant_vin_admin_controls/00_stub.sql -f 10_behaviour.sql 2>&1 \
  | sed -E "s/^psql:[^ ]* (NOTICE|WARNING):  //" | grep -v -E "^$|^t$|^void$|skipping" || true)
echo "$out"
if echo "$out" | grep -q -E "FAIL|ERROR"; then exit 1; fi

# The statements 20_followup.sql puts between "MARK <id> BEGIN" and
# "MARK <id> END expect=<n> tenant=<uuid> :: <label>": exactly n warnings, each
# with the guard's text for that tenant and its detail line.
warnings() {
  local on=0 details=0 line rest id expect tenant label n w
  local -a seen=()
  while IFS= read -r line; do
    if [[ "$line" == *"NOTICE:  MARK "*" BEGIN" ]]; then on=1; seen=(); details=0; continue; fi
    if [[ "$line" == *"NOTICE:  MARK "*" END expect="* ]]; then
      rest=${line#*NOTICE:  MARK }; id=${rest%% *}
      rest=${rest#*END expect=}; expect=${rest%% *}
      rest=${rest#*tenant=}; tenant=${rest%% *}
      label=${rest#*:: }
      n=0
      for w in ${seen[@]+"${seen[@]}"}; do
        if [[ "$w" == *"WARNING:  instant_vin_settings_change_refused: settings.instant_vin of tenant $tenant kept as it was" ]]; then n=$((n + 1)); fi
      done
      if [ "$n" = "$expect" ] && [ "${#seen[@]}" = "$expect" ] && [ "$details" = "$expect" ]; then
        echo "PASS $id $label (warnings: $expect)"
      else
        echo "FAIL $id $label: expected $expect, saw ${#seen[@]} warning(s), $n with the guard's text for tenant $tenant, $details with its detail"
      fi
      on=0; continue
    fi
    if [ "$on" = 1 ]; then
      if [[ "$line" == *"WARNING:  "* ]]; then seen+=("$line"); fi
      if [[ "$line" == "DETAIL:  change it through instant_vin_admin_set_rooftop, instant_vin_admin_set_store or as a platform admin" ]]; then details=$((details + 1)); fi
    fi
  done < "$1"
}

echo "== the guard after the follow-up (00_stub + 20_followup)"
createdb "$DB2"
psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$DB2" -f ../instant_vin_admin_controls/00_stub.sql -f 20_followup.sql > "$RAW" 2>&1 || true
out2=$( { sed -E "s/^psql:[^ ]* (NOTICE|WARNING):  //" "$RAW" | grep -E "^(PASS|FAIL|NOTE)|ERROR:" || true; warnings "$RAW"; } )
echo "$out2"
if echo "$out2" | grep -q -E "FAIL|ERROR"; then exit 1; fi
if ! grep -q "MARK W13 END" "$RAW"; then echo "FAIL 20_followup.sql did not run to its end"; exit 1; fi
printf '%s\n%s\n' "$out" "$out2" | grep -c "^PASS" | sed 's/^/PASS count: /'
