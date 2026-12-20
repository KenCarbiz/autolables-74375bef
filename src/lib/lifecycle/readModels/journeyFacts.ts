import { isLifecycleState, SERVICE_FLOOR_STATES, type LifecycleState } from "../states";
import type { LifecyclePhase, StageEvent } from "../stageClock";

/** A read that failed is not the same as a read that found nothing. */
export type Read<T> = { ok: true; value: T } | { ok: false };

export const okRead = <T,>(value: T): Read<T> => ({ ok: true, value });
export const failedRead: Read<never> = { ok: false };

export interface ListingFact {
  id: string;
  vin: string;
  ymm: string | null;
  trim: string | null;
  condition: string | null;
  stock: string | null;
  createdAt: string | null;
  publishedAt: string | null;
  status: string | null;
}

export interface LifecycleRowFact {
  state: string;
  stateChangedAt: string | null;
  authorizedAt: string | null;
  gateReason: string | null;
  retailReadyAt: string | null;
}

export interface InstanceFact {
  id: string;
  acquiredAt: string | null;
  openedReason: string | null;
  createdAt: string | null;
}

export interface IngestStepFact {
  step: string;
  status: string;
  firstRunAt: string | null;
  lastRunAt: string | null;
  reason: string | null;
}

export interface TaskFact {
  id: string;
  department: string;
  vehicleInstanceId: string | null;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  dueAt: string | null;
  supersededAt: string | null;
  waitingOn: string | null;
}

export interface HoldFact {
  taskId: string;
  placedAt: string;
  releasedAt: string | null;
  reason: string | null;
}

export interface DispatchFact {
  dept: string;
  at: string;
  /** Absent on rows written before notify-getready recorded failures. */
  failed?: boolean;
}

export interface ProofFact {
  id: string;
  productId: string | null;
  productName: string;
  vehicleInstanceId: string | null;
  installedAt: string | null;
  verifiedAt: string | null;
  createdAt: string | null;
  hasPhoto: boolean;
  hasSignature: boolean;
  /** Server review state; rows from before the review column read "verified". */
  reviewState?: "pending" | "verified" | "rejected";
  reviewReason?: string | null;
}

export interface DocumentFact {
  id: string;
  type: string | null;
  status: string | null;
  version: number | null;
  printedAt: string | null;
}

export interface ReplacementFact {
  id: string;
  vehicleInstanceId: string;
  reason: string;
  targetVersion: number;
  openedAt: string;
  printConfirmedAt: string | null;
  replacedAt: string | null;
}

export interface ClearanceFact {
  state: string;
  reasonCodes: string[];
  computedAt: string | null;
  vehicleInstanceId: string | null;
}

export interface DealFact {
  id: string;
  status: string | null;
  createdAt: string | null;
  priceVerified: boolean | null;
  deliveredAt: string | null;
  /** Version numbers this addendum's deal lineage has reached; null when none recorded. */
  currentDealVersion: number | null;
  signedDealVersion: number | null;
  signedAt: string | null;
}

export interface JourneyFacts {
  now: string;
  timeZone: string;
  rooftopName: string;
  listing: ListingFact;
  lifecycle: Read<LifecycleRowFact | null>;
  instance: Read<InstanceFact | null>;
  ingest: Read<IngestStepFact[]>;
  tasks: Read<TaskFact[]>;
  holds: Read<HoldFact[]>;
  dispatches: Read<DispatchFact[]>;
  proofs: Read<ProofFact[]>;
  documents: Read<DocumentFact[]>;
  /** The newest replacement task for the active episode, open or closed. */
  replacement: Read<ReplacementFact | null>;
  clearance: Read<ClearanceFact | null>;
  /** "not_permitted": the viewer may not read deal data, so it was never requested. */
  deal: Read<DealFact | null> | "not_permitted";
  deliveryTarget: Read<string | null>;
}

const GET_READY_STATES: ReadonlySet<string> = new Set(SERVICE_FLOOR_STATES.filter((s) => s !== "FINAL_READY_VERIFICATION"));
const HELD_STATES: ReadonlySet<LifecycleState> = new Set(["ON_HOLD", "WHOLESALE", "REMOVED"]);

export function lifecycleState(f: JourneyFacts): LifecycleState | null {
  if (!f.lifecycle.ok || !f.lifecycle.value) return null;
  return isLifecycleState(f.lifecycle.value.state) ? f.lifecycle.value.state : null;
}

export const isHeldState = (s: LifecycleState | null) => !!s && HELD_STATES.has(s);

/** Evidence for this inventory episode only. Without a readable episode, nothing counts. */
export function currentProofs(f: JourneyFacts): ProofFact[] | null {
  if (!f.proofs.ok || !f.instance.ok) return null;
  const inst = f.instance.value?.id;
  if (!inst) return null;
  // First proof per product counts; a rejected proof gives way to a later
  // submission for the same product, and stays shown only when nothing replaced it.
  const chosen = new Map<string, ProofFact>();
  for (const p of f.proofs.value) {
    if (p.vehicleInstanceId !== inst || !p.productId) continue;
    const had = chosen.get(p.productId);
    if (!had || had.reviewState === "rejected") {
      chosen.set(p.productId, p);
    }
  }
  return [...chosen.values()];
}

const RETIRED = new Set(["archived", "superseded", "void", "voided", "retired", "rejected"]);

export function currentAddendum(f: JourneyFacts): DocumentFact | null | undefined {
  if (!f.documents.ok) return undefined;
  const docs = f.documents.value.filter((d) => /addendum/i.test(d.type ?? "") && !RETIRED.has(d.status ?? ""));
  return docs.reduce<DocumentFact | null>((best, d) => (!best || (d.version ?? 0) > (best.version ?? 0) ? d : best), null);
}

