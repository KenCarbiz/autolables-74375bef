// The prepared-snapshot producer: one claimed stay in, one published
// marketpass-shared-1.0.1 body out (or an honest reason why not).
//
// It composes nothing of its own. `page` and `assessment` are exactly what
// marketpass-assessment ?view=page answers, which is what AutoFilm fetches
// today, so the snapshot and the live route cannot disagree. No provider is
// called and no image is generated or selected here: media.hero is always
// null, and the database refuses any body that says otherwise. Everything
// reaches the database through the service RPCs, which re-check scope,
// custody and revision under their own locks; this module's checks only save
// a round trip.
import {
  MARKETPASS_SHARED_CONTRACT_VERSION, SHARED_CONDITION_LABELS, type SharedCondition, validateSharedSnapshot,
} from "./contract.ts";

export const SNAPSHOT_TTL_MS = 14 * 60_000;

export interface SnapshotWork {
  stay_id: string; tenant_id: string; store_id: string; vin: string; instance_id: string;
  seq: number; claim_token: string; reason: string; revision: number;
  source_revision: string | null; publication_revision: string | null; media_revision: string | null;
  snapshot_custody_seq: number | null; ready: boolean; custody_seq: number;
  inv_condition: string | null; inv_year: number | null; inv_make: string | null; inv_model: string | null; inv_trim: string | null;
}
export type GovernedPage =
  | { kind: "page"; page: Record<string, unknown>; assessment: Record<string, unknown> | null; revision: string }
  | { kind: "none" }
  | { kind: "failed"; detail: string };

// deno-lint-ignore no-explicit-any
type RpcResult = { data: any; error: any };
export interface ProducerDeps {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;
  fetchPage: (tenantId: string, vin: string) => Promise<GovernedPage>;
  sha256Hex: (text: string) => Promise<string>;
  now: () => number;
}
export type ProduceOutcome = { done: boolean; result: string };

/** Key order must not change the digest: jsonb does not keep it. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
}

const MEDIA_NONE = "none";
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function produceSnapshot(deps: ProducerDeps, w: SnapshotWork): Promise<ProduceOutcome> {
  const fetched = await deps.fetchPage(w.tenant_id, w.vin).catch((e) => ({ kind: "failed", detail: String(e) } as GovernedPage));
  // No published listing: nothing to prepare. A listing insert queues the stay again.
  if (fetched.kind === "none") return { done: true, result: "no_page" };
  if (fetched.kind === "failed") return { done: false, result: `page_${fetched.detail}`.slice(0, 80) };

  // generatedAt moves on every fetch; it is not a change to what the customer sees.
  const { generatedAt: _g, ...stablePage } = fetched.page;
  const publication = await deps.sha256Hex(stableJson({ page: stablePage, assessment: fetched.assessment }));
  const scope = { tenantId: w.tenant_id, storeId: w.store_id, instanceId: w.instance_id, vin: w.vin };
  const expires = () => new Date(deps.now() + SNAPSHOT_TTL_MS).toISOString();
  const publish = (revision: number, body: unknown) => deps.rpc("mp_publish_snapshot", {
    p_tenant: w.tenant_id, p_store: w.store_id, p_stay: w.stay_id, p_revision: revision, p_source: fetched.revision,
    p_publication: publication, p_media: MEDIA_NONE, p_body: body, p_expires: expires(),
  });

  // Nothing changed since the ready revision: renew the same bytes.
  if (w.ready && w.source_revision === fetched.revision && w.publication_revision === publication
      && w.media_revision === MEDIA_NONE && w.snapshot_custody_seq === w.custody_seq) {
    const cur = await deps.rpc("mp_read_current_snapshot", { p_tenant: w.tenant_id, p_store: w.store_id, p_vin: w.vin });
    const row = !cur.error && Array.isArray(cur.data) && cur.data.length === 1 ? cur.data[0] : null;
    if (row && row.revision === w.revision && row.instance_id === w.instance_id) {
      const renewed = await publish(w.revision, row.body);
      if (!renewed.error && typeof renewed.data === "string") return { done: true, result: "renewed" };
    }
    // Lapsed or lost the race: fall through and prepare a new revision.
  }

  const condition = w.inv_condition as SharedCondition;
  if (!Object.prototype.hasOwnProperty.call(SHARED_CONDITION_LABELS, condition ?? "")) return { done: false, result: "inventory_condition" };
  const body = {
    contractVersion: MARKETPASS_SHARED_CONTRACT_VERSION,
    scope,
    revisions: { source: fetched.revision, publication, media: MEDIA_NONE, custodySeq: w.custody_seq },
    vehicle: { vin: w.vin, year: w.inv_year, make: w.inv_make, model: w.inv_model, trim: w.inv_trim ?? null, condition },
    page: fetched.page,
    assessment: isObj(fetched.assessment) ? fetched.assessment : null,
    media: { hero: null },
  };
  const checked = validateSharedSnapshot(body, scope);
  // Not publishable as it stands (for example the page calls the car "Used"
  // and inventory calls it new). Back off; the consumer keeps its live route.
  if (!checked.ok) return { done: false, result: `contract_${checked.reason}` };

  const next = w.revision + 1;
  const advanced = await deps.rpc("mp_advance_snapshot", {
    p_tenant: w.tenant_id, p_store: w.store_id, p_stay: w.stay_id, p_revision: next,
    p_source: fetched.revision, p_publication: publication, p_media: MEDIA_NONE,
  });
  if (advanced.error) return { done: false, result: "advance_failed" };
  if (advanced.data !== true) return { done: false, result: "advance_refused" };
  const published = await publish(next, body);
  if (published.error) return { done: false, result: "publish_failed" };
  if (typeof published.data !== "string") return { done: false, result: "publish_refused" };
  return { done: true, result: "published" };
}

export interface TickResult { opened: number; renewals: number; claimed: number; outcomes: Record<string, number> }

/** One worker pass: open missing stays, queue renewals, then work the queue until the budget runs out. */
export async function runSnapshotTick(deps: ProducerDeps, opts: { limit: number; budgetMs: number }): Promise<TickResult> {
  const started = deps.now();
  const out: TickResult = { opened: 0, renewals: 0, claimed: 0, outcomes: {} };
  const sync = await deps.rpc("mp_sync_open_stays", { p_limit: 50 });
  if (!sync.error && typeof sync.data === "number") out.opened = sync.data;
  const due = await deps.rpc("mp_enqueue_expiring", { p_within_seconds: 300 });
  if (!due.error && typeof due.data === "number") out.renewals = due.data;
  const claim = await deps.rpc("mp_claim_snapshot_work", { p_limit: opts.limit, p_lease_seconds: 120 });
  const work: SnapshotWork[] = !claim.error && Array.isArray(claim.data) ? claim.data : [];
  out.claimed = work.length;
  for (const w of work) {
    // Unstarted claims simply lapse with their lease and are handed out again.
    if (deps.now() - started > opts.budgetMs) { out.outcomes.deferred = (out.outcomes.deferred ?? 0) + 1; continue; }
    let res: ProduceOutcome;
    try { res = await produceSnapshot(deps, w); } catch { res = { done: false, result: "threw" }; }
    const fin = await deps.rpc("mp_complete_snapshot_work", { p_stay: w.stay_id, p_token: w.claim_token, p_seq: w.seq, p_done: res.done });
    const key = fin.error ? "complete_failed" : res.result;
    out.outcomes[key] = (out.outcomes[key] ?? 0) + 1;
  }
  return out;
}
