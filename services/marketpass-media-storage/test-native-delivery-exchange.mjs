// node services/marketpass-media-storage/test-native-delivery-exchange.mjs
// The signed wire, the HTTP handlers and the byte gateway end to end over synthetic
// rows, real Web Crypto and the existing v1 modules. No network, database or real key.
import { readFileSync } from "node:fs";
import { createArtworkReferenceProducer } from "./artwork-reference-exchange.mjs";
import { parseArtworkExchangeKeys } from "./artwork-exchange-runtime.mjs";
import { buildFixtures, render } from "./build-native-delivery-fixtures.mjs";
import * as real from "./native-delivery-exchange.mjs";
import { SIGNED_REFUSALS } from "./native-delivery-contract.mjs";
import * as realRuntime from "./native-delivery-runtime.mjs";
import { NOW, ORIGIN, TEST_KEY, createWorld, id, keyBytes, mutant, send } from "./native-delivery-test-fixtures.mjs";
import { syntheticWebp } from "./webp-inspect.mjs";

let pass = 0, fail = 0, nonce = 1;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("✗", m); } };
const requestKey = keyBytes(TEST_KEY.requestKey), responseKey = keyBytes(TEST_KEY.responseKey);
const ask = (target) => real.createNativeDeliveryRequest({ target, keyId: TEST_KEY.id, requestKey, nowMs: NOW, nonce: id(5000 + nonce++) });
const check = (c, x = real) => x.verifyNativeDeliveryReply({ responseKey, nowMs: NOW, ...c });
const json = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));

// A consumer that already holds its pins, then whatever happens next.
async function ready(world = {}, runtime = realRuntime) {
  const w = createWorld(world), service = runtime.createNativeDeliveryService(w.config, w.ports), target = w.target(), request = await ask(target);
  const v = await check({ request, reply: await send(service, request), target });
  if (!v.ok) throw Error(`authorize: ${v.reason}`);
  const deliver = async () => { const t = w.deliverTarget(v.pins, v.pinsDigest), q = await ask(t), reply = await send(service, q); return { target: t, stored: v.pins, request: q, reply, verdict: reply && await check({ request: q, reply, target: t, stored: v.pins }) }; };
  const media = (g, over = {}) => service.media(new Request(over.url ?? ORIGIN + g.path, { method: over.method ?? "GET", headers: over.headers ?? g.headers }));
  return { w, service, pins: v.pins, digest: v.pinsDigest, deliver, media };
}

// Envelope to verified bytes, through the existing gateway path.
for (const world of [{}, { lighting: "dusk", position: "right", layout: "07-dealership" }, { condition: "used" }]) {
  const r = await ready(world), { verdict } = await r.deliver();
  ok(verdict.ok && verdict.kind === "delivery" && verdict.publicationAuthorized === false, "delivery verified");
  const m = await r.media(verdict.gateway), body = Buffer.from(await m.arrayBuffer());
  ok(m.status === 200 && m.headers.get("cache-control").includes("no-store") && body.equals(Buffer.from(r.w.bytes)), "gateway serves exactly the pinned bytes, uncached");
  ok((await r.media(verdict.gateway, { headers: {} })).status === 404, "no bytes without the signed proof");
  ok((await r.media(verdict.gateway, { url: ORIGIN + r.pins.rendition.versionId })).status === 404, "no bytes at another path");
  ok((await r.media(verdict.gateway, { url: `${ORIGIN}${verdict.gateway.path.replace(id(11), id(97))}` })).status === 404, "a proof does not open another version");
}

