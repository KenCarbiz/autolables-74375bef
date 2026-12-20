// GENERATED — do not edit.
// Mirror of src/lib/autospy/batchInventoryV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { planBatch, MAX_SYNDICATION_ROWS_PER_REQUEST } from "./intelligenceV2.ts";
import { parseInventoryRow, MC_DEALER_INVENTORY_PATH, type InventoryRow, type AutospyTransport } from "./provider.ts";

export type SelectedDealer = { rooftopId: string; providerDealerId: string };
// One provider request as dispatched: what was asked and what came back. The
// ledger settles each one; a request with no HTTP answer is billing-uncertain.
export type BatchRequest = { providerIds: string[]; page: number; status: number | null; numFound: number | null; listings: number | null };
export type BatchResult = { rows: InventoryRow[]; complete: boolean; pages: number; issues: string[]; requests: BatchRequest[]; duplicates: number };
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : null;
const id = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : null;

// Candidate adapter. The attribution fields must be certified against the licensed
// provider response before runtime use. Never attribute by request order or domain.
export async function collectBatchedInventory(
  transport: AutospyTransport,
  selected: readonly SelectedDealer[],
  config: { maxIds: number; pageSize: number; maxPagesPerBatch: number },
  now: Date,
): Promise<BatchResult> {
  if (!Number.isSafeInteger(config.pageSize) || config.pageSize < 1 || config.pageSize > MAX_SYNDICATION_ROWS_PER_REQUEST ||
      !Number.isSafeInteger(config.maxPagesPerBatch) || config.maxPagesPerBatch < 1 || config.maxPagesPerBatch > 20 ||
      !Number.isFinite(now.getTime()) || selected.some(d => !d.rooftopId.trim()) ||
      new Set(selected.map(d => d.rooftopId)).size !== selected.length) throw new Error("invalid_batch_config");
  const batches = planBatch(selected.map(d => d.providerDealerId), config.maxIds);
  const byProvider = new Map(selected.map(d => [d.providerDealerId, d.rooftopId]));
  const rows: InventoryRow[] = [], issues: string[] = [];
  const seen = new Map<string, number>();
  let duplicates = 0;
  const requests: BatchRequest[] = [];
  let pages = 0;
  for (const batch of batches) {
    let expected: number | null = null, consumed = 0, finished = false;
    for (let page = 0; page < config.maxPagesPerBatch; page++) {
      // The validated total says how many pages remain. Refuse before paying
      // for a page when the rest cannot be collected inside the page limit.
      if (expected !== null && page + Math.ceil((expected - consumed) / config.pageSize) > config.maxPagesPerBatch) {
        issues.push("page_limit_exceeded"); break;
      }
      let response;
      const request: BatchRequest = { providerIds: [...batch], page, status: null, numFound: null, listings: null };
      try {
        response = await transport.get(MC_DEALER_INVENTORY_PATH, {
          mc_rooftop_id: batch.join(","), owned: "true", car_type: "new",
          rows: String(config.pageSize), start: String(page * config.pageSize),
          include_non_vin_listings: "false",
        });
      } catch { requests.push(request); issues.push("transport_failed"); break; }
      // A refusal before transport (status 403 with no body) is not a request.
      if (response.status !== 403 || response.body !== null) { requests.push(request); request.status = response.status || null; pages++; }
      if (response.status < 200 || response.status >= 300) {
        issues.push(response.status === 429 ? "rate_limited" : response.status === 422 ? "provider_rejected" :
          response.status === 403 && response.body === null ? "dispatch_refused" : response.status === 0 ? "transport_failed" : "provider_failed"); break;
      }
      const body = obj(response.body);
      if (body && Number.isSafeInteger(body.num_found)) request.numFound = body.num_found as number;
      if (body && Array.isArray(body.listings)) request.listings = body.listings.length;
      if (!body || !Array.isArray(body.listings) || !Number.isSafeInteger(body.num_found) ||
          (body.num_found as number) < 0 || body.listings.length > config.pageSize) { issues.push("invalid_page"); break; }
      const total = body.num_found as number;
      if (expected !== null && expected !== total) { issues.push("unstable_total"); break; }
      expected = total;
      for (const raw of body.listings) {
        const listing = obj(raw);
        if (!listing) { issues.push("invalid_listing"); continue; }
        // Only rooftop IDs are authoritative; a group ID or shared domain is
        // never a substitute. Every explicitly supplied rooftop ID must agree.
        const identities = [listing, obj(listing.dealer), obj(listing.mc_dealership)]
          .filter((source): source is Obj => source !== null && Object.prototype.hasOwnProperty.call(source, "mc_rooftop_id"))
          .map(source => id(source.mc_rooftop_id));
        const owner = identities[0];
        if (!owner || identities.some(value => value !== owner) || !batch.includes(owner)) {
          issues.push("unverified_rooftop"); continue;
        }
        const row = parseInventoryRow(listing, byProvider.get(owner)!, now.toISOString());
        if (!row) { issues.push("invalid_listing"); continue; }
        const key = JSON.stringify([owner, row.observation.vin]);
        // The same car advertised twice by one rooftop (e.g. on two websites)
        // is one vehicle: keep the most recently seen advertisement.
        const prior = seen.get(key);
        if (prior !== undefined) {
          duplicates++;
          const seenAt = (r: InventoryRow) => r.observation.observedAt ? Date.parse(r.observation.observedAt) : -Infinity;
          if (seenAt(row) > seenAt(rows[prior])) rows[prior] = row;
          continue;
        }
        seen.set(key, rows.length); rows.push(row);
      }
      consumed += body.listings.length;
      if (consumed === expected) { finished = true; break; }
      if (consumed > expected || body.listings.length < config.pageSize) { issues.push("incomplete_page"); break; }
    }
    if (!finished) issues.push("incomplete_batch");
  }
  return { rows, complete: batches.length > 0 && issues.length === 0, pages, issues: [...new Set(issues)], requests, duplicates };
}