export function lastConfirmedPrint(f: JourneyFacts): DocumentFact | null | undefined {
  if (!f.documents.ok) return undefined;
  const printed = f.documents.value.filter((d) => /addendum/i.test(d.type ?? "") && !!d.printedAt);
  return printed.reduce<DocumentFact | null>((best, d) => (!best || (d.version ?? 0) > (best.version ?? 0) ? d : best), null);
}

/** The replacement task, only when it belongs to the active episode. A prior episode's task never carries over. */
export function episodeReplacement(f: JourneyFacts): ReplacementFact | null | undefined {
  if (!f.replacement.ok || !f.instance.ok) return undefined;
  const t = f.replacement.value;
  if (!t || !f.instance.value || t.vehicleInstanceId !== f.instance.value.id) return null;
  return t;
}

/** Server clearance, only when it is this episode's (or carries no episode stamp yet). */
export function episodeClearance(f: JourneyFacts): ClearanceFact | null | undefined {
  if (!f.clearance.ok) return undefined;
  const c = f.clearance.value;
  if (!c) return null;
  if (c.vehicleInstanceId && f.instance.ok && f.instance.value && c.vehicleInstanceId !== f.instance.value.id) return undefined;
  return c;
}

export const clearanceVerdict = (c: ClearanceFact | null | undefined): "cleared" | "blocked" | null =>
  !c ? null : c.state.startsWith("cleared") ? "cleared" : c.state.startsWith("blocked") ? "blocked" : null;

/**
 * Where the vehicle is in the seven-step journey. The server's lifecycle state
 * decides the first three steps; after get ready, the first unmet evidence gate
 * decides. Held, wholesale, removed or unreadable vehicles have no step.
 */
export function currentPhase(f: JourneyFacts): LifecyclePhase | null {
  const s = lifecycleState(f);
  if (!s || isHeldState(s)) return null;
  if (s === "INGESTED" || s === "PRELOAD_RUNNING" || s === "PRELOAD_EXCEPTION") return "intake";
  if (s === "AWAITING_MANAGER_AUTHORIZATION") return "authorize";
  if (GET_READY_STATES.has(s)) return "get_ready";
  const deal = f.deal !== "not_permitted" && f.deal.ok ? f.deal.value : null;
  if (deal?.deliveredAt) return "deal_delivery";
  const proofs = currentProofs(f);
  if (proofs && proofs.some((p) => !p.verifiedAt)) return "verify_install";
  const replacement = episodeReplacement(f);
  if (replacement && !replacement.replacedAt) return "print_replace";
  const doc = currentAddendum(f);
  if (doc && !doc.printedAt) return "print_replace";
  if (s === "FINAL_READY_VERIFICATION" || clearanceVerdict(episodeClearance(f)) !== "cleared") return "retail_clearance";
  return "deal_delivery";
}

/** When the vehicle entered a step, from server timestamps only. */
export function phaseEnteredAt(f: JourneyFacts, phase: LifecyclePhase): string | null {
  const lc = f.lifecycle.ok ? f.lifecycle.value : null;
  const s = lifecycleState(f);
  switch (phase) {
    case "intake":
      return inventoryEnteredAt(f);
    case "authorize":
      return s === "AWAITING_MANAGER_AUTHORIZATION" ? lc?.stateChangedAt ?? null : null;
    case "get_ready":
      return lc?.authorizedAt ?? null;
    case "verify_install": {
      const p = currentProofs(f);
      return p && p.length ? p.map((x) => x.createdAt).filter((x): x is string => !!x).sort()[0] ?? null : null;
    }
    case "print_replace": {
      const t = episodeReplacement(f);
      return t ? t.openedAt : null;
    }
    case "retail_clearance":
      return s === "FINAL_READY_VERIFICATION" ? lc?.stateChangedAt ?? null : null;
    case "deal_delivery":
      return lc?.retailReadyAt ?? null;
  }
}

export function inventoryEnteredAt(f: JourneyFacts): string | null {
  if (f.instance.ok && f.instance.value) return f.instance.value.acquiredAt ?? f.instance.value.createdAt ?? null;
  return null;
}

/**
 * Get Ready task history as clock events for the current episode. Only server
 * columns feed it: created, started, completed, and hold placed/released.
 */
export function taskStageEvents(tasks: TaskFact[], holds: HoldFact[], instanceId: string): StageEvent[] {
  const events: StageEvent[] = [];
  const mine = tasks.filter((t) => t.vehicleInstanceId === instanceId && !t.supersededAt);
  const ids = new Set(mine.map((t) => t.id));
  for (const t of mine) {
    if (t.createdAt) events.push({ vehicleInstanceId: instanceId, type: "task_entered", taskKey: t.id, occurredAt: t.createdAt });
    if (t.startedAt) events.push({ vehicleInstanceId: instanceId, type: "task_started", taskKey: t.id, occurredAt: t.startedAt });
    if (t.completedAt) events.push({ vehicleInstanceId: instanceId, type: "task_completed", taskKey: t.id, occurredAt: t.completedAt });
  }
  for (const h of holds) {
    if (!ids.has(h.taskId)) continue;
    events.push({ vehicleInstanceId: instanceId, type: "task_blocked", taskKey: h.taskId, occurredAt: h.placedAt });
    if (h.releasedAt) events.push({ vehicleInstanceId: instanceId, type: "task_resumed", taskKey: h.taskId, occurredAt: h.releasedAt });
  }
  return events;
}