// What the byte gateway refuses after a valid envelope was issued.
const BYTES = [
  ["background revoked after the envelope", (w) => { w.rows.digests.get(w.digests.background).revoked = true; }],
  ["composition digest revoked after the envelope", (w) => { w.rows.digests.get(w.digests.composition).revoked = true; }],
  ["composition digest flagged a calibration render after the envelope", (w) => { w.rows.digests.get(w.digests.composition).calibration = true; }],
  ["delivery approval revoked after the envelope", (w) => { w.rows.registry.approved_layouts = null; }],
  ["delivery approval left with no layout after the envelope", (w) => { w.rows.registry.approved_layouts = []; }],
  ["registry records another composition digest after the envelope", (w) => { const other = w.digests.composition.replace(/^./, (c) => (c === "0" ? "1" : "0")); w.rows.registry.composition_sha = other; }],
  ["head superseded after the envelope", (w) => { w.rows.registry.superseded_by = id(12); }],
  ["rendition approval lapsed after the envelope", (w) => { w.rows.registry.object_status = "not-approved"; }],
  ["registry record gone after the envelope", (w) => { w.rows.registry = null; }],
  ["ancestor turns out to be a calibration render", (w) => { w.rows.digests.get(w.digests.master).calibration = true; }],
  ["recorded size is the calibration canvas", (w) => { w.rows.reference.expected_width = 2560; w.rows.reference.expected_height = 1440; }],
  ["media grant revoked", (w) => { w.rows.mediaGrant.current = false; }],
  ["stored bytes differ from the digest", (w) => { w.bytes = syntheticWebp(1920, 1080, "changed-bytes"); }],
  ["representative source", (w) => { w.rows.reference.expected_source_kind = "representative"; }],
];
for (const [name, mutate] of BYTES) { const r = await ready(), { verdict } = await r.deliver(); mutate(r.w); ok((await r.media(verdict.gateway)).status === 404, `gateway: ${name} -> 404`); }
// An object really encoded at 2560x1440 but recorded as 1920x1080, digest and all.
async function encodedWrong(runtime) {
  const r = await ready({}, runtime), { verdict } = await r.deliver();
  r.w.bytes = syntheticWebp(2560, 1440, "calibration"); const sha = Buffer.from(await crypto.subtle.digest("SHA-256", r.w.bytes)).toString("hex");
  Object.assign(r.w.rows.reference, { expected_object_sha: sha, expected_byte_count: r.w.bytes.length }); r.w.rows.registry.object_sha = sha;
  r.w.rows.digests.set(sha, { ...r.w.rows.digests.get(r.w.digests.object), sha256: sha }); r.w.rows.edges.push({ child_sha: sha, parent_sha: r.w.digests.object });
  return (await r.media(verdict.gateway)).status;
}
ok(await encodedWrong(realRuntime) === 404, "gateway: encoded 2560x1440 recorded as 1920x1080 -> 404");
// Revoked between the gateway's two authorization reads.
const BETWEEN = {
  background: (w) => { w.rows.digests.get(w.digests.background).revoked = true; },
  "composition digest": (w) => { w.rows.digests.get(w.digests.composition).revoked = true; },
  "delivery approval": (w) => { w.rows.registry.approved_layouts = null; },
};
async function revokedBetween(runtime, what = "background") {
  const r = await ready({}, runtime), { verdict } = await r.deliver(), readPrivate = r.w.ports.readPrivate; let reads = 0;
  const service = runtime.createNativeDeliveryService(r.w.config, { ...r.w.ports, readPrivate: async (...a) => { reads++; BETWEEN[what](r.w); return readPrivate(...a); } });
  const status = (await service.media(new Request(ORIGIN + verdict.gateway.path, { headers: verdict.gateway.headers }))).status;
  if (reads !== 1) throw Error("the first read did not pass");
  return status;
}
for (const what of Object.keys(BETWEEN)) ok(await revokedBetween(realRuntime, what) === 404, `gateway: ${what} revoked while the bytes were read -> 404`);

