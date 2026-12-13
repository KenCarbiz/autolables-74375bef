// Scratch PostgreSQL + TypeScript certification of the OEM runtime boundary.
// Runs after combined_live_chevrolet_fixture.ts and the proposed nightly
// controls in disposable autospy_test. All VINs, stores and certification
// rows are SYNTHETIC: this proves the gate, not real INFINITI decoding.
import { liveChevroletDashboardRequest } from "../../../src/lib/autospy/liveChevroletDashboardRequest.ts";
import { NO_CAPABILITIES } from "../../../src/lib/autospy/contracts.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const q = (s: unknown) => "'" + String(s).replaceAll("'", "''") + "'";
const j = (v: unknown) => q(JSON.stringify(v)) + "::jsonb";
const arr = (v: unknown[]) => "ARRAY[" + v.map(q).join(",") + "]::text[]";
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("FAILED: " + message);
  console.log("ok  " + message);
}
async function sql(statement: string): Promise<string> {
  const cmd = new Deno.Command("psql", { args: ["-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-p", "5432", "-U", "postgres", "-d", "autospy_test", "-c", statement],
    stdout: "piped", stderr: "piped" });
  const r = await cmd.output();
  if (!r.success) throw Error(new TextDecoder().decode(r.stderr));
  return new TextDecoder().decode(r.stdout).trim();
}
async function refused(statement: string): Promise<boolean> {
  try { await sql(statement); return false; } catch { return true; }
}

const tag = "oem-runtime";
const tenant = crypto.randomUUID(), store = crypto.randomUUID(), sibling = crypto.randomUUID(), watch = crypto.randomUUID();
const owner = crypto.randomUUID(), ownerMember = crypto.randomUUID(), gm = crypto.randomUUID(), member = crypto.randomUUID();
const contract = await sql("SELECT contract_ref FROM public.autospy_v2_license WHERE provider='marketcheck';");
check(contract.length > 0, tag + " shared scratch license from the Chevrolet fixture is present");
const decoder = "infiniti-fixture-decoder", chevroletDecoder = "chevrolet-fixture-decoder";
const infinitiBuild = { year: 2026, make: "INFINITI", model: "QX60", trim: "AUTOGRAPH", drivetrain: "AWD", powertrain: "gas V6", body_type: "suv" };
const chevyBuild = { year: 2026, make: "CHEVROLET", model: "Silverado 1500", trim: "LT", drivetrain: "4WD", powertrain: "gas V8", body_type: "crew cab short bed" };
const vins = ["5N1ZZZZ00TC900001", "5N1ZZZZ00TC900002"], ids = vins.map(() => crypto.randomUUID());
const until = new Date(Date.now() + 86_400_000).toISOString();
const observed = new Date(Date.now() - 120_000).toISOString();

// The grant is provisioned through the real employee-grant lifecycle by an
// authenticated owner identity, exactly like the morning fixtures.
await sql("INSERT INTO public.tenants(id) VALUES (" + q(tenant) + ");" +
  "INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES (" + [q(store), q(tenant), q("active")].join(",") + "),(" + [q(sibling), q(tenant), q("active")].join(",") + ");" +
  "INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES (" + [q(ownerMember), q(tenant), q(owner), q("owner"), "now()-interval '1 day'"].join(",") + "),(" +
  [q(member), q(tenant), q(gm), q("general_manager"), "now()-interval '1 day'"].join(",") + ");" +
  "INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES (" +
  [q(tenant), q(store), q("INFINITI"), q("autospy"), q("active"), q(until), q("operator_pilot")].join(",") + ");" +
  "INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES (" + [q(watch), q(tenant), q(store), q("INFINITI"), q("active")].join(",") + ");" +
  "UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';");
await sql("SELECT set_config('request.jwt.claims'," + q(JSON.stringify({ sub: owner })) + ",true);" +
  "SELECT public.autospy_management_grant_provision_candidate(" + [q(tenant), q(store), q("INFINITI"), q(member) + "::uuid", q("read_management"),
  "now()+interval '1 day'", "0", q(crypto.randomUUID()) + "::uuid", q("Synthetic INFINITI fixture explicit employee grant")].join(",") + ");");
// Sibling store inventory under the same tenant must never cross into scope.
await sql("INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw) VALUES (" +
  ["gen_random_uuid()", q(tenant), q(sibling), q("5N1ZZZZ00TC909999"), "60000", q("new"), q("active"), q("2026 INFINITI QX60"), j({ build: infinitiBuild })].join(",") + ");");
