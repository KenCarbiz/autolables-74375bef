import { useSyncExternalStore } from "react";
import { dollars } from "@/lib/autospyNational/engine";
import { POSITIONS, SNAPSHOT } from "@/lib/autospyNational/fixture";
import { transition, type Action, type Actor, type Decision, type IndependentObservation } from "@/lib/autospyNational/decisions";

const R = SNAPSHOT.rooftopId;
export const ACTORS: Record<"manager" | "analyst" | "sales1" | "sales2" | "system", Actor> = {
  manager: { id: "U-MGR", name: "Demo Sales Manager", role: "manager", rooftopIds: [R] },
  analyst: { id: "U-ANL", name: "Demo Pricing Analyst", role: "analyst", rooftopIds: [R] },
  sales1: { id: "U-S1", name: "Demo Inventory Specialist 1", role: "salesperson", rooftopIds: [R] },
  sales2: { id: "U-S2", name: "Demo Inventory Specialist 2", role: "salesperson", rooftopIds: [R] },
  system: { id: "SYS-OBS", name: "Independent inventory observation", role: "system", rooftopIds: [R] },
};
export const actorName = (id: string | null) => Object.values(ACTORS).find((a) => a.id === id)?.name ?? "Unassigned";

export type Kind = "raise" | "lower" | "hold";

export interface Entry {
  decision: Decision;
  kind: Kind;
  reason: string;
  draftPrice: number | null;
  error: string | null;
}

const at = (h: number, m = 0) => `2027-01-12T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-05:00`;

function seed(): Entry[] {
  const entries: Entry[] = [];
  for (const p of POSITIONS) {
    const v = p.vehicle;
    const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId);
    if (!leader || p.priceGap === null) continue;
    let kind: Kind | null = null;
    let proposed = v.advertised;
    let reason = "";
    if (p.proposal > 0) {
      kind = "raise";
      proposed = v.advertised + p.proposal;
      reason = `Lowest qualifying competitor is $${(p.priceGap / 100).toLocaleString("en-US")} above us; policy keeps a $200 advantage.`;
    } else if (p.priceGap <= -30000) {
      kind = "lower";
      proposed = v.advertised + p.priceGap;
      reason = `We are $${(Math.abs(p.priceGap) / 100).toLocaleString("en-US")} above the lowest qualifying competitor. Matching is shown for review only.`;
    }
    if (!kind) continue;
    entries.push({
      kind,
      reason,
      draftPrice: null,
      error: null,
      decision: {
        id: `DEC-${v.stock}`,
        vehicleId: v.id,
        stock: v.stock,
        vinRef: v.vinRef,
        rooftopId: v.rooftopId,
        snapshotRevision: SNAPSHOT.revision,
        currentPrice: v.advertised,
        proposedPrice: proposed,
        approvedPrice: null,
        competitorPrice: leader.comparable as number,
        grossFloor: v.advertised - dollars(2500),
        state: "recommended",
        approvedAt: null,
        assigneeId: null,
        dueAt: null,
        events: [],
      },
    });
  }
  const run = (stock: string, steps: [Actor, Action, string][]) => {
    const e = entries.find((x) => x.decision.stock === stock);
    if (!e) return;
    for (const [actor, action, t] of steps) {
      const r = transition(e.decision, actor, action, t, SNAPSHOT.revision);
      if (r.ok) e.decision = r.decision;
    }
  };
  const obs = (stock: string, price: number, t: string, src: IndependentObservation["source"] = "dealer_feed"): IndependentObservation => {
    const e = entries.find((x) => x.decision.stock === stock)!;
    return { id: `OBS-FEED-${stock}-${t.slice(11, 16).replace(":", "")}`, source: src, capturedAt: t, rooftopId: R, stock, vinRef: e.decision.vinRef, advertised: price };
  };
  const toAssigned = (stock: string, who: Actor): [Actor, Action, string][] => [
    [ACTORS.analyst, { kind: "submit" }, at(7, 20)],
    [ACTORS.manager, { kind: "approve", revision: SNAPSHOT.revision }, at(7, 45)],
    [ACTORS.manager, { kind: "assign", assignee: who, dueAt: at(12) }, at(7, 50)],
  ];
  run("DEMO-034", toAssigned("DEMO-034", ACTORS.sales1));
  run("DEMO-035", [...toAssigned("DEMO-035", ACTORS.sales1), [ACTORS.sales1, { kind: "complete" }, at(9, 10)]]);
  const e36 = entries.find((x) => x.decision.stock === "DEMO-036")!;
  run("DEMO-036", [
    ...toAssigned("DEMO-036", ACTORS.sales2),
    [ACTORS.sales2, { kind: "complete" }, at(8, 30)],
    [ACTORS.system, { kind: "verify", observation: obs("DEMO-036", e36.decision.proposedPrice, at(10, 40)) }, at(10, 41)],
  ]);
  run("DEMO-037", [
    ...toAssigned("DEMO-037", ACTORS.sales2),
    [ACTORS.sales2, { kind: "complete" }, at(8, 35)],
    [ACTORS.system, { kind: "verify", observation: obs("DEMO-037", entries.find((x) => x.decision.stock === "DEMO-037")!.decision.currentPrice, at(10, 40)) }, at(10, 41)],
  ]);
  run("DEMO-038", [[ACTORS.analyst, { kind: "submit" }, at(7, 25)]]);
  return entries;
}

let state: Entry[] = seed();
let revision = SNAPSHOT.revision;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const store = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: () => state,
  revision: () => revision,
  bumpRevision() {
    revision += 1;
    emit();
  },
  reloadRevision() {
    state = state.map((e) => ({ ...e, decision: { ...e.decision, snapshotRevision: revision }, error: null }));
    emit();
  },
  act(stock: string, actor: Actor, action: Action, when = new Date().toISOString()) {
    state = state.map((e) => {
      if (e.decision.stock !== stock) return e;
      const r = transition(e.decision, actor, action, when, revision);
      return r.ok ? { ...e, decision: r.decision, error: null } : { ...e, error: r.error };
    });
    emit();
  },
  saveDraft(stock: string, price: number) {
    state = state.map((e) => (e.decision.stock === stock ? { ...e, draftPrice: price, decision: { ...e.decision, proposedPrice: price }, error: null } : e));
    emit();
  },
  reset() {
    state = seed();
    revision = SNAPSHOT.revision;
    emit();
  },
};

export function useDecisions() {
  const entries = useSyncExternalStore(store.subscribe, store.get);
  const rev = useSyncExternalStore(store.subscribe, store.revision);
  return { entries, revision: rev };
}

export const ERROR_TEXT: Record<string, string> = {
  illegal_transition: "That step is not allowed from the current state.",
  role_not_allowed: "Your role cannot take this action.",
  rooftop_not_granted: "You are not granted this rooftop.",
  stale_revision: "A newer snapshot revision exists. Reload before deciding; your draft is kept.",
  reason_required: "A reason is required.",
  below_gross_floor: "Below the gross floor for this vehicle.",
  over_per_vehicle_limit: "Above the per-vehicle change limit.",
  would_lose_price_advantage: "That price would be at or above the lowest qualifying competitor.",
  assignee_not_in_rooftop: "That person is not in this rooftop.",
  not_assignee: "Only the assigned person can report completion.",
  self_verification_not_allowed: "Completion cannot be self-verified. Only a later independent inventory observation verifies a change.",
  only_independent_observation_verifies: "Only an independent observation can verify.",
};
