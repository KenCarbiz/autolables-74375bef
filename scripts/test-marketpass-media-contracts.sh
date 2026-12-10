#!/usr/bin/env bash
# Pure local media tests; no database, credentials, provider or deployment.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
node --version
dir=supabase/functions/marketpass-media-storage
tests=(
 test-appearance-identity.mjs
 test-classify-artwork.mjs
 test-dealer-preferences.mjs
 test-delivery-selection.mjs
 test-diagnostics-projection.mjs
 test-effective-controls.mjs
 test-inventory-preparation.mjs
 test-media-usage.mjs
 test-private-media-gateway.mjs
 test-runtime-delivery-adapter.mjs
 test-runtime-authority-adapters.mjs
 test-private-storage-adapter.mjs
 test-private-storage.mjs
 test-regional-season.mjs
 test-regional-library-plan.mjs
 test-seasonal-preparation-plan.mjs
 test-showroom-branding.mjs
 test-vin-artwork-command.mjs
 test-cross-platform-artwork.mjs
 test-artwork-reference-exchange.mjs
 test-artwork-exchange-runtime.mjs
)
# Fail closed if a new isolated test is added without registration here.
shopt -s nullglob
found=()
for f in "$dir"/test-*.mjs; do
  # Database-backed tests are run by their own scripts, not here.
  case "$f" in *-integration.mjs) continue;; esac
  found+=("$f")
done
[ "${#found[@]}" -eq "${#tests[@]}" ] || { echo "Media test inventory changed; review runner" >&2; exit 1; }
for test in "${tests[@]}"; do
  echo "== $test =="
  node "$dir/$test"
done
echo "${#tests[@]} media test files passed. Mock ports are not production integration."
