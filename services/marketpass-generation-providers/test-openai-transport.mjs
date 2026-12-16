import assert from "node:assert/strict";
import http from "node:http";
import {createHash} from "node:crypto";
import {createOpenAISend} from "./openai-transport.mjs";
import {createOpenAISendForTest} from "./test-support/openai-loopback.mjs";
import {createOpenAICostsReader} from "./openai-costs.mjs";
import {createOpenAICostsReaderForTest} from "./test-support/openai-loopback.mjs";
import {createOpenAIProviderPort} from "./openai-worker-port.mjs";
import {REAL_DISPATCH_ENABLED, classifyFailure, reconcileDaily, buildRequest} from "./openai-image-provider.mjs";
import {prepareDispatch} from "../marketpass-media-storage/generation-provider-adapter.mjs";

const sharpSpec = process.env.ALX_SHARP_MODULE;
if (!sharpSpec) { console.log("SKIPPED: ALX_SHARP_MODULE is not set; the OpenAI transport test needs sharp to build and convert a real PNG."); process.exit(0); }
const sharp = (await import(sharpSpec)).default;

const sha = (b) => createHash("sha256").update(b).digest("hex");
const c64 = (c) => c.repeat(64);
const KEYSECRET = "sk-test-SECRET-key-123456";
const MODEL = "gpt-image-2.6-sunburst";
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAILED " + name); throw e; } };

let handler = (req, res) => { res.statusCode = 500; res.end(); };
const seen = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => { const raw = Buffer.concat(chunks).toString("utf8"); seen.push({method: req.method, url: req.url, headers: req.headers, raw}); handler(req, res, raw); });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;
const json = (res, status, obj, headers = {}) => { res.writeHead(status, {"content-type": "application/json", ...headers}); res.end(JSON.stringify(obj)); };
const last = () => seen[seen.length - 1];
const mk = (over = {}) => createOpenAISendForTest({fetchImpl: fetch, baseUrl: base + "/v1", apiKey: KEYSECRET, enabled: true, ...over});

const genReq = {endpoint: "/v1/images/generations", fields: {model: MODEL, prompt: "p", size: "1920x1440", n: 1}, references: []};
const refA = new Uint8Array([1, 2, 3, 4]), refB = new Uint8Array([9, 9, 9]);
const editReq = (refs) => ({endpoint: "/v1/images/edits", fields: {model: MODEL, prompt: "p"}, references: refs.map((r) => ({role: "approved-plate", sha256: sha(r)}))});

