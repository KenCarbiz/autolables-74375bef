// Writes fixtures/marketpass-native-delivery-1.fixtures.json by running the real
// producer over the synthetic world. Fixed clock, nonces and test-only keys, so the
// output is byte-stable. Usage: node build-native-delivery-fixtures.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { NATIVE_DELIVERY_VERSION, NATIVE_PINS_CONTRACT, SIGNED_REFUSALS, pinsDigest } from "./native-delivery-contract.mjs";
import { createNativeDeliveryRequest, signNative, verifyNativeDeliveryReply } from "./native-delivery-exchange.mjs";
import { PLANTS } from "./native-delivery-plants.mjs";
import { createNativeDeliveryService } from "./native-delivery-runtime.mjs";
import { NOW, TEST_KEY, createWorld, id, keyBytes, send } from "./native-delivery-test-fixtures.mjs";

const OUT = new URL("./fixtures/marketpass-native-delivery-1.fixtures.json", import.meta.url);
const requestKey = keyBytes(TEST_KEY.requestKey), responseKey = keyBytes(TEST_KEY.responseKey);

export async function buildFixtures() {
  const cases = [];
  let nonce = 1000;
  const sign = (target) => createNativeDeliveryRequest({ target, keyId: TEST_KEY.id, requestKey, nowMs: NOW, nonce: id(++nonce) });
  const serve = (w) => createNativeDeliveryService(w.config, w.ports);
  const add = async (name, c) => {
    const nowMs = c.nowMs ?? NOW;
    const expect = c.reply === null ? { ok: false, kind: "not-found" } : await verifyNativeDeliveryReply({ ...c, nowMs, responseKey });
    cases.push({ name, nowMs, target: c.target, stored: c.stored ?? null, request: c.request, reply: c.reply, expect: { ok: expect.ok, kind: expect.kind, reason: expect.reason ?? null, fallback: expect.fallback ?? null } });
  };
  // The pins a consumer already holds from its own "authorize" exchange.
  const authorized = async (world) => {
    const w = createWorld(world), target = w.target(), request = await sign(target), reply = await send(serve(w), request);
    const v = await verifyNativeDeliveryReply({ request, reply, target, responseKey, nowMs: NOW });
    if (!v.ok) throw Error(`authorize fixture: ${v.reason}`);
    return { w, target, request, reply, pins: v.pins, digest: v.pinsDigest };
  };
  const deliver = async (a, { mutate, over } = {}) => {
    const target = a.w.deliverTarget(a.pins, a.digest, over), request = await sign(target);
    mutate?.(a.w);
    return { target, stored: a.pins, request, reply: await send(serve(a.w), request) };
  };

  for (const [name, world] of [
    ["valid daylight-center", { lighting: "daylight", position: "center", layout: "01-overview" }], ["valid daylight-right", { lighting: "daylight", position: "right", layout: "02-advisor" }],
    ["valid dusk-center", { lighting: "dusk", position: "center", layout: "01-overview" }], ["valid dusk-right", { lighting: "dusk", position: "right", layout: "07-dealership" }],
    ["valid used actual photography", { condition: "used" }],
  ]) {
    const a = await authorized(world);
    await add(`${name} authorize`, a);
    await add(`${name} deliver`, await deliver(a));
  }

  // One signed refusal per class, each from the first plant that produces it.
  for (const reason of SIGNED_REFUSALS) {
    if (reason === "pins-stale") { await add(`refused ${reason}`, await deliver(await authorized({}), { mutate: (w) => { for (const k of ["raw_media", "expected_media"]) w.rows.reference[k] = "media-2"; } })); continue; }
    if (reason === "media-grant") { await add(`refused ${reason}`, await deliver(await authorized({}), { mutate: (w) => { w.rows.mediaGrant.current = false; } })); continue; }
    const plant = PLANTS.find((x) => x.reason === reason);
    await add(`refused ${reason}`, await deliver(await authorized(plant.world), { mutate: plant.mutate }));
  }

  // Answered with the uniform empty 404.
  await add("not found: grant moved", await deliver(await authorized({}), { mutate: (w) => { w.rows.authority.grant_revision = "5"; } }));
  { const a = await authorized({}), c = await deliver(a); await add("not found: replayed nonce", { ...c, reply: await send(serve(a.w), c.request) }); }
  { const a = await authorized({}), c = await deliver(a); await add("not found: request signature altered", { ...c, reply: await send(serve(a.w), { ...c.request, signature: "0".repeat(64) }) }); }
  await add("not found: another environment", await deliver(await authorized({}), { over: {}, mutate: (w) => { w.config.environment = "elsewhere"; } }));

  // Replies a consumer has to reject itself. "resigned" ones carry a valid signature,
  // so only the named check stands between them and a customer.
  const resign = async (c, edit) => {
    const parts = JSON.parse(c.reply.body), payload = JSON.parse(parts[2]);
    edit(payload);
    const body = JSON.stringify([parts[0], parts[1], JSON.stringify(payload)]);
    return { ...c, reply: { keyId: c.reply.keyId, body, signature: await signNative(responseKey, "response", c.reply.keyId, body) } };
  };
  const repin = (edit) => (p) => { edit(p.pins); p.pinsDigest = pinsDigest(p.pins); };
  const fresh = async () => deliver(await authorized({}));
  { const c = await fresh(); await add("reject: body altered", { ...c, reply: { ...c.reply, body: c.reply.body.replace("daylight", "dusk") } }); }
  { const c = await fresh(), other = await fresh(); await add("reject: reply to another request", { ...c, reply: other.reply }); }
  { const c = await fresh(); await add("reject: reply used after expiry", { ...c, nowMs: NOW + 15000 }); }
  await add("reject: resigned other layout", await resign(await fresh(), repin((p) => { p.composition.layout = "02-advisor"; })));
  await add("reject: resigned other lighting", await resign(await fresh(), repin((p) => { Object.assign(p.composition, { lighting: "dusk", code: "MP-01" }); })));
  await add("reject: resigned other position", await resign(await fresh(), repin((p) => { Object.assign(p.composition, { position: "right", code: "MP-04" }); })));
  await add("reject: resigned other registry head", await resign(await fresh(), repin((p) => { p.composition.registryRevision = "8"; p.revisions.head = "8"; })));
  await add("reject: resigned other VIN", await resign(await fresh(), repin((p) => { p.scope.vin = "TESTCAR1234567891"; })));
  await add("reject: resigned other object", await resign(await fresh(), repin((p) => { p.rendition.objectSha = "0".repeat(64); })));
  await add("reject: resigned calibration canvas", await resign(await fresh(), repin((p) => { Object.assign(p.rendition, { width: 2560, height: 1440 }); })));
  await add("reject: resigned Customer Room placement", await resign(await fresh(), repin((p) => { p.placement.channel = "customer-room"; })));
  await add("reject: resigned reference differs from pins", await resign(await fresh(), (p) => { p.reference.rendition.objectSha = "0".repeat(64); }));
  await add("reject: resigned gateway for another version", await resign(await fresh(), (p) => { p.gateway.path = p.gateway.path.replace(id(11), id(97)); }));
  await add("reject: resigned absolute URL in gateway", await resign(await fresh(), (p) => { p.gateway.path = `https://cdn.example${p.gateway.path}`; }));
  await add("reject: resigned other environment", await resign(await fresh(), (p) => { p.environment = "elsewhere"; }));
  await add("reject: resigned extra field", await resign(await fresh(), (p) => { p.url = "https://cdn.example/a.webp"; }));

  return {
    schema: "marketpass-native-delivery-fixtures/1", contract: NATIVE_DELIVERY_VERSION, pinsContract: NATIVE_PINS_CONTRACT,
    note: "Synthetic. TEST-ONLY keys; never configure them anywhere. Clock and nonces are fixed: inject nowMs, never the wall clock.",
    testKey: TEST_KEY, cases,
  };
}

export const render = (f) => `${JSON.stringify(f, null, 1)}\n`;
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = render(await buildFixtures());
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== text) { console.error("native delivery fixtures stale"); process.exit(1); }
    console.log("native delivery fixtures current");
  } else { writeFileSync(OUT, text); console.log(`wrote ${JSON.parse(text).cases.length} cases`); }
}