// Requests the producer answers with the uniform 404, all correctly signed.
const resignRequest = async (q, edit) => { const c = JSON.parse(q.body); edit(c); const body = JSON.stringify(c); return { keyId: q.keyId, body, signature: await real.signNative(requestKey, "request", q.keyId, body) }; };
for (const [name, edit] of [
  ["Customer Room channel", (c) => { c.channel = "customer-room"; }], ["unregistered layout", (c) => { c.composition.layout = "09-new"; }], ["another audience", (c) => { c.audience = "autofilm-server"; }],
  ["another issuer", (c) => { c.issuer = "browser"; }], ["another environment", (c) => { c.environment = "elsewhere"; }], ["another producer origin", (c) => { c.producerOrigin = "https://other.autolabels.example"; }],
  ["v1 protocol name", (c) => { c.protocol = "mp-artwork-exchange-v1"; }], ["extra claim", (c) => { c.evidence = { inStock: true }; }], ["dropped composition", (c) => { delete c.composition; }],
  ["expired", (c) => { c.issuedMs -= 20000; c.expiresMs -= 20000; }], ["issued in the future", (c) => { c.issuedMs += 5000; c.expiresMs += 5000; }], ["window too long", (c) => { c.expiresMs += 1; }],
  ["reordered scope", (c) => { c.scope = Object.fromEntries(Object.entries(c.scope).reverse()); }],
]) { const r = await ready(), reads = r.w.calls.length, q = await resignRequest(await ask(r.w.target()), edit); ok(await send(r.service, q) === null && r.w.calls.length === reads, `request: ${name} -> 404 before any read`); }
{
  const r = await ready(), q = await ask(r.w.target());
  ok(await send(r.service, { ...q, keyId: "other-key" }) === null, "unknown key -> 404");
  ok(await send(r.service, { ...q, signature: await real.signNative(responseKey, "request", q.keyId, q.body) }) === null, "response key does not sign requests");
  ok(await send(r.service, { ...q, signature: await real.signNative(requestKey, "response", q.keyId, q.body) }) === null, "a response signature is not a request signature");
  ok(await send(r.service, q) !== null && await send(r.service, q) === null, "a nonce is used once");
  const both = await Promise.all([1, 2].map(async () => send(r.service, q))); ok(both.every((x) => x === null), "a used nonce stays used under concurrency");
}
// A grant for another app surface is not a MarketPASS grant: the database answers false.
{ const r = await ready(); r.w.rows.authority.placement_authorized = false; r.w.rows.authority.current = false; ok((await r.deliver()).reply === null, "a Customer Room or Inventory placement grant -> 404"); }

// The two protocols share keys and cannot be crossed.
{
  const r = await ready(), q = await ask(r.w.target()), body = q.body;
  const hmac = async (input) => { const k = await crypto.subtle.importKey("raw", requestKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return Buffer.from(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(input))).toString("hex"); };
  ok(await send(r.service, { ...q, signature: await hmac(JSON.stringify(["mp-artwork-exchange-v1", "request", q.keyId, body])) }) === null, "a v1 signature does not verify here");
  let reads = 0; const touch = async () => { reads++; return null; };
  const v1 = createArtworkReferenceProducer(parseArtworkExchangeKeys(JSON.stringify([TEST_KEY])), { now: () => NOW, readAuthority: touch, claimNonce: touch, readReference: touch });
  ok(await v1(q) === null && reads === 0, "the v1 producer does not accept a native request");
}

// Closed by default.
for (const [name, edit] of [["not enabled", (w) => { w.config.enabled = false; }], ["enabled is not true", (w) => { w.config.enabled = "on"; }], ["no exchange keys", (w) => { delete w.config.exchangeKeys; }], ["one key for both directions", (w) => { w.config.exchangeKeys = JSON.stringify([{ ...TEST_KEY, responseKey: TEST_KEY.requestKey }]); }]]) {
  const w = createWorld(); edit(w); const s = realRuntime.createNativeDeliveryService(w.config, w.ports); ok(await send(s, await ask(w.target())) === null, `service ${name} -> 404`);
}
{ const r = await ready(); r.w.config.mediaProofKeys = undefined; const s = realRuntime.createNativeDeliveryService(r.w.config, r.w.ports), t = r.w.deliverTarget(r.pins, r.digest), q = await ask(t), v = await check({ request: q, reply: await send(s, q), target: t, stored: r.pins }); ok(v.reason === "media-grant" && v.fallback === "actual-vin-photo", "no media proof key -> media-grant"); }

// Evidence that moves between the two derivations of one exchange.
async function moved(runtime) {
  const r = await ready({}, runtime), from = r.w.calls.filter((c) => c === "mp_artwork_exchange_reference").length;
  const q = await ask(r.w.target());
  r.w.onCall = (n, c) => { if (n === "mp_artwork_exchange_reference" && c === from + 2) for (const k of ["raw_media", "expected_media"]) r.w.rows.reference[k] = "media-2"; };
  return check({ request: q, reply: await send(r.service, q), target: r.w.target() });
}
ok((await moved(realRuntime)).reason === "evidence-stale", "evidence that changes during the exchange is refused");

