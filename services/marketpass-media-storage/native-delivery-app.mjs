// Entry of the native delivery host: reads the configuration, builds the host once and answers requests. Used by
// native-delivery-node.mjs (a Node service) and native-delivery-edge.ts (a proposed edge function). NATIVE-DELIVERY-PINS.md,
// "Running the host", explains every variable. Anything missing or malformed leaves it closed: one empty 404, no
// database, storage or network call. Errors name a variable, never its value.
import COMMITTED_PIN from "../../scripts/marketpass-media/artwork-repository-pin.json" with { type: "json" };
import { loadHistoricalDigests } from "./historical-digest-gate.mjs";
import { createNativeDeliveryServer } from "./native-delivery-server.mjs";

export const DATABASE_LOGIN = "mp_native_delivery_login";
const MANIFEST_LIMIT = 8 * 1024 * 1024, RETRY_MS = 30000;
const REQUIRED = ["MARKETPASS_NATIVE_DELIVERY_ENVIRONMENT", "MARKETPASS_NATIVE_DELIVERY_ORIGIN", "MARKETPASS_NATIVE_DELIVERY_BRAND", "MARKETPASS_HISTORICAL_MANIFEST_OBJECT",
  "MARKETPASS_ARTWORK_EXCHANGE_KEYS", "MARKETPASS_MEDIA_PROOF_KEYS", "MP_NATIVE_DELIVERY_DB_PASSWORD", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const closed = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

// Where the database is, never who to be there. The platform's own connection string is an owner's: only its host, port,
// database and pooler suffix are read, and its user and password are dropped.
function databaseAddress(env) {
  const own = env.MP_NATIVE_DELIVERY_DB_ADDRESS, m = typeof own === "string" && /^([A-Za-z0-9.-]{1,253}):(\d{2,5})\/([A-Za-z0-9_]{1,63})(?:#([a-z0-9]{20}))?$/.exec(own);
  if (own) return m ? { host: m[1], port: Number(m[2]), database: m[3], suffix: m[4] ? `.${m[4]}` : "" } : null;
  try {
    const u = new URL(env.SUPABASE_DB_URL), user = decodeURIComponent(u.username), dot = user.indexOf(".");
    if (!["postgresql:", "postgres:"].includes(u.protocol) || !u.hostname) return null;
    return { host: u.hostname, port: Number(u.port || 5432), database: decodeURIComponent(u.pathname.slice(1)) || "postgres", suffix: dot > 0 ? user.slice(dot) : "" };
  } catch { return null; }
}

// { off: true } unless switched on; { missing: [names] } when it cannot be built; otherwise { settings }.
export function readNativeDeliverySettings(env) {
  if (env?.MARKETPASS_NATIVE_DELIVERY !== "enabled") return { off: true };
  const missing = REQUIRED.filter((k) => typeof env[k] !== "string" || env[k].length === 0), address = databaseAddress(env);
  const base = env.MARKETPASS_NATIVE_DELIVERY_BASE_PATH ?? "", manifest = env.MARKETPASS_HISTORICAL_MANIFEST_OBJECT ?? "";
  if (!address) missing.push("MP_NATIVE_DELIVERY_DB_ADDRESS or SUPABASE_DB_URL");
  if (base !== "" && !/^(\/[a-z0-9-]{1,63}){1,4}$/.test(base)) missing.push("MARKETPASS_NATIVE_DELIVERY_BASE_PATH");
  if (manifest && !/^[A-Za-z0-9_-]{1,64}(\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}){1,4}$/.test(manifest)) missing.push("MARKETPASS_HISTORICAL_MANIFEST_OBJECT");
  if (missing.length) return { missing };
  return { settings: { base, manifest, config: {
    enabled: true, environment: env.MARKETPASS_NATIVE_DELIVERY_ENVIRONMENT, producerOrigin: env.MARKETPASS_NATIVE_DELIVERY_ORIGIN, brand: env.MARKETPASS_NATIVE_DELIVERY_BRAND,
    exchangeKeys: env.MARKETPASS_ARTWORK_EXCHANGE_KEYS, mediaProofKeys: env.MARKETPASS_MEDIA_PROOF_KEYS,
    database: { host: address.host, port: address.port, database: address.database, user: DATABASE_LOGIN + address.suffix, password: env.MP_NATIVE_DELIVERY_DB_PASSWORD, ssl: env.MP_NATIVE_DELIVERY_DB_TLS === "off" ? false : true },
    storage: { origin: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY },
  } } };
}

// The private list of excluded artwork, from the private bucket. Where it is kept is not trusted: its bytes have to
// hash to the committed pin.
async function readManifest({ origin, serviceKey }, object, transport) {
  const r = await transport(`${origin}/storage/v1/object/authenticated/marketpass-private-media/${object}`, { method: "GET", headers: { authorization: `Bearer ${serviceKey}`, apikey: serviceKey }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (r.status !== 200 || !r.body) throw Error("historical manifest unavailable");
  const parts = []; let size = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.byteLength) > MANIFEST_LIMIT) { await reader.cancel().catch(() => {}); throw Error("historical manifest too large"); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size); let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.byteLength; }
  return bytes;
}

// report(text) receives why the host is closed: a variable name or a fixed sentence.
export function createNativeDeliveryApp({ env, postgres, fetch: transport, report = (_message) => {}, now = Date.now, pin = COMMITTED_PIN }) {
  const read = readNativeDeliverySettings(env);
  if (!read.settings) {
    report(read.off ? "native delivery is off" : `native delivery is closed; set or correct: ${read.missing.join(", ")}`);
    return Object.freeze({ enabled: false, fetch: async () => closed(), close: async () => {} });
  }
  const { base, manifest, config } = read.settings;
  let building = null, host = null, failedAt = -Infinity;
  const build = () => (building ??= (async () => {
    const gate = loadHistoricalDigests(await readManifest(config.storage, manifest, transport), pin);
    if (gate.ok !== true) throw Error("historical manifest is not the pinned one");
    return (host = createNativeDeliveryServer({ ...config, historicalGate: gate, historicalPin: pin }, { postgres, fetch: transport, now }));
  })().catch((e) => {
    building = null; failedAt = now();
    report(`native delivery is closed: ${/^(native-delivery(-server)?: |historical manifest )/.test(e?.message ?? "") ? e.message : "it could not be built"}`);
    return null;
  }));
  return Object.freeze({
    enabled: true,
    async fetch(request) {
      try {
        const u = new URL(request.url);
        if (base) {
          if (!u.pathname.startsWith(`${base}/`)) return closed();
          u.pathname = u.pathname.slice(base.length);
        }
        if (!u.pathname.startsWith("/artwork-exchange/native/") && !u.pathname.startsWith("/private-marketpass-media/")) return closed();
        if (!host && now() - failedAt < RETRY_MS) return closed();
        const h = host ?? await build();
        return h ? await h.fetch(base ? new Request(u, request) : request) : closed();
      } catch { return closed(); }
    },
    async close() { await host?.close(); },
  });
}
