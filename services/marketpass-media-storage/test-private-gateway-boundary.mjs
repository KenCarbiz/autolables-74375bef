// node services/marketpass-media-storage/test-private-gateway-boundary.mjs
// The private byte gateway while mp_authority_cap moves between its two authorization reads. Real gateway, runtime,
// signed verifier, billing authority and native service; the rows, clock and storage are synthetic.
import * as realPreview from "./admin-artwork-preview.mjs";
import { createDealerAdminGrantReader } from "./dealer-admin-authority.mjs";
import * as realHttp from "./runtime-http-handler.mjs";
import * as realRuntime from "./native-delivery-runtime.mjs";
import * as realAdapters from "./runtime-authority-adapters.mjs";
import { createNativeDeliveryRequest, verifyNativeDeliveryReply } from "./native-delivery-exchange.mjs";
import { ENVIRONMENT, NOW, ORIGIN, TEST_KEY, TEST_MEDIA_KEYS, createWorld, id, keyBytes, mutant, send } from "./native-delivery-test-fixtures.mjs";
import { createServerAuthorityPorts, mediaProofVerifierConfig, parseMediaProofKeys } from "./server-authority-ports.mjs";

let pass = 0, fail = 0, nonce = 1;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("✗", m); } };
const START = NOW + 9000, MOVES = NOW + 10000; // the cap is NOW+20s until MOVES, then NOW+40s

// One served request. between(w) runs after the first authorization, while the bytes are read.
async function serve(between, { before = () => {}, lane = "native", modules = {} } = {}) {
  const { http = realHttp, runtime = realRuntime, adapters = realAdapters, preview = realPreview } = modules;
  const w = createWorld(); w.now = START;
  // Placement authority that outlives the proof, so the cap is the earliest deadline, as it is for most requests.
  w.rows.authority.expires_at = w.rows.reference.authority_expires_at = new Date(NOW + 60000).toISOString();
  const readPrivate = async (...a) => { const found = await w.ports.readPrivate(...a); between(w); return found; };
  const issued = await (async () => {
    const service = realRuntime.createNativeDeliveryService(w.config, w.ports), key = { keyId: TEST_KEY.id, requestKey: keyBytes(TEST_KEY.requestKey) };
    const ask = async (target, stored) => { const request = await createNativeDeliveryRequest({ target, ...key, nowMs: w.now, nonce: id(7000 + nonce++) }); return verifyNativeDeliveryReply({ request, reply: await send(service, request), target, stored, responseKey: keyBytes(TEST_KEY.responseKey), nowMs: w.now }); };
    const a = await ask(w.target(), null); if (!a.ok) throw Error(a.reason);
    const d = await ask(w.deliverTarget(a.pins, a.pinsDigest), a.pins); if (!d.ok) throw Error(d.reason);
    return d.gateway;
  })();
  before(w);
  const request = new Request(ORIGIN + issued.path, { headers: issued.headers });
  if (lane === "native") return (await runtime.createNativeDeliveryService(w.config, { ...w.ports, readPrivate }).media(request)).status;
  const now = () => w.now, server = createServerAuthorityPorts({ execute: w.execute });
  const shared = {
    readBillingAuthority: adapters.createScopedBillingAuthority({ enabled: true }, { readVerifiedMapping: server.readVerifiedMapping, readAuthorityRows: server.readAuthorityRows, now }),
    readCurrentEvidence: server.readCurrentEvidence, queryPrimary: server.queryPrimary, readPrivate, sha256: w.ports.sha256, now,
  };
  // The existing v1 composition, without the native certification around it.
  if (lane === "v1") return (await http.createMarketpassHttpHandler({ enabled: true }, {
    ...shared, verifyRequest: adapters.createSignedMediaRequestVerifier(mediaProofVerifierConfig(parseMediaProofKeys(TEST_MEDIA_KEYS), ENVIRONMENT), { readCurrentGrant: server.readCurrentGrant, now }),
  })(request)).status;
  // The admin preview has a session instead of a proof, and its real grant reader says "now plus 30 seconds".
  const path = `/api/marketpass/admin/artwork-preview/${id(11)}`;
  const readAdminGrant = createDealerAdminGrantReader({ enabled: true }, {
    now, verifySession: async () => ({ verified: true, userId: id(30), sessionRevision: "s1", expiresAt: new Date(NOW + 600000).toISOString() }),
    queryPreviewGrant: async () => [{ tenant_id: id(1), store_id: id(2), stay_id: id(4), version_id: id(11), channel: "marketpass", profile: "wide-16x9", vin: "TESTCAR1234567890", role: "manager", grant_revision: w.rows.adminRevision ?? "a".repeat(64) }],
  });
  return (await preview.createAdminArtworkPreview({ enabled: true, origin: ORIGIN }, { ...shared, readAdminGrant })(new Request(ORIGIN + path, { headers: { "sec-fetch-site": "same-origin", authorization: `Bearer ${"t".repeat(24)}` } }), id(11))).status;
}
const moves = (w) => { w.now = MOVES; };
const grantEnds = (ms) => (w) => { w.rows.mediaGrant.expires_ms = String(ms); };