// Fixtures: byte-stable, current, and every verdict reproduced from the file alone.
const committed = readFileSync(new URL("./fixtures/marketpass-native-delivery-1.fixtures.json", import.meta.url), "utf8"), built = render(await buildFixtures());
ok(committed === built, "committed fixtures are current"); ok(render(await buildFixtures()) === built, "fixtures are deterministic");
const F = JSON.parse(committed);
const verdict = (c, x = real) => (c.reply === null ? { ok: false, kind: "not-found" } : check({ ...c }, x));
for (const c of F.cases) { const v = await verdict(c); ok(v.ok === c.expect.ok && v.kind === c.expect.kind && (v.reason ?? null) === c.expect.reason && (v.fallback ?? null) === c.expect.fallback, `fixture ${c.name}`); }
for (const reason of SIGNED_REFUSALS) ok(F.cases.some((c) => c.name === `refused ${reason}` && c.expect.kind === "refused" && c.expect.reason === reason), `fixture for refusal ${reason}`);
for (const c of F.cases.filter((x) => x.name.startsWith("valid "))) ok(c.expect.ok, `${c.name} accepted`);
for (const c of F.cases.filter((x) => x.name.startsWith("reject: "))) ok(c.expect.kind === "rejected", `${c.name} rejected by the consumer`);
ok(!/https?:\/\/(?!producer\.autolabels\.example|cdn\.example)/.test(committed), "fixtures hold no other URL");

// The schemas describe every fixture, and refuse what they should.
const WIRE = json("./schemas/marketpass-native-delivery-1.schema.json"), PINS = json("./schemas/mp-native-delivery-pins-v2.schema.json");
const KNOWN = new Set(["$schema", "$id", "$ref", "$defs", "title", "description", "type", "const", "enum", "pattern", "minimum", "maximum", "maxLength", "required", "properties", "additionalProperties", "oneOf"]);
function valid(s, v, doc) {
  for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw Error(`schema keyword ${k}`);
  if (s.$ref) return valid(doc.$defs[s.$ref.slice(8)], v, doc);
  const type = v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if ((s.type && s.type !== type) || ("const" in s && s.const !== v) || (s.enum && !s.enum.includes(v))) return false;
  if (type === "string" && ((s.pattern && !new RegExp(s.pattern, "u").test(v)) || (s.maxLength && v.length > s.maxLength))) return false;
  if (type === "integer" && (v < (s.minimum ?? -Infinity) || v > (s.maximum ?? Infinity))) return false;
  if (type === "object" && (!(s.required ?? []).every((k) => Object.hasOwn(v, k)) || !Object.keys(v).every((k) => (s.properties?.[k] ? valid(s.properties[k], v[k], doc) : s.additionalProperties !== false)))) return false;
  return !s.oneOf || s.oneOf.filter((x) => valid(x, v, doc)).length === 1;
}
const def = (n) => WIRE.$defs[n], payloadOf = (c) => JSON.parse(JSON.parse(c.reply.body)[2]);
for (const c of F.cases) {
  ok(valid(WIRE, c.request, WIRE) && valid(def("requestBody"), JSON.parse(c.request.body), WIRE), `schema: request of ${c.name}`);
  if (c.stored) ok(valid(PINS, c.stored, PINS) && valid(def("pins"), c.stored, WIRE), `schema: pins of ${c.name}`);
  if (c.reply && !c.name.startsWith("reject: ")) ok(valid(WIRE, c.reply, WIRE) && valid(def("replyPayload"), payloadOf(c), WIRE), `schema: reply of ${c.name}`);
}
for (const n of ["resigned calibration canvas", "resigned Customer Room placement", "resigned extra field", "resigned absolute URL in gateway"]) ok(!valid(def("replyPayload"), payloadOf(F.cases.find((c) => c.name === `reject: ${n}`)), WIRE), `schema refuses ${n}`);
for (const [n, edit] of [["layout", (p) => { p.composition.layout = "L1"; }], ["zero head", (p) => { p.revisions.head = "0"; }], ["used with factory", (p) => { p.condition = "used"; }], ["missing lineage", (p) => { delete p.lineage; }], ["PNG", (p) => { p.rendition.mime = "image/png"; }]]) { const p = structuredClone(F.cases[1].stored); edit(p); ok(!valid(PINS, p, PINS), `pins schema refuses ${n}`); }
ok(JSON.stringify(def("pins")) === JSON.stringify(Object.fromEntries(Object.entries(PINS).filter(([k]) => !["$schema", "$id", "title", "description", "$defs"].includes(k)))), "both schemas carry one pins definition");
ok(JSON.stringify(def("replyPayload").oneOf[2].properties.reason.enum) === JSON.stringify(SIGNED_REFUSALS), "schema lists exactly the signed refusals");

