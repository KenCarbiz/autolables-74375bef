// Server host of native MarketPASS delivery: the authenticated database, private storage and clock behind the two
// existing handlers. Not registered as a function and never reads the environment: the caller passes the configuration,
// and unless it says enabled: true nothing is constructed and every request is a 404.
import { parseArtworkExchangeKeys } from "./artwork-exchange-runtime.mjs";
import { EXISTING_READS } from "./native-delivery-authority.mjs";
import { NATIVE_EXCHANGE_PATH, createNativeDeliveryService } from "./native-delivery-runtime.mjs";
import { createPrivateStorageReadPort } from "./private-storage-adapter.mjs";
import { createTransactionalSqlExecutor, parseMediaProofKeys } from "./server-authority-ports.mjs";

// The narrow role of 20270102110000_marketpass_native_delivery_runtime_role.sql: it may execute the seventeen functions
// this host calls and nothing else. Never service_role.
const ROLE = "mp_native_delivery_runtime";
const text = (v, max = 1024) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\x00-\x20\x7f]/.test(v);
const SCOPE = { p_tenant: "uuid", p_store: "uuid" };
const EXCHANGE = { ...SCOPE, p_instance: "uuid", p_vin: "text", p_app: "text", p_channel: "text", p_profile: "text", p_grant: "uuid" };
// Every function this host may call, with its arguments named and typed as the SQL defines them. The certification
// suite compares the table with pg_proc.
export const NATIVE_RPC = Object.freeze({
  mp_claim_artwork_exchange_nonce: { args: { p_issuer: "text", p_nonce: "uuid", p_expires_ms: "bigint" }, scalar: true, writes: true },
  mp_artwork_exchange_authority: { args: EXCHANGE },
  mp_artwork_exchange_reference: { args: EXCHANGE },
  mp_effective_dealer_media_preferences: { args: SCOPE, scalar: true },
  mp_composition_resolve: { args: { ...SCOPE, p_stay: "uuid", p_channel: "text", p_device: "text" }, scalar: true },
  mp_rendition_approvals_current: { args: { p_tenant: "uuid", p_rendition: "uuid", p_policy: "text" }, scalar: true },
  mp_generation_lineage_ancestry: { args: { p_roots: "text[]" } },
  mp_native_delivery_vehicle: { args: { ...SCOPE, p_stay: "uuid" } },
  mp_native_delivery_registry: { args: { ...SCOPE, p_version: "uuid" } },
  mp_native_delivery_digest_evidence: { args: { p_tenant: "uuid", p_digests: "text[]" } },
  mp_native_delivery_trust: { args: { p_digests: "text[]" } },
  mp_native_delivery_layout_policy: { args: { ...SCOPE, p_condition: "text" } },
});
if (!EXISTING_READS.every((name) => NATIVE_RPC[name])) throw new Error("native-delivery-server: a read has no signature");