try {
  await t("disabled gate never calls fetch", async () => {
    assert.equal(REAL_DISPATCH_ENABLED, false);
    let calls = 0;
    const fetchImpl = async () => { calls++; return new Response("{}"); };
    for (const enabled of [true, false, undefined, "true", 1]) {
      const send = createOpenAISend({fetchImpl, apiKey: KEYSECRET, enabled});
      await assert.rejects(send(genReq, {}), /OpenAI real dispatch is disabled in this build/);
    }
    await assert.rejects(createOpenAISendForTest({fetchImpl, baseUrl: base, apiKey: KEYSECRET, enabled: false})(genReq, {}), /disabled in this build/);
    assert.equal(calls, 0);
  });
  await t("construction validates the key, project, fetch and base url", () => {
    assert.throws(() => createOpenAISend({fetchImpl: fetch, apiKey: "", enabled: true}), TypeError);
    assert.throws(() => createOpenAISend({apiKey: "k", enabled: true}), TypeError);
    assert.throws(() => createOpenAISend({fetchImpl: fetch, apiKey: "k", projectId: "", enabled: true}), TypeError);
    assert.throws(() => createOpenAISend({fetchImpl: fetch, apiKey: "k", baseUrl: "http://api.openai.com/v1", enabled: true}), TypeError);
    assert.throws(() => createOpenAISend({fetchImpl: fetch, apiKey: "k", baseUrl: base + "/v1", enabled: true}), TypeError);
    createOpenAISend({fetchImpl: fetch, apiKey: "k", enabled: true});
  });
  await t("the test seam refuses any non-loopback url", () => {
    for (const baseUrl of ["https://api.openai.com/v1", "http://localhost:8080/v1", "http://127.0.0.1.evil.com:80/v1", "http://127.0.0.1/v1", "http://10.0.0.1:80/v1", "https://127.0.0.1:443/v1", "http://127.0.0.1:80@evil.com/v1"])
      assert.throws(() => createOpenAISendForTest({fetchImpl: fetch, baseUrl, apiKey: "k", enabled: true}), TypeError, baseUrl);
    assert.throws(() => createOpenAISendForTest({fetchImpl: fetch, apiKey: "k", enabled: true}), TypeError);
  });
  await t("generations posts the fields as JSON with exact headers", async () => {
    handler = (req, res) => json(res, 200, {ok: 1}, {"X-Request-Id": "req_1"});
    const a = await mk({projectId: "proj_42"})(genReq, {});
    const r = last();
    assert.equal(r.method, "POST"); assert.equal(r.url, "/v1/images/generations");
    assert.deepEqual(JSON.parse(r.raw), genReq.fields);
    assert.equal(r.headers.authorization, "Bearer " + KEYSECRET);
    assert.equal(r.headers["openai-project"], "proj_42");
    assert.equal(r.headers["content-type"], "application/json");
    assert.equal(a.status, 200); assert.deepEqual(a.body, {ok: 1});
    await mk()(genReq, {});
    assert.equal(last().headers["openai-project"], undefined);
  });
  await t("no double /v1 whether or not the base ends in /v1", async () => {
    handler = (req, res) => json(res, 200, {});
    await mk({baseUrl: base})(genReq, {}); assert.equal(last().url, "/v1/images/generations");
    await mk({baseUrl: base + "/v1/"})(genReq, {}); assert.equal(last().url, "/v1/images/generations");
    await mk({baseUrl: base + "/v1"})(editReq([refA]), {references: {[sha(refA)]: refA}}); assert.equal(last().url, "/v1/images/edits");
  });
  await t("edits builds data urls from verified reference bytes", async () => {
    handler = (req, res) => json(res, 200, {});
    await mk()(editReq([refA, refB]), {references: {[sha(refA)]: refA, [sha(refB)]: refB}});
    const body = JSON.parse(last().raw);
    assert.deepEqual(body.images, [{image_url: "data:image/png;base64," + Buffer.from(refA).toString("base64")}, {image_url: "data:image/png;base64," + Buffer.from(refB).toString("base64")}]);
    assert.equal(body.model, MODEL); assert.equal(body.prompt, "p");
  });
  await t("edits refuses missing, mismatched, oversized and empty reference sets before any request", async () => {
    const before = seen.length;
    const send = mk();
    await assert.rejects(send(editReq([refA]), {references: {}}), /missing/);
    await assert.rejects(send(editReq([refA]), {}), /missing/);
    await assert.rejects(send(editReq([refA]), {references: {[sha(refA)]: refB}}), /do not match/);
    const many = Array.from({length: 17}, (_, i) => new Uint8Array([i, 7]));
    await assert.rejects(send(editReq(many), {references: Object.fromEntries(many.map((m) => [sha(m), m]))}), /1 to 16/);
    await assert.rejects(send({...editReq([refA]), references: []}, {}), /1 to 16/);
    await assert.rejects(send({endpoint: "/v1/chat/completions", fields: {}}, {}), /unsupported/);
    assert.equal(seen.length, before);
    const sixteen = Array.from({length: 16}, (_, i) => new Uint8Array([i, 7]));
    handler = (req, res) => json(res, 200, {});
    await send(editReq(sixteen), {references: Object.fromEntries(sixteen.map((m) => [sha(m), m]))});
    assert.equal(JSON.parse(last().raw).images.length, 16);
  });
  await t("a timeout and a dead socket throw transportError and classify as uncertain-hold", async () => {
    handler = () => {};
    const e = await mk({timeoutMs: 100})(genReq, {}).then(() => assert.fail("expected"), (x) => x);
    assert.equal(e.transportError, true); assert.match(e.message, /timed out/);
    assert.equal(classifyFailure({transportError: e.transportError}).decision, "uncertain-hold");
    handler = (req, res) => req.socket.destroy();
    const e2 = await mk()(genReq, {}).then(() => assert.fail("expected"), (x) => x);
    assert.equal(e2.transportError, true);
    const ctl = new AbortController();
    handler = () => {};
    const p = mk({timeoutMs: 5000})(genReq, {signal: ctl.signal});
    setTimeout(() => ctl.abort(), 50);
    const e3 = await p.then(() => assert.fail("expected"), (x) => x);
    assert.equal(e3.transportError, true); assert.match(e3.message, /aborted/);
    const closed = http.createServer(); await new Promise((r) => closed.listen(0, "127.0.0.1", r));
    const port = closed.address().port; await new Promise((r) => closed.close(r));
    const e4 = await createOpenAISendForTest({fetchImpl: fetch, baseUrl: "http://127.0.0.1:" + port, apiKey: KEYSECRET, enabled: true})(genReq, {}).then(() => assert.fail("expected"), (x) => x);
    assert.equal(e4.transportError, true);
  });
  await t("a 502 passes through and classifies as uncertain-hold", async () => {
    handler = (req, res) => json(res, 502, {error: {message: "bad gateway"}});
    const a = await mk()(genReq, {});
    assert.equal(a.status, 502);
    assert.equal(classifyFailure(a).decision, "uncertain-hold");
    handler = (req, res) => { res.writeHead(500, {"content-type": "text/plain"}); res.end("not json"); };
    const b = await mk()(genReq, {});
    assert.equal(b.status, 500); assert.equal(b.body, null);
  });
  await t("header keys are lower-cased and x-request-id reaches parseResponse", async () => {
    handler = (req, res) => json(res, 429, {error: {code: "rate_limit_exceeded"}}, {"X-Request-Id": "req_hdr", "Retry-After": "2"});
    const a = await mk()(genReq, {});
    assert.equal(a.headers["x-request-id"], "req_hdr"); assert.equal(a.headers["retry-after"], "2");
    assert.ok(Object.keys(a.headers).every((k) => k === k.toLowerCase()));
    assert.equal(classifyFailure(a).decision, "new-attempt");
  });
  await t("a redirect is not followed and comes back as a non-200 answer", async () => {
    const before = seen.length;
    handler = (req, res) => { res.writeHead(307, {location: base + "/elsewhere"}); res.end(); };
    const a = await mk()(genReq, {});
    assert.equal(a.status, 307); assert.equal(a.headers.location, base + "/elsewhere");
    assert.equal(seen.length, before + 1);
    assert.ok(!seen.some((s) => s.url === "/elsewhere"));
  });
  await t("an oversize response is refused as a transport error", async () => {
    handler = (req, res) => {
      res.writeHead(200, {"content-type": "application/json"});
      const chunk = Buffer.alloc(1024 * 1024, 97);
      let sent = 0;
      const pump = () => { while (sent < 70) { sent++; if (!res.write(chunk)) { res.once("drain", pump); return; } } res.end(); };
      res.on("error", () => {}); pump();
    };
    const e = await mk({timeoutMs: 30000})(genReq, {}).then(() => assert.fail("expected"), (x) => x);
    assert.equal(e.transportError, true); assert.match(e.message, /too large/);
    handler = (req, res) => { res.writeHead(200, {"content-length": String(65 * 1024 * 1024)}); res.write("{"); res.on("error", () => {}); setTimeout(() => res.destroy(), 200); };
    const e2 = await mk()(genReq, {}).then(() => assert.fail("expected"), (x) => x);
    assert.equal(e2.transportError, true);
  });
  await t("the api key never appears in an error message", async () => {
    const errs = [];
    handler = () => {};
    errs.push(await mk({timeoutMs: 60})(genReq, {}).catch((x) => x));
    handler = (req, res) => req.socket.destroy();
    errs.push(await mk()(genReq, {}).catch((x) => x));
    errs.push(await mk()(editReq([refA]), {}).catch((x) => x));
    errs.push(await createOpenAISend({fetchImpl: fetch, apiKey: KEYSECRET, enabled: true})(genReq, {}).catch((x) => x));
    errs.push(await createOpenAISend({fetchImpl: async () => { throw new Error("boom " + KEYSECRET); }, apiKey: KEYSECRET, enabled: true})(genReq, {}).catch((x) => x));
    errs.push(await mk({fetchImpl: async () => { throw Object.assign(new Error("boom " + KEYSECRET), {cause: {code: "ECONNRESET"}}); }})(genReq, {}).catch((x) => x));
    for (const e of errs) { assert.ok(e instanceof Error); assert.ok(!String(e.message).includes(KEYSECRET)); assert.ok(!JSON.stringify(e, Object.getOwnPropertyNames(e)).includes(KEYSECRET)); }
  });

  await t("end to end: port plus transport plus a local server returning a real PNG gives an accepted WebP", async () => {
    const spec = {oem: "infiniti", configurationSha: c64("a"), compositionSha: c64("b"), backgroundSha: c64("c"), cameraFingerprint: c64("d"),
      deviceProfile: "inventory-oem-signature-4x3", width: 1920, height: 1440, destination: "inventory"};
    const prepared = prepareDispatch({dispatchKey: "plan-key-0000000001", spec, model: MODEL}, {provider: "openai", modelRevision: "2026-12-16", maxChargeCents: 500});
    const plate = new Uint8Array([5, 5, 5, 5]);
    const references = [{role: "approved-plate", sha256: sha(plate)}];
    const raw = Buffer.alloc(1920 * 1440 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (((i / 3 | 0) % 1920) * 255 / 1920 + (i % 3) * 40) & 255;
    const png = new Uint8Array(await sharp(raw, {raw: {width: 1920, height: 1440, channels: 3}}).png().toBuffer());
    const rgbaSha = async (b) => sha(await sharp(b).ensureAlpha().raw().toBuffer());
    const toLosslessWebp = async (bytes) => {
      const webp = new Uint8Array(await sharp(bytes).webp({lossless: true}).toBuffer());
      return {webp, pngRgbaSha256: await rgbaSha(bytes), webpRgbaSha256: await rgbaSha(webp)};
    };
    const usage = {input_tokens: 1200, output_tokens: 6000, input_tokens_details: {image_tokens: 1000, text_tokens: 200}};
    handler = (req, res) => json(res, 200, {model: MODEL, data: [{b64_json: Buffer.from(png).toString("base64")}], usage}, {"X-Request-Id": "req_e2e"});
    const send = mk({projectId: "proj_1"});
    const port = createOpenAIProviderPort({send: (request, o) => send(request, {...o, references: {[sha(plate)]: plate}}), toLosslessWebp,
      compose: async () => ({prepared, quality: "high", prompt: "native canvas", references})});
    const out = await port.generate({dispatchKey: prepared.idempotencyKey, spec, model: MODEL}, {signal: new AbortController().signal});
    assert.equal(last().url, "/v1/images/edits");
    assert.equal(JSON.parse(last().raw).images.length, 1);
    assert.equal(Buffer.from(out.bytes.subarray(8, 12)).toString("latin1"), "WEBP");
    assert.equal(await rgbaSha(out.bytes), await rgbaSha(png));
    assert.equal(JSON.parse(out.receipt).requestId, "req_e2e");
    assert.ok(out.actualCents > 0);
    const gated = createOpenAIProviderPort({send: createOpenAISend({fetchImpl: fetch, apiKey: KEYSECRET, enabled: true}), toLosslessWebp, compose: async () => ({prepared, quality: "high", prompt: "x", references: []})});
    const before = seen.length;
    await assert.rejects(gated.generate({dispatchKey: prepared.idempotencyKey, spec, model: MODEL}, {}), (e) => e.decision === "uncertain-hold");
    assert.equal(seen.length, before);
    assert.ok(buildRequest);
  });

  const day = (d) => Date.parse(d + "T00:00:00Z") / 1000;
  const bucket = (d, values, currency = "usd") => ({object: "bucket", start_time: day(d), end_time: day(d) + 86400, results: values.map((v) => ({object: "organization.costs.result", amount: {value: v, currency}}))});
  const costs = (over = {}) => createOpenAICostsReaderForTest({fetchImpl: fetch, baseUrl: base + "/v1", adminKey: "sk-admin-SECRET", projectId: "proj_9", ...over});

  await t("costs reader follows pagination, sums per day and sends the documented query", async () => {
    const pages = [
      {data: [bucket("2026-12-14", [0.25, 0.5]), bucket("2026-12-15", [])], has_more: true, next_page: "pg2"},
      {data: [bucket("2026-12-16", [1.125])], has_more: false, next_page: null},
    ];
    let i = 0;
    handler = (req, res) => json(res, 200, pages[i++]);
    const out = await costs({limit: 2}).readDailyBuckets({startDay: "2026-12-14", endDay: "2026-12-16"}, {});
    assert.deepEqual(out, [{day: "2026-12-14", usd: 0.75}, {day: "2026-12-15", usd: 0}, {day: "2026-12-16", usd: 1.125}]);
    const [p1, p2] = seen.slice(-2);
    const u1 = new URL(base + p1.url), u2 = new URL(base + p2.url);
    assert.equal(u1.pathname, "/v1/organization/costs");
    assert.equal(p1.method, "GET");
    assert.equal(p1.headers.authorization, "Bearer sk-admin-SECRET");
    assert.equal(u1.searchParams.get("start_time"), String(day("2026-12-14")));
    assert.equal(u1.searchParams.get("end_time"), String(day("2026-12-17")));
    assert.equal(u1.searchParams.get("bucket_width"), "1d");
    assert.equal(u1.searchParams.get("project_ids"), "proj_9");
    assert.equal(u1.searchParams.get("limit"), "2");
    assert.equal(u1.searchParams.get("page"), null);
    assert.equal(u2.searchParams.get("page"), "pg2");
  });
  await t("costs reader caps pages, refuses non-usd, errors and non-https", async () => {
    handler = (req, res) => json(res, 200, {data: [bucket("2026-12-14", [1])], has_more: true, next_page: "again"});
    const before = seen.length;
    await assert.rejects(costs().readDailyBuckets({startDay: "2026-12-14", endDay: "2026-12-14"}, {}), /pagination exceeded/);
    assert.equal(seen.length - before, 20);
    handler = (req, res) => json(res, 200, {data: [bucket("2026-12-14", [1], "eur")], has_more: false});
    await assert.rejects(costs().readDailyBuckets({startDay: "2026-12-14", endDay: "2026-12-14"}, {}), /not in usd/);
    handler = (req, res) => json(res, 403, {error: {message: "no"}});
    const e = await costs().readDailyBuckets({startDay: "2026-12-14", endDay: "2026-12-14"}, {}).catch((x) => x);
    assert.match(e.message, /status 403/); assert.ok(!e.message.includes("sk-admin-SECRET"));
    handler = (req, res) => json(res, 200, {data: [], has_more: true});
    await assert.rejects(costs().readDailyBuckets({startDay: "2026-12-14", endDay: "2026-12-14"}, {}), /next_page/);
    await assert.rejects(costs().readDailyBuckets({startDay: "2026-12-16", endDay: "2026-12-14"}, {}), RangeError);
    await assert.rejects(costs().readDailyBuckets({startDay: "2026-02-30", endDay: "2026-03-01"}, {}), TypeError);
    for (const baseUrl of [base + "/v1", "http://api.openai.com/v1"]) assert.throws(() => createOpenAICostsReader({fetchImpl: fetch, baseUrl, adminKey: "k", projectId: "p"}), TypeError);
    assert.throws(() => createOpenAICostsReaderForTest({fetchImpl: fetch, baseUrl: "https://api.openai.com/v1", adminKey: "k", projectId: "p"}), TypeError);
    assert.throws(() => createOpenAICostsReader({fetchImpl: fetch, adminKey: "", projectId: "p"}), TypeError);
    createOpenAICostsReader({fetchImpl: fetch, adminKey: "k", projectId: "p"});
  });
  await t("costs output feeds reconcileDaily: matching ledger reconciles, a mismatch is flagged", async () => {
    handler = (req, res) => json(res, 200, {data: [bucket("2026-12-15", [0.1, 0.2]), bucket("2026-12-16", [0.5])], has_more: false});
    const buckets = await costs().readDailyBuckets({startDay: "2026-12-15", endDay: "2026-12-16"}, {});
    const ledger = [{day: "2026-12-15", chargeCents: 10}, {day: "2026-12-15", chargeCents: 20}, {day: "2026-12-16", chargeCents: 50}];
    assert.deepEqual(reconcileDaily(ledger, buckets), {status: "reconciled", findings: []});
    const bad = reconcileDaily([...ledger.slice(0, 2), {day: "2026-12-16", chargeCents: 10}], buckets);
    assert.equal(bad.status, "findings");
    assert.deepEqual(bad.findings, [{finding: "daily-mismatch", day: "2026-12-16", providerCents: 50, ledgerCents: 10}]);
  });
} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}
console.log(n + " OpenAI transport cases passed (loopback only, no real network, no dispatch)");
