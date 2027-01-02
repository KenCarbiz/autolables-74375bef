// Native delivery as a Node 22 service. Nothing starts it. It needs the `postgres` package (3.4.9) beside it and a
// reverse proxy that serves MARKETPASS_NATIVE_DELIVERY_ORIGIN over TLS and forwards the two paths unchanged.
//   node services/marketpass-media-storage/native-delivery-node.mjs
import { createServer } from "node:http";
import { createNativeDeliveryApp } from "./native-delivery-app.mjs";

const env = process.env, LIMIT = 65536;
// The driver is loaded only when the host is switched on.
const postgres = env.MARKETPASS_NATIVE_DELIVERY === "enabled" ? (await import(env.MP_NATIVE_DELIVERY_DRIVER || "postgres")).default : null;
const app = createNativeDeliveryApp({ env, postgres, fetch: globalThis.fetch, report: (m) => console.error(`[native-delivery] ${m}`) });
const server = createServer(async (req, res) => {
  try {
    const chunks = []; let size = 0;
    for await (const c of req) { if ((size += c.length) > LIMIT) { res.writeHead(404, { "cache-control": "no-store", connection: "close" }).end(); return; } chunks.push(c); }
    const url = new URL(req.url, app.enabled ? env.MARKETPASS_NATIVE_DELIVERY_ORIGIN : "http://closed.invalid");
    const r = await app.fetch(new Request(url, { method: req.method, headers: Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]])), ...(size ? { body: Buffer.concat(chunks) } : {}) }));
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  } catch { if (!res.headersSent) res.writeHead(404, { "cache-control": "no-store" }); res.end(); }
});
server.requestTimeout = 15000;
server.listen(Number(env.PORT || 8787), env.HOST || "127.0.0.1", () => console.error(`[native-delivery] listening on ${server.address().port}; ${app.enabled ? "switched on" : "closed"}`));
const stop = () => server.close(() => app.close().then(() => process.exit(0)));
process.on("SIGTERM", stop); process.on("SIGINT", stop);