// The database port. It signs in with its own login and every transaction then runs as the narrow role above, so a
// login that was not given that role can do nothing. Each connection is its own driver client: after a cancelled statement the
// client is closed, because a late cancel must not reach the next caller. Errors carry no detail.
export function createNativeDeliveryDatabase(config, postgres, { max = 4 } = {}) {
  const { host, port = 5432, database, user, password, ssl } = config ?? {};
  if (typeof postgres !== "function") throw new Error("native-delivery-server: database driver required");
  if (!text(password) || password.length < 32) throw new Error("native-delivery-server: database credential required");
  if (![host, database, user].every((v) => text(v, 255)) || !Number.isInteger(port)) throw new Error("native-delivery-server: database address required");
  // The platform's owner logins are refused: this host needs one role, not the whole database.
  if (/^(postgres|service_role|authenticator|authenticated|anon|dashboard_user|pgbouncer|sandbox_exec|supabase_\w+)(\.|$)/.test(user)) throw new Error("native-delivery-server: a dedicated database login is required");
  const local = ["127.0.0.1", "localhost", "::1"].includes(host);
  if (ssl === false && !local) throw new Error("native-delivery-server: TLS is required");
  const idle = [], waiting = [];
  let open = 0, closed = false;
  const client = () => postgres({ host, port, database, username: user, password, ssl: ssl === false ? false : "require", max: 1, prepare: false, idle_timeout: 20, connect_timeout: 5, onnotice: () => {}, connection: { application_name: "marketpass-native-delivery" } });
  const give = (sql) => { const next = waiting.shift(); if (next) next(sql); else idle.push(sql); };
  const end = (sql) => sql.end({ timeout: 0 }).catch(() => {});
  async function session(mode) {
    if (closed) throw Error("database closed");
    const sql = idle.pop() ?? (open < max ? (open++, client()) : await new Promise((resolve) => waiting.push(resolve)));
    if (!sql) throw Error("database closed");
    let running = null;
    return {
      async query(statement, params) {
        running = statement.startsWith("BEGIN") ? sql.unsafe(`BEGIN ISOLATION LEVEL READ COMMITTED ${mode}; SET LOCAL ROLE ${ROLE}`) : sql.unsafe(statement, params);
        try { return Array.from(await running); } finally { running = null; }
      },
      cancel: async () => { running?.cancel(); },
      release(discard) {
        if (!discard && !closed) return give(sql);
        open--;
        if (waiting.length && !closed) { open++; give(client()); }
        return end(sql);
      },
    };
  }
  const read = createTransactionalSqlExecutor({ connect: () => session("READ ONLY") }), write = createTransactionalSqlExecutor({ connect: () => session("READ WRITE") });
  return Object.freeze({
    execute: read,
    // The answer is the JSON the hosted data API gives for the same call: rows, or the bare value of a scalar function.
    async rpc(name, args, options) {
      const f = Object.hasOwn(NATIVE_RPC, name) ? NATIVE_RPC[name] : null, names = Object.keys(args ?? {});
      if (!f || names.length !== Object.keys(f.args).length || !names.every((k) => Object.hasOwn(f.args, k))) throw Error("rpc refused");
      const call = `public.${name}(${names.map((k, i) => `${k} => $${i + 1}::${f.args[k]}`).join(", ")})`;
      const rows = await (f.writes ? write : read)(f.scalar ? `SELECT to_jsonb(${call}) AS r` : `SELECT to_jsonb(t) AS r FROM ${call} t`, names.map((k) => args[k]), options);
      return f.scalar ? rows[0].r : rows.map((r) => r.r);
    },
    async close() { closed = true; for (const next of waiting.splice(0)) next(null); await Promise.all(idle.splice(0).map(end)); },
  });
}

// One read port per tenant, chosen by the gateway's authoritative scope and never by the request.
export function createPrivateStorage(config, transport) {
  const { origin, serviceKey } = config ?? {}, ports = new Map();
  if (!text(serviceKey, 8192) || serviceKey.length < 20) throw new Error("native-delivery-server: storage credential required");
  if (typeof transport !== "function") throw new Error("native-delivery-server: storage transport required");
  const port = (tenant) => {
    if (!ports.has(tenant)) {
      if (ports.size >= 256) ports.clear();
      ports.set(tenant, createPrivateStorageReadPort({ enabled: true, origin, tenant, apiKey: serviceKey, accessToken: serviceKey, timeoutMs: 10000 }, transport));
    }
    return ports.get(tenant);
  };
  port("00000000-0000-4000-8000-000000000000"); // a wrong origin fails here, not on the first request
  return async (tenant, key, options, o) => port(tenant)(tenant, key, options, o);
}

const closedHost = Object.freeze({ fetch: async () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } }), close: async () => {} });

// config: { enabled, environment, producerOrigin, brand, historicalGate, exchangeKeys, mediaProofKeys, database, storage }.
export function createNativeDeliveryServer(config, { postgres, fetch: transport, now = Date.now } = {}) {
  if (config?.enabled !== true) return closedHost;
  if (!parseArtworkExchangeKeys(config.exchangeKeys)) throw new Error("native-delivery-server: exchange keys required");
  if (!parseMediaProofKeys(config.mediaProofKeys)?.has(config.environment)) throw new Error("native-delivery-server: media proof key required for this environment");
  const readPrivate = createPrivateStorage(config.storage, transport), database = createNativeDeliveryDatabase(config.database, postgres);
  const { database: _, storage: __, ...rest } = config;
  const sha256 = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b)), (v) => v.toString(16).padStart(2, "0")).join("");
  const service = createNativeDeliveryService(rest, { rpc: database.rpc, execute: database.execute, readPrivate, sha256, now });
  return Object.freeze({
    // Each handler checks its own exact path and method; anything else is its uniform 404.
    fetch: async (request) => (new URL(request.url).pathname === NATIVE_EXCHANGE_PATH ? service.exchange(request) : service.media(request)),
    close: database.close,
  });
}
