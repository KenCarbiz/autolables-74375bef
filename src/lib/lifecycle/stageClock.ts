export type LifecyclePhase =
  | "intake"
  | "authorize"
  | "get_ready"
  | "verify_install"
  | "print_replace"
  | "retail_clearance"
  | "deal_delivery";

export const LIFECYCLE_PHASES: { key: LifecyclePhase; label: string }[] = [
  { key: "intake", label: "Intake" },
  { key: "authorize", label: "Authorize" },
  { key: "get_ready", label: "Get Ready" },
  { key: "verify_install", label: "Verify install" },
  { key: "print_replace", label: "Print / replace" },
  { key: "retail_clearance", label: "Retail clearance" },
  { key: "deal_delivery", label: "Deal & delivery" },
];

export type StageEventType =
  | "phase_entered"
  | "task_entered"
  | "task_started"
  | "task_blocked"
  | "task_resumed"
  | "task_completed";

/** One server-recorded transition. occurredAt is the server's event time, never a client clock. */
export interface StageEvent {
  vehicleInstanceId: string;
  type: StageEventType;
  phase?: LifecyclePhase;
  taskKey?: string;
  occurredAt: string;
  actor?: string | null;
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

const forInstance = (events: StageEvent[], instanceId: string) =>
  events
    .filter((e) => e.vehicleInstanceId === instanceId && ms(e.occurredAt) !== null)
    .sort((a, b) => (ms(a.occurredAt) as number) - (ms(b.occurredAt) as number));

export interface PhaseClock {
  phase: LifecyclePhase;
  /** null when no entry event exists for this episode: shown as unknown, never guessed. */
  enteredAt: string | null;
  ageMs: number | null;
}

/**
 * Phase age runs from the latest recorded entry into that phase on the current
 * inventory episode. Only phase_entered moves it, so an unrelated label edit,
 * a task in another phase, or an earlier episode of the same VIN cannot reset it.
 */
export function phaseClock(events: StageEvent[], instanceId: string, phase: LifecyclePhase, now: string): PhaseClock {
  const entries = forInstance(events, instanceId).filter((e) => e.type === "phase_entered" && e.phase === phase);
  const last = entries[entries.length - 1];
  const nowMs = ms(now);
  if (!last || nowMs === null) return { phase, enteredAt: last?.occurredAt ?? null, ageMs: null };
  return { phase, enteredAt: last.occurredAt, ageMs: Math.max(0, nowMs - (ms(last.occurredAt) as number)) };
}

export type TaskState = "not_entered" | "waiting" | "in_progress" | "blocked" | "completed";

export interface TaskTimeline {
  taskKey: string;
  state: TaskState;
  enteredAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  /** Total time spent blocked, including an open block up to now. */
  blockedMs: number;
  blockedSince: string | null;
}

export function taskTimeline(events: StageEvent[], instanceId: string, taskKey: string, now: string): TaskTimeline {
  const t: TaskTimeline = { taskKey, state: "not_entered", enteredAt: null, startedAt: null, completedAt: null, blockedMs: 0, blockedSince: null };
  for (const e of forInstance(events, instanceId)) {
    if (e.taskKey !== taskKey) continue;
    switch (e.type) {
      case "task_entered":
        t.enteredAt ??= e.occurredAt;
        if (t.state === "not_entered") t.state = "waiting";
        break;
      case "task_started":
        t.startedAt ??= e.occurredAt;
        t.enteredAt ??= e.occurredAt;
        if (t.state !== "completed" && t.state !== "blocked") t.state = "in_progress";
        break;
      case "task_blocked":
        if (t.state !== "completed" && !t.blockedSince) {
          t.blockedSince = e.occurredAt;
          t.state = "blocked";
        }
        break;
      case "task_resumed":
        if (t.blockedSince) {
          t.blockedMs += (ms(e.occurredAt) as number) - (ms(t.blockedSince) as number);
          t.blockedSince = null;
          t.state = t.startedAt ? "in_progress" : "waiting";
        }
        break;
      case "task_completed":
        if (t.blockedSince) {
          t.blockedMs += (ms(e.occurredAt) as number) - (ms(t.blockedSince) as number);
          t.blockedSince = null;
        }
        t.completedAt ??= e.occurredAt;
        t.state = "completed";
        break;
      default:
        break;
    }
  }
  const nowMs = ms(now);
  if (t.blockedSince && nowMs !== null) t.blockedMs += Math.max(0, nowMs - (ms(t.blockedSince) as number));
  return t;
}

export interface TaskDependency {
  taskKey: string;
  /** Tasks that must complete first. Tasks with no prerequisites may run in parallel. */
  requires: string[];
  owner: string;
}

export interface HoldExplanation {
  taskKey: string;
  heldBy: { taskKey: string; owner: string }[];
}

/** Which tasks cannot start yet, and which unfinished prerequisite (and its owner) holds each one. */
export function dependencyHolds(deps: TaskDependency[], timelines: Record<string, TaskTimeline>): HoldExplanation[] {
  const owners = new Map(deps.map((d) => [d.taskKey, d.owner]));
  const holds: HoldExplanation[] = [];
  for (const d of deps) {
    if (timelines[d.taskKey]?.state === "completed") continue;
    const heldBy = d.requires
      .filter((k) => timelines[k]?.state !== "completed")
      .map((k) => ({ taskKey: k, owner: owners.get(k) ?? "Unassigned" }));
    if (heldBy.length) holds.push({ taskKey: d.taskKey, heldBy });
  }
  return holds;
}

export interface StationFact {
  name: string;
  done: boolean;
  /** Server time the station was signed off; null when done but the time was not recorded. */
  completedAt: string | null;
}

/**
 * When the first open station became the vehicle's stage: the sign-off of the
 * station before it, or intake for the first station. Edits elsewhere (an
 * addendum save, a price change) never move it. A predecessor that is done
 * with no recorded time leaves the entry unknown rather than guessed.
 */
export function openStationEnteredAt(stations: StationFact[], intakeAt: string | null): { station: string | null; enteredAt: string | null } {
  const idx = stations.findIndex((s) => !s.done);
  if (idx === -1) return { station: null, enteredAt: null };
  if (idx === 0) return { station: stations[0].name, enteredAt: intakeAt };
  return { station: stations[idx].name, enteredAt: stations[idx - 1].completedAt };
}

/** "35 min", "2 h 5 min", "Unknown" for a missing clock. */
export function formatElapsed(ageMs: number | null): string {
  if (ageMs === null) return "Unknown";
  const minutes = Math.floor(ageMs / 60000);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** Server time rendered in the rooftop's own zone, never the viewer's. */
export function formatStoreTime(iso: string | null, timeZone: string): string {
  const t = ms(iso);
  if (t === null) return "Unknown";
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(t));
}