for (let i = 0; i < vins.length; i++) {
  await sql("INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw) VALUES (" +
    [q(ids[i]), q(tenant), q(store), q(vins[i]), String(61000 + i * 1000), q("new"), q("active"), q("2026 INFINITI QX60"), j({ build: infinitiBuild })].join(",") + ");");
  check(await sql("SELECT public.autospy_v2_cache_put(" + [q(vins[i]), q(decoder), q("fixture-build-v1"), q("qx60-autograph-awd"), arr(["PKG-AUTOGRAPH"])].join(",") + ");") === "t",
    tag + " synthetic INFINITI factory evidence cached under its own decoder revision");
}
await sql("INSERT INTO public.autospy_own_price_admission_candidate(tenant_id,store_id,listing_id,vin,advertised_cents,observed_at,expires_at,source_receipt,price_basis) VALUES (" +
  [q(tenant), q(store), q(ids[0]), q(vins[0]), "6100000", q(observed), q(until), q("synthetic-infiniti-receipt-0"), q("advertised_cash")].join(",") + ");");
// A Chevrolet unit at the INFINITI rooftop is classified, so it is neither
// ranked as INFINITI nor counted as unclassified.
await sql("INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw) VALUES (" +
  ["gen_random_uuid()", q(tenant), q(store), q("1GCZZZZ00TF990001"), "48000", q("new"), q("active"), q("2026 Chevrolet Silverado 1500"), j({ build: chevyBuild })].join(",") + ");");

const runtime = (oem: string, ref = contract, dec: string | null = decoder) =>
  sql("SELECT public.autospy_v2_oem_runtime_candidate(" + [q(oem), q(ref), dec === null ? "NULL" : q(dec)].join(",") + ");");
const bridge = (oem = "INFINITI", dec = decoder, user = gm, at = store) =>
  sql("SELECT public.autospy_live_inventory_bridge_candidate(" + [q(user) + "::uuid", q(tenant) + "::uuid", q(at) + "::uuid", q(oem), q(contract), q(dec)].join(",") + ");");
const lease = (packet: { watchlistVersion: number; watchlistFingerprint: string }) =>
  sql("SELECT public.autospy_live_dashboard_lease_candidate(" + [q(gm) + "::uuid", q(tenant) + "::uuid", q(store) + "::uuid", q("INFINITI"), q(contract),
    String(packet.watchlistVersion) + "::bigint", q(packet.watchlistFingerprint)].join(",") + ");");
const nightly = () => sql("SELECT public.autospy_v2_nightly_scope_candidate(" + q(watch) + "::uuid," + q(contract) + ",false)->>'reason';");

check(JSON.parse(await runtime("CHEVROLET")).basis === "original_chevrolet_path", tag + " Chevrolet keeps its original runtime path");
check(await runtime("INFINITI") === "" && await runtime("NISSAN") === "" && await runtime("INFINITI", contract, null) === "",
  tag + " INFINITI and unknown OEMs have no runtime basis without their own certification");
check(await bridge() === "" && await bridge("INFINITI", chevroletDecoder) === "", tag + " uncertified INFINITI read returns nothing, even with Chevrolet's decoder");
check(await nightly() === "watchlist_unavailable", tag + " uncertified INFINITI watchlist cannot enter nightly collection");

const certify = (oem: string, dec: string, matches = 3, mismatches = 1, expires = "now()+interval '30 days'") =>
  sql("INSERT INTO public.autospy_v2_oem_runtime_certification_candidate(oem,contract_ref,decoder_revision,evidence_manifest_sha256," +
    "expected_match_vins,expected_mismatch_vins,certified_by,certified_at,expires_at) VALUES (" +
    [q(oem), q(contract), q(dec), q("a".repeat(64)), String(matches), String(mismatches), q(gm), "now()-interval '1 minute'", expires].join(",") + ") RETURNING id;");
check(await refused("SELECT 1 FROM (VALUES(1)) v; " + "INSERT INTO public.autospy_v2_oem_runtime_certification_candidate(oem,contract_ref,decoder_revision,evidence_manifest_sha256,expected_match_vins,expected_mismatch_vins,certified_by,certified_at,expires_at) VALUES ('CHEVROLET'," + q(contract) + "," + q(chevroletDecoder) + "," + q("a".repeat(64)) + ",3,1," + q(gm) + ",now(),now()+interval '1 day');"),
  tag + " certification table cannot hold a Chevrolet row (Chevrolet is not re-certified here)");
check(await refused("SELECT 1; " + "INSERT INTO public.autospy_v2_oem_runtime_certification_candidate(oem,contract_ref,decoder_revision,evidence_manifest_sha256,expected_match_vins,expected_mismatch_vins,certified_by,certified_at,expires_at) VALUES ('INFINITI'," + q(contract) + "," + q(decoder) + "," + q("a".repeat(64)) + ",2,0," + q(gm) + ",now(),now()+interval '1 day');"),
  tag + " certification requires matching and deliberately mismatching sample VINs");