// Remove each guard in turn. `probe` returns true while the defect is still refused.
const X = "native-delivery-exchange.mjs", R = "native-delivery-runtime.mjs", A = "native-delivery-authority.mjs", C = "native-delivery-contract.mjs";
const fixture = (name) => async (m) => { const c = F.cases.find((x) => x.name === name), v = await m.exchange.verifyNativeDeliveryReply({ ...c, responseKey }); return v.kind === c.expect.kind && v.reason === c.expect.reason; };
const gateway = (name) => async (m) => { const r = await ready({}, m.runtime), { verdict: v } = await r.deliver(); BYTES.find((b) => b[0] === name)[1](r.w); return (await r.media(v.gateway)).status === 404; };
const silent = (edit) => async (m) => { const r = await ready({}, m.runtime); return await send(r.service, await resignRequest(await ask(r.w.target()), edit)) === null; };
const GUARDS = [
  ["consumer reply signature", [[X, 'if (!await verify(responseKey, "response", reply.keyId, reply.body, reply.signature)) return bad("signature");', ""]], fixture("reject: body altered")],
  ["consumer request binding", [[X, 'parts[0] !== await hash(request.body) || parts[1] !== c.nonce || ', ""]], fixture("reject: reply to another request")],
  ["consumer expiry", [[X, "to > nowMs && to <= c.expiresMs && c.expiresMs > nowMs && ", ""]], fixture("reject: reply used after expiry")],
  ["consumer environment", [[X, " || p.environment !== target.environment", ""]], fixture("reject: resigned other environment")],
  ["consumer target match: layout, lighting, position", [[C, '\n  && COMPOSITION_KEYS.every((k) => p.composition[k] === t.composition[k])', ""]], fixture("reject: resigned other lighting")],
  ["consumer target match: registry head", [[C, '(t.operation === "authorize" || p.composition.registryRevision === t.registryRevision)', "true"]], fixture("reject: resigned other registry head")],
  ["consumer target match: scope", [[C, "SCOPE_KEYS.every((k) => p.scope[k] === t.scope[k]) && ", ""]], fixture("reject: resigned other VIN")],
  ["consumer held pins digest", [[X, 'if (p.pinsDigest !== target.pinsDigest) return bad("pins");', ""]], fixture("reject: resigned other object")],
  ["consumer native size", [[C, " && r.width === NATIVE_DESKTOP.width && r.height === NATIVE_DESKTOP.height", ""], [X, 'if (p.pinsDigest !== target.pinsDigest) return bad("pins");', ""]], fixture("reject: resigned calibration canvas")],
  ["consumer reference check", [[X, 'if (!ref.ok) return bad("reference");', ""]], fixture("reject: resigned reference differs from pins")],
  ["consumer gateway check", [[X, 'if (!gatewayMatches(p.gateway, target, stored)) return bad("gateway");', ""]], fixture("reject: resigned absolute URL in gateway")],
  ["consumer exact payload", [[X, "!exact(p, PAYLOAD_KEYS) || ", ""]], fixture("reject: resigned extra field")],
  ["producer request signature", [[X, 'if (!await verify(k.request, "request", keyId, body, signature)) return null;', ""]], async (m) => { const r = await ready({}, m.runtime), q = await ask(r.w.target()); return await send(r.service, { ...q, signature: "0".repeat(64) }) === null; }],
  ["producer nonce", [[X, "if (await ports.claimNonce({ issuer: c.issuer, nonce: c.nonce, expiresMs: c.expiresMs }) !== true) return null;", ""]], async (m) => { const r = await ready({}, m.runtime), q = await ask(r.w.target()); await send(r.service, q); return await send(r.service, q) === null; }],
  ["producer canonical body", [[X, " || canonical(c) !== body", ""]], silent((c) => { c.scope = Object.fromEntries(Object.entries(c.scope).reverse()); })],
  ["producer environment and origin", [[X, "if (c.environment !== authority.environment || c.producerOrigin !== authority.producerOrigin) return null;", ""], [A, " || target.environment !== environment || target.producerOrigin !== producerOrigin", ""]], silent((c) => { c.environment = "elsewhere"; })],
  ["producer second derivation", [[X, '!again.ok || again.pinsDigest === d.pinsDigest ? again : { ok: false, reason: "evidence-stale", fallback: d.fallback }', "d"]], async (m) => (await moved(m.runtime)).reason === "evidence-stale"],
  ["producer held pins", [[A, 'if (t.operation === "deliver") need(t.registryRevision === d.pins.composition.registryRevision && t.pinsDigest === digest, "pins-stale");', ""]], async (m) => { const r = await ready({}, m.runtime); for (const k of ["raw_media", "expected_media"]) r.w.rows.reference[k] = "media-2"; return (await r.deliver()).verdict.reason === "pins-stale"; }],
  ["gateway native size", [[R, " || r.width !== width || r.height !== height", ""]], gateway("recorded size is the calibration canvas")],
  ["gateway digest certification", [[R, "return await authority.certified({ tenantId: params[0], storeId: params[1], versionId: params[7], objectSha: r.object_sha, sourceSha: params[10], backgroundSha: params[11] }) ? rows : [];", "return rows;"]], gateway("background revoked after the envelope")],
  ["gateway certification on the second read", [[R, "return await authority.certified({ tenantId: params[0], storeId: params[1], versionId: params[7], objectSha: r.object_sha, sourceSha: params[10], backgroundSha: params[11] }) ? rows : [];", "return rows;"]], async (m) => await revokedBetween(m.runtime) === 404],
  ["gateway composition digest", [[A, "compositionSha: cur.composition_sha });", "compositionSha: null });"]], gateway("composition digest revoked after the envelope")],
  ["gateway composition digest on the second read", [[A, "compositionSha: cur.composition_sha });", "compositionSha: null });"]], async (m) => await revokedBetween(m.runtime, "composition digest") === 404],
  ["gateway delivery approval", [[A, ' && Array.isArray(cur.approved_layouts) && cur.approved_layouts.length > 0 && cur.approved_layouts.every((x) => REGISTERED_LAYOUTS.includes(x)), "composition");\n    need(cur.object_status', ', "composition");\n    need(cur.object_status']], gateway("delivery approval revoked after the envelope")],
  ["gateway delivery approval on the second read", [[A, ' && Array.isArray(cur.approved_layouts) && cur.approved_layouts.length > 0 && cur.approved_layouts.every((x) => REGISTERED_LAYOUTS.includes(x)), "composition");\n    need(cur.object_status', ', "composition");\n    need(cur.object_status']], async (m) => await revokedBetween(m.runtime, "delivery approval") === 404],
  ["gateway superseded head", [[A, '    need(cur.superseded_by === null, "registry");\n    need(cur.calibration === false, "calibration");\n    need(sha(cur.composition_sha)', '    need(cur.calibration === false, "calibration");\n    need(sha(cur.composition_sha)']], gateway("head superseded after the envelope")],
  ["gateway rendition approval", [[A, '    need(cur.object_status === "approved" && cur.background_status === "approved" && cur.storage_verified === true, "approval");\n    return certify(', '    return certify(']], gateway("rendition approval lapsed after the envelope")],
  ["gateway registry composition is the registry's own", [[A, "compositionSha: cur.composition_sha });", "compositionSha: null });"]], gateway("registry records another composition digest after the envelope")],
  ["gateway source kind", [[R, ' || !["factory", "actual-enhanced"].includes(params[8])', ""]], gateway("representative source")],
  ["gateway encoded size", [[R, "head.ok && head.width === width && head.height === height ? found : null", "found"]], async (m) => await encodedWrong(m.runtime) === 404],
];
for (const [name, edits, probe] of GUARDS) {
  ok(await probe({ exchange: real, runtime: realRuntime }), `${name}: refused with the guard`);
  const m = await mutant(edits); let held; try { held = await probe(m); } catch { held = null; }
  ok(held === false, `${name}: removing the guard turns the suite red`);
  m.dispose();
}
console.log(`native-delivery-exchange: ${pass} passed, ${fail} failed (${F.cases.length} fixtures, ${GUARDS.length} guard removals)`);
process.exit(fail ? 1 : 0);