const GATEWAY = "private-media-gateway.mjs", RUNTIME = "runtime-delivery-adapter.mjs", ADAPTERS = "runtime-authority-adapters.mjs";
const HOLDS = ">clock()&&Date.parse(y[k])>=Date.parse(x[k]);";
const SECOND = ["const last=await authorize(request,deliveryVersionId,timed);", "const last=first;"];
const EQUAL = ["||!equal(first.scope,last.scope,authKeys)||!equal(first.row,last.row,rowKeys)", ""];
async function without(edits, run) {
  const m = await mutant(edits);
  try { return await run({ http: await m.load("runtime-http-handler.mjs"), runtime: m.runtime, adapters: await m.load(ADAPTERS), preview: await m.load("admin-artwork-preview.mjs") }); } finally { m.dispose(); }
}

for (const lane of ["native", "v1", "admin preview"]) {
  ok(await serve(() => {}, { lane }) === 200, `${lane}: nothing moves -> 200`);
  ok(await serve(moves, { lane }) === 200, `${lane}: the cap moves between the reads -> 200`);
  // Three places used to compare the deadline for equality. A proof is already capped when it is issued, so with a
  // proof only the billing revision moved; the admin preview has no proof and ran into all three.
  for (const [name, breaks, edits] of [
    ["the billing revision", true, [[ADAPTERS, "[...r.productIds].sort()\n", "[...r.productIds].sort(),expiresAt\n"]]],
    ["the gateway's equality", lane === "admin preview", [[GATEWAY, '"snapshotSha"];', '"snapshotSha","authorityExpiresAt"];']]],
    ["the runtime's scope revision", lane === "admin preview", [[RUNTIME, "...Object.values(bound)", "...Object.values(bound),authorityExpiresAt"]]],
  ]) ok(await without(edits, (modules) => serve(moves, { lane, modules })) === (breaks ? 404 : 200), `${lane}: old code, ${name} -> ${breaks ? 404 : 200}`);
}

// The admin preview never survived a moving clock, cap or no cap.
const tick = (w) => { w.now += 1; }, PREVIEW = [["admin-artwork-preview.mjs", "...Object.values(scope)])))", "...Object.values(scope),expiresAt])))"]];
ok(await serve(tick, { lane: "admin preview" }) === 200 && await without(PREVIEW, (modules) => serve(tick, { lane: "admin preview", modules })) === 404, "admin preview: one millisecond between the reads -> 200, old code 404");
ok(await serve((w) => { moves(w); w.rows.adminRevision = "b".repeat(64); }, { lane: "admin preview" }) === 404, "admin preview: role or rooftop permission changed -> 404");

for (const lane of ["native", "v1"]) {
  // Refused between the reads, each while the cap also moves. The last column removes what refuses it.
  for (const [name, between, before, guard] of [
    ["grant revoked", (w) => { moves(w); w.rows.mediaGrant.current = false; }, undefined, [GATEWAY, ...SECOND]],
    ["grant expired", (w) => { w.now = START + 4001; }, grantEnds(START + 4000), [GATEWAY, ...SECOND]],
    ["grant expired and then renewed", (w) => { w.now = START + 4001; grantEnds(NOW + 60000)(w); }, grantEnds(START + 4000), [GATEWAY, HOLDS, ">0&&Date.parse(y[k])>=Date.parse(x[k]);"]],
    ["grant cut short but still live", (w) => { moves(w); grantEnds(START + 4000)(w); }, undefined, [GATEWAY, HOLDS, ">clock();"]],
    ["rights cut short but still live", (w) => { moves(w); w.eligibleUntil = START + 4000; }, undefined, [GATEWAY, HOLDS, ">clock();"]],
    ["access revision changed", (w) => { moves(w); w.rows.mediaGrant.access_revision = "2"; }, undefined, [GATEWAY, ...SECOND]],
    ["store changed", (w) => { moves(w); w.rows.mediaGrant.store_id = id(99); }, undefined, [GATEWAY, ...SECOND]],
    ["custody changed", (w) => { moves(w); w.rows.reference.expected_custody_seq = "4"; }, undefined, [GATEWAY, ...EQUAL]],
    ["snapshot changed", (w) => { moves(w); w.rows.reference.expected_snapshot = "15"; }, undefined, [GATEWAY, ...EQUAL]],
  ]) {
    ok(await serve(between, { lane, before }) === 404, `${lane}: ${name} -> 404`);
    const extra = name === "grant expired" ? [[GATEWAY, HOLDS, ">0&&Date.parse(y[k])>=Date.parse(x[k]);"]] : [];
    ok(await without([guard, ...extra], (modules) => serve(between, { lane, before, modules })) === 200, `${lane}: ${name}, guard removed -> 200`);
  }
}
// The digest. Only v1 shows the gateway's own check alone: native certification refuses an unrecorded digest first.
const swapped = (w) => { moves(w); w.rows.reference.expected_object_sha = w.digests.photo; };
ok(await serve(swapped) === 404 && await serve(swapped, { lane: "v1" }) === 404, "object digest changed -> 404");
ok(await without([[GATEWAY, ...EQUAL]], (modules) => serve(swapped, { lane: "v1", modules })) === 200, "object digest changed, guard removed -> 200");

// Whatever second the first read falls on, the first deadline outlives the longest default request (8 s).
ok(Array.from({ length: 20000 }, (_, i) => Math.floor((NOW + i + 30000) / 20000) * 20000 - (NOW + i)).every((left) => left > 8000), "the cap is always more than 8 s ahead");
console.log(`private gateway boundary: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