check(await refused("SELECT 1; " + "INSERT INTO public.autospy_v2_oem_runtime_certification_candidate(oem,contract_ref,decoder_revision,evidence_manifest_sha256,expected_match_vins,expected_mismatch_vins,certified_by,certified_at,expires_at) VALUES ('INFINITI'," + q(contract) + "," + q(decoder) + "," + q("a".repeat(64)) + ",3,1," + q(gm) + ",now(),now()+interval '365 days');"),
  tag + " certification lifetime is bounded");

const certId = await certify("INFINITI", decoder);
check(await refused("SELECT 1; INSERT INTO public.autospy_v2_oem_runtime_certification_candidate(oem,contract_ref,decoder_revision,evidence_manifest_sha256,expected_match_vins,expected_mismatch_vins,certified_by,certified_at,expires_at) VALUES ('INFINITI'," + q(contract) + ",'other-decoder'," + q("b".repeat(64)) + ",3,1," + q(gm) + ",now(),now()+interval '1 day');"),
  tag + " only one live certification per OEM");
check(JSON.parse(await runtime("INFINITI")).certificationId === certId && await runtime("INFINITI", contract, chevroletDecoder) === "",
  tag + " certification admits exactly its own decoder revision");
check(await bridge("INFINITI", chevroletDecoder) === "", tag + " Chevrolet decoder still cannot read INFINITI evidence after certification");

const packet = JSON.parse(await bridge());
check(packet.state === "ready" && packet.scope.oem === "INFINITI" && packet.own.length === 2 && packet.unclassifiedOwnInventory === 0,
  tag + " certified INFINITI read covers exactly the store's new INFINITI inventory");
check(packet.own.every((r: { vin: string; factory: { vin: string } | null }) => vins.includes(r.vin) && r.factory?.vin === r.vin),
  tag + " factory evidence comes from the INFINITI decoder revision only");
check(packet.own.filter((r: { priceObservedAt: string | null }) => r.priceObservedAt !== null).length === 1,
  tag + " unadmitted own price stays unobserved");
check(Date.parse(packet.licenseExpiresAt) <= Date.parse(await sql("SELECT expires_at FROM public.autospy_v2_oem_runtime_certification_candidate WHERE id=" + q(certId) + ";")),
  tag + " response lifetime cannot outlive the certification");
check(await bridge("CHEVROLET", chevroletDecoder) === "", tag + " INFINITI store without Chevrolet entitlement exposes no Chevrolet read");
check(await bridge("INFINITI", decoder, crypto.randomUUID()) === "", tag + " INFINITI read still requires an explicit employee grant");
check(JSON.parse(await lease(packet)).validUntil !== undefined, tag + " certified INFINITI response lease is issued");
check(await nightly() === "selection_unavailable", tag + " certified INFINITI watchlist proceeds to the ordinary competitor-selection gate");

const infinitiEnv: Record<string, string> = { AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED: "true",
  AUTOSPY_LIVE_INFINITI_READ_ENABLED: "true", AUTOSPY_V2_INFINITI_CONTRACT_REF: contract, AUTOSPY_LIVE_INFINITI_DECODER_REVISION: decoder };
const chevroletOnlyEnv: Record<string, string> = { AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_LIVE_CHEVROLET_READ_ENABLED: "true",
  AUTOSPY_V2_CERTIFIED_CONTRACT_REF: contract, AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: chevroletDecoder };
let calls = 0;
const request = (env: Record<string, string>, oems: string[], oem: unknown = "INFINITI") =>
  liveChevroletDashboardRequest({ op: "live_chevrolet_dashboard", tenantId: tenant, rooftopId: store, oem }, "scratch-infiniti-gm", {
    now: () => new Date(), getEnv: (key) => env[key],
    authenticate: async (token, requested) => token === "scratch-infiniti-gm" && requested.tenantId === tenant && requested.rooftopId === store ?
      { userId: gm, tenantId: tenant, rooftopId: store, caps: { ...NO_CAPABILITIES, available: true, canViewReports: true, canViewComparisons: true, oems } } : null,
    rpc: async (name, args) => {
      calls++;
      const value = name === "autospy_live_inventory_bridge_candidate" ?
        await bridge(String(args.p_oem), String(args.p_decoder)) :
        name === "autospy_live_dashboard_lease_candidate" ?
          await lease({ watchlistVersion: Number(args.p_watchlist_version), watchlistFingerprint: String(args.p_watchlist_fingerprint) }) : "";
      return { data: value ? JSON.parse(value) : null, error: null };
    },
  });
