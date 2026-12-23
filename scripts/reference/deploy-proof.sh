#!/usr/bin/env bash
# Proves the bundled NHTSA index answers in the layout Supabase deploys:
# copies ONLY supabase/functions/instant-vin and supabase/functions/_shared into
# an empty directory (no data/reference), then resolves real ratings with Deno
# granted read access to that directory alone and no network.
#
#   DENO=deno [DENO_IMPORT_MAP=import_map.json] scripts/reference/deploy-proof.sh
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
DENO=${DENO:-deno}
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/functions"
cp -r "$REPO/supabase/functions/instant-vin" "$REPO/supabase/functions/_shared" "$T/functions/"
cat > "$T/probe.ts" <<'TS'
import { referenceDiagnostics, referenceHealth, referenceNhtsa, referenceRevision } from "./functions/instant-vin/reference/index.ts";
const cars = [
  { year: "2027", make: "INFINITI", model: "QX60", drive: "AWD", body: "SUV", doors: "5" },
  { year: "2027", make: "INFINITI", model: "QX65", drive: "AWD", body: "SUV", doors: "5" },
  { year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" },
  { year: "2026", make: "INFINITI", model: "QX80", drive: "4WD" },
];
const out = [];
for (const c of cars) {
  const t = performance.now();
  const r = await referenceNhtsa(c) as Record<string, any> | null;
  out.push({ car: `${c.year} ${c.make} ${c.model} ${c.drive}`, ms: +(performance.now() - t).toFixed(2), status: r?.status ?? null, ratings: r?.ratings ?? null, vehicleIds: r?.vehicleIds ?? null, dataset: r?.reference?.dataset ?? null });
}
let network = "not tried";
try { await fetch("https://api.nhtsa.gov/SafetyRatings/modelyear/2027?format=json"); network = "ALLOWED"; } catch (e) { network = `refused (${(e as Error).name})`; }
let dataDir = "absent";
try { await Deno.stat(new URL("./data/reference", import.meta.url)); dataDir = "PRESENT"; } catch (_e) { /* absent */ }
const ok = out.every((o) => o.status !== null) && network.startsWith("refused") && dataDir === "absent";
console.log(JSON.stringify({ ok, revision: referenceRevision(), out, health: referenceHealth().nhtsa, diagnostics: referenceDiagnostics(), network, repo_data_dir: dataDir }, null, 1));
if (!ok) Deno.exit(1);
TS
cd "$T"
echo "deploy tree: $(find functions -type f | wc -l) files, data/reference present: $(test -d data/reference && echo yes || echo no)"
"$DENO" run --no-prompt --no-remote ${DENO_IMPORT_MAP:+--import-map "$DENO_IMPORT_MAP"} --allow-read="$T" probe.ts
