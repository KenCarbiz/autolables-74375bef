// AutoSpy MarketCheck sandbox certification: one combined dealer-inventory
// syndication request for several rooftops, walked through pagination, with
// every row normalized, plus a probe of the NeoVIN decode capability.
//
//   bun scripts/autospy-sandbox-certify.ts --mock
//   AUTOSPY_RUNTIME_ENV=sandbox MC_TEST_API_KEY=mc_test_... \
//     bun scripts/autospy-sandbox-certify.ts <mc_rooftop_id>[,<id>...] [--vin <VIN>]
//
// Sandbox mode refuses unless the credential starts with mc_test_ and the
// environment is "sandbox"; there is no production fallback. The call count is
// capped, the key is never printed, and the result is a JSON certificate.
import { marketcheckAdapter } from "../src/lib/autospy/rollout/adapter.ts";
import { hostAllowed, redact, resolveProviderEndpoint } from "../src/lib/autospy/rollout/environment.ts";
import { fleet, mockInventoryTransport } from "../src/lib/autospy/rollout/testTransport.ts";
import type { AutospyTransport } from "../src/lib/autospy/provider.ts";

const MAX_CALLS = 8;
const PAGE_SIZE = 50;
const NEOVIN_PATH = (vin: string) => `/v2/decode/car/neovin/${vin}/specs`;

const args = process.argv.slice(2);
const mock = args.includes("--mock");
const vinArg = args.includes("--vin") ? args[args.indexOf("--vin") + 1] : null;
const ids = mock ? ["9001", "9002", "9003"] : (args.find((a) => /^\d+(,\d+)*$/.test(a)) ?? "").split(",").filter(Boolean);
if (!ids.length) { console.error("usage: see header; pass mc_rooftop_ids or --mock"); process.exit(2); }

const key = process.env.MC_TEST_API_KEY ?? "";
let calls = 0;
let transport: AutospyTransport;
let decode: (vin: string) => Promise<{ status: number; body: unknown }>;
let endpoint = "mock";

if (mock) {
  const listings = [...fleet("9001", 60), ...fleet("9002", 30), ...fleet("9003", 15)];
  const inv = mockInventoryTransport(listings);
  transport = { get: async (p, q) => { calls++; return inv.get(p, q); } };
  decode = async () => ({ status: 200, body: { vin: "MOCK", make: "INFINITI", installed_options_details: [] } });
} else {
  const decision = resolveProviderEndpoint({ environment: process.env.AUTOSPY_RUNTIME_ENV, provider: "marketcheck", credential: key, sandboxCallsRemaining: MAX_CALLS });
  if (decision.kind !== "remote" || decision.environment !== "sandbox") {
    console.error(`refused: ${decision.kind === "refused" ? decision.reason : "not_sandbox"}`);
    process.exit(3);
  }
  endpoint = decision.host;
  const send = async (path: string, params: Record<string, string>) => {
    if (++calls > MAX_CALLS) throw new Error("sandbox_call_cap");
    const url = `${decision.baseUrl}${path}?${new URLSearchParams({ ...params, api_key: key })}`;
    if (!hostAllowed(url, decision)) throw new Error("host_not_allowed");
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      const text = await res.text();
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { body = null; }
      return { status: res.status, body };
    } catch (e) {
      throw new Error(redact((e as Error).message, [key]));
    }
  };
  transport = { get: send };
  decode = (vin) => send(NEOVIN_PATH(vin), {});
}

const adapter = marketcheckAdapter({ inventoryPageMicrousd: null, vinDecodeMicrousd: null, licensing: { inventoryRetentionSeconds: null, factoryEvidenceRetention: "unknown", crossTenantReuse: "unknown", customerDisplay: "unknown" } as never });
const rooftopIdByProviderId = Object.fromEntries(ids.map((id) => [id, `rooftop-${id}`]));
const fetchedAt = new Date().toISOString();
const pages: { page: number; status: string; numFound: number | null; accepted: number; rejected: Record<string, number> }[] = [];
const byRooftop: Record<string, number> = {};
const seen = new Set<string>();
let duplicates = 0;
let numFound: number | null = null;

for (let page = 0; calls < MAX_CALLS - 1; page++) {
  const r = await adapter.collectInventoryPage({ batchKey: "certify", providerRooftopIds: ids, rooftopIdByProviderId, pageIndex: page, pageSize: PAGE_SIZE, fetchedAt }, transport);
  pages.push({ page, status: r.status, numFound: r.numFound, accepted: r.observations.length, rejected: r.rejected });
  if (r.status !== "ok") break;
  numFound = r.numFound;
  for (const o of r.observations) {
    const k = `${o.providerRooftopId}|${o.vin}`;
    if (seen.has(k)) duplicates++;
    seen.add(k);
    byRooftop[o.providerRooftopId] = (byRooftop[o.providerRooftopId] ?? 0) + 1;
  }
  if (numFound === null || (page + 1) * PAGE_SIZE >= numFound) break;
}

const sampleVin = vinArg ?? [...seen][0]?.split("|")[1] ?? null;
let neovin: { probed: boolean; status: number | null; hasOptionDetails: boolean | null } = { probed: false, status: null, hasOptionDetails: null };
if (sampleVin && calls < MAX_CALLS) {
  try {
    const d = await decode(sampleVin);
    const b = d.body as Record<string, unknown> | null;
    neovin = { probed: true, status: d.status, hasOptionDetails: b ? Array.isArray(b.installed_options_details) : null };
  } catch (e) {
    neovin = { probed: true, status: null, hasOptionDetails: null };
    console.error(redact((e as Error).message, [key]));
  }
}

const walked = pages.filter((p) => p.status === "ok").length;
const accepted = [...seen].length;
const checks = {
  combined_request: pages.length > 0 && pages[0].status === "ok",
  pagination_complete: numFound !== null && accepted + pages.reduce((n, p) => n + Object.values(p.rejected).reduce((a, b) => a + b, 0), 0) + duplicates >= Math.min(numFound, walked * PAGE_SIZE),
  every_row_attributed: pages.every((p) => !p.rejected.unverified_rooftop && !p.rejected.out_of_scope_rooftop),
  no_duplicate_vins: duplicates === 0,
  neovin_probe: neovin.probed && neovin.status === 200,
  within_call_cap: calls <= MAX_CALLS,
};
console.log(JSON.stringify({ mode: mock ? "mock" : "sandbox", endpoint, rooftopIds: ids, calls, numFound, pages, byRooftop, duplicates, neovin, checks, passed: Object.values(checks).every(Boolean) }, null, 2));
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