check((await request(chevroletOnlyEnv, ["INFINITI"])).status === 404 && calls === 0, tag + " Chevrolet configuration never configures an INFINITI request");
const switchedOff = { ...infinitiEnv }; delete switchedOff.AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED;
check((await request(switchedOff, ["INFINITI"])).status === 404 && calls === 0, tag + " INFINITI runtime switch defaults off");
check((await request(infinitiEnv, ["CHEVROLET"])).status === 404 && calls === 0, tag + " INFINITI request requires the caller's INFINITI entitlement");
check((await request(infinitiEnv, ["INFINITI"], "NISSAN")).status === 404 && calls === 0, tag + " unsupported OEM is refused before authentication");
const served = await request(infinitiEnv, ["INFINITI"]);
check(served.status === 200 && "schema" in served.body && served.body.scope.oem === "INFINITI" && served.body.totals.inventory === 2,
  tag + " authenticated INFINITI dashboard served through actual SQL bridge and lease");

check(await refused("UPDATE public.autospy_v2_oem_runtime_certification_candidate SET expires_at=expires_at+interval '1 day' WHERE id=" + q(certId) + ";"),
  tag + " certification expiry cannot be extended in place");
await sql("UPDATE public.autospy_v2_oem_runtime_certification_candidate SET revoked_at=now(),revoked_by=" + q(gm) + ",revoke_reason='scratch revocation' WHERE id=" + q(certId) + ";");
check(await bridge() === "" && await lease(packet) === "" && await nightly() === "watchlist_unavailable",
  tag + " revocation stops INFINITI reads, leases and nightly scope immediately");
check(await refused("UPDATE public.autospy_v2_oem_runtime_certification_candidate SET revoke_reason='rewritten' WHERE id=" + q(certId) + ";") &&
  await refused("DELETE FROM public.autospy_v2_oem_runtime_certification_candidate WHERE id=" + q(certId) + ";"),
  tag + " certification history is append-only");
check((await request(infinitiEnv, ["INFINITI"])).status !== 200, tag + " revoked INFINITI request is not served");
// Certificate replacement: a packet read under certificate A must never be
// leased under certificate B, even for the same contract and decoder.
const certB = await certify("INFINITI", decoder);
check(certB !== certId && await lease(packet) === "", tag + " packet read under revoked certificate A is refused under replacement certificate B");
const packetB = JSON.parse(await bridge());
check(packetB.state === "ready" && packetB.watchlistVersion === packet.watchlistVersion && packetB.watchlistFingerprint !== packet.watchlistFingerprint,
  tag + " bridge fingerprint binds the certification record, not only the watchlist and license");
check(JSON.parse(await lease(packetB)).validUntil !== undefined, tag + " packet read under certificate B is leased under certificate B");
await sql("UPDATE public.autospy_v2_oem_runtime_certification_candidate SET revoked_at=now(),revoked_by=" + q(gm) + ",revoke_reason='scratch replacement' WHERE id=" + q(certB) + ";");
const certC = await certify("INFINITI", "infiniti-fixture-decoder-2");
check(certC !== certB && await lease(packetB) === "" && await lease(packet) === "" && await bridge() === "",
  tag + " a certificate for a different decoder leases no packet read under the original decoder");
for (const vin of vins) await sql("SELECT public.autospy_v2_cache_put(" + [q(vin), q("infiniti-fixture-decoder-2"), q("fixture-build-v2"), q("qx60-autograph-awd"), arr(["PKG-AUTOGRAPH"])].join(",") + ");");
const packetC = JSON.parse(await bridge("INFINITI", "infiniti-fixture-decoder-2"));
check(packetC.state === "ready" && packetC.watchlistFingerprint !== packetB.watchlistFingerprint && JSON.parse(await lease(packetC)).validUntil !== undefined,
  tag + " the new decoder's own packet is leased only under its own certificate");
check(await sql("SELECT NOT has_function_privilege('service_role','public.autospy_v2_oem_runtime_candidate(text,text,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.autospy_v2_oem_runtime_candidate(text,text,text)','EXECUTE') AND NOT has_table_privilege('authenticated','public.autospy_v2_oem_runtime_certification_candidate','SELECT') AND NOT has_table_privilege('service_role','public.autospy_v2_oem_runtime_certification_candidate','INSERT');") === "t",
  tag + " no application grant on certification records or runtime basis");
console.log("PASS OEM runtime boundary: INFINITI admitted only under its own synthetic certification; Chevrolet unchanged");
