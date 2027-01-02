#!/usr/bin/env bash
# Pure local media tests; no database, credentials, provider or deployment.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
node --version
# Full image decode needs sharp (CI: npm install --prefix /tmp/alx-sharp sharp). Fails closed if absent.
export ALX_SHARP_MODULE="${ALX_SHARP_MODULE:-/tmp/alx-sharp/node_modules/sharp/dist/index.cjs}"
dir=services/marketpass-media-storage
tests=(
 test-admin-artwork-preview.mjs
 test-admin-command-routes.mjs
 test-manual-artwork-intake.mjs
 test-manual-intake-runtime.mjs
 test-appearance-identity.mjs
 test-artwork-exchange-runtime.mjs
 test-artwork-reference-exchange.mjs
 test-classify-artwork.mjs
 test-composition-contract.mjs
 test-cross-platform-artwork.mjs
 test-dealer-admin-authority.mjs
 test-dealer-preferences.mjs
 test-delivery-selection.mjs
 test-destination-delivery.mjs
 test-destination-byte-authority.mjs
 test-destination-runtime-authority.mjs
 test-diagnostics-projection.mjs
 test-generation-provider-adapter.mjs
 test-generation-worker-retention.mjs
 test-image-decoder.mjs
 test-effective-controls.mjs
 test-inventory-preparation.mjs
 test-media-usage.mjs
 test-national-artwork-coverage.mjs
 test-private-media-gateway.mjs
 test-customer-room-native-private-gateway.mjs
 test-private-storage-adapter.mjs
 test-private-storage-chain.mjs
 test-private-storage.mjs
 test-regional-library-plan.mjs
 test-regional-rooftops.mjs
 test-regional-season.mjs
 test-runtime-authority-adapters.mjs
 test-runtime-delivery-adapter.mjs
 test-server-authority-ports.mjs
 test-seasonal-preparation-plan.mjs
 test-showroom-branding.mjs
 test-staging-intake-project-identity.mjs
 test-vin-artwork-command.mjs
 test-historical-lineage.mjs
 test-native-delivery-app.mjs
 test-native-delivery-authority.mjs
 test-native-delivery-exchange.mjs
 test-private-gateway-boundary.mjs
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
echo "== clean-start planner and readiness == "
node --test scripts/marketpass-media/test-clean-start-coverage-plan.mjs scripts/marketpass-media/test-clean-start-readiness-preview.mjs
MARKETPASS_NATIVE_PROFILE_MANIFEST=scripts/marketpass-media/native-screen-profiles-r2.pinned.json node --test scripts/marketpass-media/test-clean-start-coverage-plan.mjs scripts/marketpass-media/test-clean-start-readiness-preview.mjs
echo "${#tests[@]} media test files passed. Mock ports are not production integration."
