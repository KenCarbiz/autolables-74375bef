import { DEFAULT_POLICY, type Cents, type Policy } from "./engine";

// Decision lifecycle for the preview. A completion is only ever what the
// employee reported; "verified" comes solely from a later, independent
// inventory observation that matches the approved target in scope.

export type DecisionState =
  | "recommended"
  | "submitted"
  | "approved"
  | "assigned"
  | "completed"
  | "verified"
  | "held"
  | "rejected"
  | "exception";

export type Role = "analyst" | "manager" | "salesperson" | "executive" | "system";

export interface Actor {
  id: string;
  name: string;
  role: Role;
  rooftopIds: string[];
}

export interface DecisionEvent {
  seq: number;
  at: string;
  actorId: string;
  action: string;
  from: DecisionState;
  to: DecisionState;
  reason?: string;
  observationId?: string;
}

export interface Decision {
  id: string;
  vehicleId: string;
  stock: string;
  vinRef: string;
  rooftopId: string;
  snapshotRevision: number;
  currentPrice: Cents;
  proposedPrice: Cents;
  approvedPrice: Cents | null;
  competitorPrice: Cents;
  grossFloor: Cents;
  state: DecisionState;
  approvedAt: string | null;
  assigneeId: string | null;
  dueAt: string | null;
  events: DecisionEvent[];
}

export interface IndependentObservation {
  id: string;
  source: "dealer_feed" | "marketcheck" | "employee_report" | "copied_assignment";
  capturedAt: string;
  rooftopId: string;
  stock: string;
  vinRef: string;
  advertised: Cents;
}

export type Action =
  | { kind: "submit" }
  | { kind: "approve"; revision: number }
  | { kind: "modify"; revision: number; price: Cents; reason: string }
  | { kind: "hold"; reason: string }
  | { kind: "reject"; reason: string }
  | { kind: "assign"; assignee: Actor; dueAt: string; reason?: string }
  | { kind: "complete" }
  | { kind: "verify"; observation: IndependentObservation }
  | { kind: "selfVerify" };

export type Result = { ok: true; decision: Decision } | { ok: false; error: string };

const fail = (error: string): Result => ({ ok: false, error });

function push(d: Decision, actor: Actor, at: string, action: string, to: DecisionState, extra: Partial<DecisionEvent> = {}): Decision {
  const ev: DecisionEvent = { seq: d.events.length + 1, at, actorId: actor.id, action, from: d.state, to, ...extra };
  return { ...d, state: to, events: [...d.events, ev] };
}

export function policyCheck(d: Decision, price: Cents, policy: Policy = DEFAULT_POLICY): string | null {
  if (price < d.grossFloor) return "below_gross_floor";
  if (price - d.currentPrice > policy.maxIncrease) return "over_per_vehicle_limit";
  if (price > d.currentPrice && price >= d.competitorPrice) return "would_lose_price_advantage";
  return null;
}

export function transition(d: Decision, actor: Actor, action: Action, at: string, currentRevision: number, policy: Policy = DEFAULT_POLICY): Result {
  if (!actor.rooftopIds.includes(d.rooftopId)) return fail("rooftop_not_granted");
  const isManager = actor.role === "manager";
  switch (action.kind) {
    case "submit":
      if (d.state !== "recommended") return fail("illegal_transition");
      if (actor.role !== "analyst" && !isManager) return fail("role_not_allowed");
      return { ok: true, decision: push(d, actor, at, "submit", "submitted") };
    case "approve":
    case "modify": {
      if (d.state !== "submitted" && d.state !== "held") return fail("illegal_transition");
      if (!isManager) return fail("role_not_allowed");
      if (action.revision !== currentRevision || d.snapshotRevision !== currentRevision) return fail("stale_revision");
      const price = action.kind === "modify" ? action.price : d.proposedPrice;
      if (action.kind === "modify" && !action.reason.trim()) return fail("reason_required");
      const breach = policyCheck(d, price, policy);
      if (breach) return fail(breach);
      const next = push(d, actor, at, action.kind, "approved", action.kind === "modify" ? { reason: action.reason } : {});
      return { ok: true, decision: { ...next, approvedPrice: price, approvedAt: at } };
    }
    case "hold":
    case "reject":
      if (d.state !== "submitted" && d.state !== "held") return fail("illegal_transition");
      if (!isManager) return fail("role_not_allowed");
      if (!action.reason.trim()) return fail("reason_required");
      return { ok: true, decision: push(d, actor, at, action.kind, action.kind === "hold" ? "held" : "rejected", { reason: action.reason }) };
    case "assign": {
      if (d.state !== "approved" && d.state !== "assigned" && d.state !== "exception") return fail("illegal_transition");
      if (!isManager) return fail("role_not_allowed");
      if (!action.assignee.rooftopIds.includes(d.rooftopId)) return fail("assignee_not_in_rooftop");
      if (d.state !== "approved" && !action.reason?.trim()) return fail("reason_required");
      const next = push(d, actor, at, d.state === "approved" ? "assign" : "reassign", "assigned", action.reason ? { reason: action.reason } : {});
      return { ok: true, decision: { ...next, assigneeId: action.assignee.id, dueAt: action.dueAt } };
    }
    case "complete":
      if (d.state !== "assigned") return fail("illegal_transition");
      if (actor.id !== d.assigneeId) return fail("not_assignee");
      return { ok: true, decision: push(d, actor, at, "report_complete", "completed") };
    case "selfVerify":
      return fail("self_verification_not_allowed");
    case "verify": {
      if (actor.role !== "system") return fail("only_independent_observation_verifies");
      if (d.state !== "completed" && d.state !== "assigned") return fail("illegal_transition");
      const o = action.observation;
      const reason =
        o.source === "employee_report" || o.source === "copied_assignment"
          ? "observation_not_independent"
          : !d.approvedAt || Date.parse(o.capturedAt) <= Date.parse(d.approvedAt)
            ? "observation_not_after_approval"
            : o.rooftopId !== d.rooftopId
              ? "wrong_rooftop"
              : o.stock !== d.stock || o.vinRef !== d.vinRef
                ? "wrong_vehicle"
                : o.advertised !== d.approvedPrice
                  ? "price_does_not_match_approved_target"
                  : null;
      if (reason) return { ok: true, decision: push(d, actor, at, "verification_exception", "exception", { reason, observationId: o.id }) };
      return { ok: true, decision: push(d, actor, at, "verify", "verified", { observationId: o.id }) };
    }
  }
}

export const STATE_LABEL: Record<DecisionState, string> = {
  recommended: "Recommended",
  submitted: "Submitted",
  approved: "Approved",
  assigned: "Assigned",
  completed: "Completed (reported)",
  verified: "Verified",
  held: "On hold",
  rejected: "Rejected",
  exception: "Exception",
};
