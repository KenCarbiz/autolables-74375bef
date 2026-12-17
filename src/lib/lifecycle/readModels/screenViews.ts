import type {
  BlockItem,
  FactView,
  HandoffView,
  InstallationProofView,
  LifecycleScreenView,
  PhaseView,
  StatusView,
} from "@/components/lifecycle/types";
import { dispatchLedger, type DispatchTarget } from "../dispatch";
import { retailChecks, signatureStanding, type SignatureStanding } from "../retailDelivery";
import { formatElapsed, formatStoreTime, LIFECYCLE_PHASES, taskTimeline, type LifecyclePhase } from "../stageClock";
import { STATE_LABEL, STATE_NEXT_ACTION, STATE_OWNER } from "../states";
import {
  clearanceVerdict,
  currentAddendum,
  currentPhase,
  currentProofs,
  episodeClearance,
  episodeReplacement,
  inventoryEnteredAt,
  isHeldState,
  lastConfirmedPrint,
  lifecycleState,
  phaseEnteredAt,
  taskStageEvents,
  type DealFact,
  type JourneyFacts,
  type TaskFact,
} from "./journeyFacts";

const UNKNOWN = "Unknown";
const UNAVAILABLE = "Could not be read";

const done = (label: string): StatusView => ({ tone: "ready", label });
const info = (label: string): StatusView => ({ tone: "info", label });
const hold = (label: string): StatusView => ({ tone: "hold", label });

const conditionLabel = (c: string | null) => {
  const v = String(c || "").toLowerCase();
  if (v === "cpo" || v === "certified") return "Certified pre-owned";
  if (v === "used") return "Used";
  if (v === "new") return "New";
  return "Condition unknown";
};

export const vehicleName = (f: JourneyFacts) =>
  [f.listing.ymm, f.listing.trim].filter(Boolean).join(" ").trim() || `VIN ${f.listing.vin}`;

export function unitLine(f: JourneyFacts): string {
  return [vehicleName(f), f.listing.stock ? `Stock ${f.listing.stock}` : "No stock number", `VIN ending ${f.listing.vin.slice(-6)}`].join(" \u00B7 ");
}

const time = (f: JourneyFacts, iso: string | null | undefined) => formatStoreTime(iso ?? null, f.timeZone);

const elapsed = (from: string | null, to: string) => {
  if (!from) return null;
  const a = Date.parse(from);
  const b = Date.parse(to);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, b - a) : null;
};

export function phaseViews(active: LifecyclePhase | null): PhaseView[] {
  const idx = active ? LIFECYCLE_PHASES.findIndex((p) => p.key === active) : -1;
  return LIFECYCLE_PHASES.map((p, i) => ({
    number: i + 1,
    label: p.label,
    state: idx === -1 ? "upcoming" : i < idx ? "done" : i === idx ? "active" : "upcoming",
  }));
}

function ownerFor(f: JourneyFacts, phase: LifecyclePhase): string {
  const s = lifecycleState(f);
  switch (phase) {
    case "intake":
    case "authorize":
    case "get_ready":
      return s ? STATE_OWNER[s] : UNKNOWN;
    case "verify_install":
      return "Installer";
    case "print_replace":
      return "Lot / addendum";
    case "retail_clearance":
      return "Sales manager";
    case "deal_delivery":
      return "F&I";
  }
}

function factStrip(f: JourneyFacts, phase: LifecyclePhase): FactView[] {
  const active = currentPhase(f);
  const entered = phaseEnteredAt(f, phase);
  const inPhase =
    active === phase ? formatElapsed(elapsed(entered, f.now)) : active && phaseIndex(active) > phaseIndex(phase) ? "Completed" : "Not started";
  const target = !f.deliveryTarget.ok ? UNAVAILABLE : f.deliveryTarget.value ? `${formatDay(f, f.deliveryTarget.value)} \u00B7 ${time(f, f.deliveryTarget.value)}` : "Not set";
  return [
    { label: "Current owner", value: ownerFor(f, phase) },
    { label: "Entered this phase", value: time(f, entered) },
    { label: "Time in phase", value: inPhase },
    { label: "Delivery target", value: target },
  ];
}

const phaseIndex = (p: LifecyclePhase) => LIFECYCLE_PHASES.findIndex((x) => x.key === p);

function formatDay(f: JourneyFacts, iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return UNKNOWN;
  const day = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: f.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  if (day(t) === day(Date.parse(f.now))) return "Today";
  return new Intl.DateTimeFormat("en-US", { timeZone: f.timeZone, month: "short", day: "numeric" }).format(new Date(t));
}

/** A notice that names a hold or an unreadable state; never a green light. */
function stateNotice(f: JourneyFacts): BlockItem | null {
  if (!f.lifecycle.ok) return { kind: "notice", title: "Lifecycle state could not be read", body: "Nothing on this screen is shown as complete until the vehicle's state can be read again." };
  if (!f.lifecycle.value) return { kind: "notice", title: "No lifecycle record yet", body: "This vehicle has not entered the get ready lifecycle. Intake has to create its record first." };
  const s = lifecycleState(f);
  if (!s) return { kind: "notice", title: "Unrecognized lifecycle state", body: `The server reported "${f.lifecycle.value.state}". It is not treated as any step.` };
  if (isHeldState(s)) return { kind: "notice", title: STATE_LABEL[s], body: `${f.lifecycle.value.gateReason || "No reason recorded."} Next: ${STATE_NEXT_ACTION[s]}.` };
  return null;
}

const withNotice = (items: BlockItem[], n: BlockItem | null) => (n ? [...items, n] : items);

function handoff(next: string, ctaLabel: string, ctaGlyph: HandoffView["ctaGlyph"], to: string | null, blockedReason?: string | null): HandoffView {
  return { next, ctaLabel, ctaGlyph, to: to ?? undefined, blockedReason: blockedReason ?? undefined };
}

// ── Lifecycle 01 · Intake ────────────────────────────────────────────

export function buildIntakeView(f: JourneyFacts): LifecycleScreenView {
  const s = lifecycleState(f);
  const inst = f.instance.ok ? f.instance.value : undefined;
  const items: BlockItem[] = [
    { kind: "fact", label: "Stock / VIN ending", value: `${f.listing.stock || "No stock number"} / ${f.listing.vin.slice(-6)}` },
    { kind: "fact", label: "Vehicle", value: vehicleName(f) },
    { kind: "fact", label: "Condition", value: conditionLabel(f.listing.condition) },
    { kind: "fact", label: "Owning rooftop", value: f.rooftopName || UNKNOWN },
    { kind: "fact", label: "Inventory episode", value: inst === undefined ? UNAVAILABLE : inst ? (inst.openedReason ? `Active \u00B7 ${inst.openedReason.replace(/_/g, " ")}` : "Active") : "No active episode" },
  ];
  let notice = stateNotice(f);
  if (!notice && inst === null) notice = { kind: "notice", title: "Hold: no active inventory episode", body: "Evidence cannot be attached until this VIN has an active episode at this rooftop." };
  if (!notice && s === "PRELOAD_EXCEPTION") notice = { kind: "notice", title: "Preload exception", body: f.lifecycle.ok && f.lifecycle.value?.gateReason ? f.lifecycle.value.gateReason : "The preload stopped without a recorded reason." };
  if (!notice && s && phaseIndex(currentPhase(f) ?? "intake") > 0) notice = { kind: "notice", title: "Intake complete", body: `Stock, VIN, and rooftop matched. Now: ${STATE_LABEL[s]}.` };

  const events: { time: string; text: string }[] = [];
  if (!f.ingest.ok) events.push({ time: UNKNOWN, text: "Intake history could not be read" });
  else {
    for (const step of [...f.ingest.value].sort((a, b) => String(a.firstRunAt).localeCompare(String(b.firstRunAt)))) {
      events.push({ time: time(f, step.firstRunAt), text: `${step.step.replace(/_/g, " ")}: ${step.status}${step.reason ? ` (${step.reason})` : ""}` });
    }
  }
  events.push({ time: time(f, inventoryEnteredAt(f)), text: "Vehicle added to inventory" });

  const blocked = !s ? "The lifecycle state is not readable." : s === "PRELOAD_EXCEPTION" ? "Clear the preload exception first." : s === "INGESTED" || s === "PRELOAD_RUNNING" ? "The preload has not finished." : null;
  return {
    title: "Vehicle intake",
    subtitle: unitLine(f),
    titleGlyph: "car",
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "intake"),
    primary: { glyph: "car", title: "Vehicle identity", items: withNotice(items, notice) },
    secondary: { glyph: "checkCircle", title: "Intake history", items: [{ kind: "events", events }] },
    handoff: handoff("Manager intake", "Open manager intake", "car", "/get-ready-command", blocked),
  };
}

// ── Lifecycle 02 · Manager authorization ────────────────────────────

const DEPT_LABEL: Record<string, string> = { service: "Service", detail: "Detail", vendor: "Prep & install", recon: "Recon", prep: "Prep & install" };
const deptLabel = (d: string) => DEPT_LABEL[d] ?? d.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const DEPT_GLYPH: Record<string, "fork" | "list" | "cameraCheck" | "dollar"> = { service: "fork", detail: "list", vendor: "cameraCheck", prep: "cameraCheck", recon: "dollar" };

function episodeTasks(f: JourneyFacts): TaskFact[] | null {
  if (!f.tasks.ok || !f.instance.ok || !f.instance.value) return null;
  const inst = f.instance.value.id;
  return f.tasks.value.filter((t) => t.vehicleInstanceId === inst && !t.supersededAt);
}

export function buildAuthorizationView(f: JourneyFacts): LifecycleScreenView {
  const lc = f.lifecycle.ok ? f.lifecycle.value : null;
  const tasks = episodeTasks(f);
  const items: BlockItem[] = [];
  if (tasks === null) items.push({ kind: "notice", title: "Department work could not be read", body: "No assignment is shown until the task list can be read for this inventory episode." });
  else if (tasks.length === 0) items.push({ kind: "fact", label: "Department work", value: "None created yet" });
  for (const t of tasks ?? []) {
    items.push({
      kind: "task",
      glyph: DEPT_GLYPH[t.department] ?? "fork",
      title: deptLabel(t.department),
      detail: t.dueAt ? `Due ${time(f, t.dueAt)}` : "No due time",
      status: t.completedAt ? done("Completed") : t.startedAt ? info("In progress") : info("Queued"),
    });
  }
  items.push({ kind: "fact", label: "Authorized", value: lc?.authorizedAt ? time(f, lc.authorizedAt) : lc ? "Not yet" : UNKNOWN });

  const targets: DispatchTarget[] = [...new Set([...(tasks ?? []).map((t) => t.department), ...(f.dispatches.ok ? f.dispatches.value.map((d) => d.dept) : [])])]
    .map((d) => ({ key: d, name: deptLabel(d), kind: d === "vendor" ? "vendor" : "dept" }));
  const ledger = f.dispatches.ok
    ? dispatchLedger(targets, f.dispatches.value.map((d) => ({ targetKey: d.dept, status: d.failed ? "failed" as const : "dispatched" as const, occurredAt: d.at })))
    : null;
  const secondary: BlockItem[] = ledger === null
    ? [{ kind: "notice", title: "Dispatch record could not be read", body: "Outstanding assignments are not shown as sent." }]
    : ledger.length === 0
      ? [{ kind: "fact", label: "Dispatch", value: "Nothing dispatched yet" }]
      : ledger.map((r) => ({ kind: "fact" as const, label: r.target.name, value: r.outcome === "dispatched" ? `Sent ${time(f, r.lastAt)}` : r.outcome === "failed" ? `Failed ${time(f, r.lastAt)}, not reached` : "Not sent" }));
  secondary.push({ kind: "notice", title: "One authorization", body: "A failed or missing dispatch stays listed for follow-up and never reverses the manager's authorization." });

  const s = lifecycleState(f);
  const blocked = s === "AWAITING_MANAGER_AUTHORIZATION" || (s && phaseIndex(currentPhase(f) ?? "intake") > 1) ? null : "This vehicle is not waiting for manager authorization.";
  return {
    title: "Authorize Get Ready",
    subtitle: unitLine(f),
    titleGlyph: "fork",
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "authorize"),
    primary: { glyph: "fork", title: "Work to authorize", items: withNotice(items, stateNotice(f)) },
    secondary: { glyph: "checkCircle", title: "Dispatch record", items: secondary },
    handoff: handoff("Service, detail, and prep", "Open Get Ready Command", "fork", `/get-ready-command/${f.listing.id}`, blocked),
  };
}

// ── Lifecycle 03 · Get Ready ─────────────────────────────────────────

export interface TaskDurations {
  queueMs: number | null;
  activeMs: number | null;
  blockedMs: number;
  elapsedMs: number | null;
}

/** Queue = entered to started; active = started to done (or now) minus blocked; blocked from hold records. */
export function taskDurations(f: JourneyFacts, taskId: string): TaskDurations {
  const inst = f.instance.ok && f.instance.value ? f.instance.value.id : "";
  const events = taskStageEvents(f.tasks.ok ? f.tasks.value : [], f.holds.ok ? f.holds.value : [], inst);
  const tl = taskTimeline(events, inst, taskId, f.now);
  const end = tl.completedAt ?? f.now;
  const queueMs = tl.enteredAt && tl.startedAt ? elapsed(tl.enteredAt, tl.startedAt) : null;
  const run = tl.startedAt ? elapsed(tl.startedAt, end) : null;
  return { queueMs, activeMs: run === null ? null : Math.max(0, run - tl.blockedMs), blockedMs: tl.blockedMs, elapsedMs: tl.enteredAt ? elapsed(tl.enteredAt, end) : null };
}

export function buildGetReadyView(f: JourneyFacts): LifecycleScreenView {
  const tasks = episodeTasks(f);
  const holds = f.holds.ok ? f.holds.value : null;
  const items: BlockItem[] = [];
  if (tasks === null) items.push({ kind: "notice", title: "Department work could not be read", body: "No work is shown as complete until the task list can be read." });
  for (const t of tasks ?? []) {
    const openHold = holds?.find((h) => h.taskId === t.id && !h.releasedAt);
    const status = t.completedAt ? done("Completed") : openHold ? hold("Blocked") : t.startedAt ? info("In progress") : t.waitingOn ? hold(`Waiting on ${t.waitingOn}`) : info("Queued");
    const detail = t.completedAt
      ? `Cleared ${time(f, t.completedAt)}`
      : openHold
        ? `Blocked ${time(f, openHold.placedAt)} \u00B7 ${openHold.reason || "no reason recorded"}`
        : t.startedAt
          ? `Started ${time(f, t.startedAt)}`
          : `Queued ${time(f, t.createdAt)}`;
    items.push({ kind: "task", glyph: DEPT_GLYPH[t.department] ?? "fork", title: deptLabel(t.department), detail, status });
  }
  const focus = (tasks ?? []).find((t) => !t.completedAt) ?? [...(tasks ?? [])].sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))[0];
  const timing: BlockItem[] = [{ kind: "fact", label: "Inventory age", value: formatElapsed(elapsed(inventoryEnteredAt(f), f.now)) }];
  if (focus) {
    const d = taskDurations(f, focus.id);
    timing.push(
      { kind: "fact", label: `${deptLabel(focus.department)} elapsed`, value: formatElapsed(d.elapsedMs) },
      { kind: "fact", label: "Queue time", value: formatElapsed(d.queueMs) },
      { kind: "fact", label: "Active work", value: formatElapsed(d.activeMs) },
      { kind: "fact", label: "Blocked time", value: holds === null ? UNKNOWN : formatElapsed(d.blockedMs) },
    );
  }
  timing.push({ kind: "notice", title: "Clocks follow recorded work", body: "Times come from task and hold records. A price edit, refresh or document change does not reset them." });
  return {
    title: "Get Ready work in progress",
    subtitle: unitLine(f),
    titleGlyph: "fork",
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "get_ready"),
    primary: { glyph: "fork", title: "Department work", items: withNotice(items, stateNotice(f)) },
    secondary: { glyph: "checkCircle", title: "Timing", items: timing },
    handoff: handoff(focus ? deptLabel(focus.department) : "Get Ready", "Open Get Ready task", "fork", `/get-ready-command/${f.listing.id}`),
  };
}

// ── Lifecycle 04 · Install verification and Workspace 04 ─────────────

export function buildInstallVerificationView(f: JourneyFacts): LifecycleScreenView {
  const proofs = currentProofs(f);
  const items: BlockItem[] = [];
  if (proofs === null) items.push({ kind: "notice", title: "Installation evidence could not be read", body: "Evidence counts only for the active inventory episode, which could not be confirmed." });
  else if (proofs.length === 0) items.push({ kind: "fact", label: "Installation evidence", value: "None submitted" });
  for (const p of proofs ?? []) {
    items.push({
      kind: "task",
      glyph: "cameraCheck",
      title: p.productName,
      detail: `${p.hasPhoto ? "Photo" : "No photo"} \u00B7 ${p.hasSignature ? "signed" : "no signature"} \u00B7 installed ${time(f, p.installedAt)} (installer reported)`,
      status: p.reviewState === "rejected"
        ? hold(p.reviewReason ? `Rejected: ${p.reviewReason}` : "Rejected")
        : p.reviewState === "pending"
          ? hold("Waiting for review")
          : p.verifiedAt && p.hasPhoto && p.hasSignature ? done(`Verified ${time(f, p.verifiedAt)}`) : hold("Not verified"),
    });
  }
  const excluded = f.proofs.ok && proofs ? f.proofs.value.length - proofs.length : 0;
  if (excluded > 0) items.push({ kind: "fact", label: "Not counted", value: `${excluded} from another episode, duplicate, or non-catalog` });

  const printed = lastConfirmedPrint(f);
  const task = episodeReplacement(f);
  const after: BlockItem[] = [
    { kind: "task", glyph: "checkCircle", title: "Vehicle record", detail: "Only verified, current-episode catalog equipment updates it", status: info("Rule") },
    {
      kind: "task",
      glyph: "printer",
      title: "Lot label",
      detail: printed === undefined ? UNAVAILABLE : printed ? `Version ${printed.version ?? "?"} printed ${time(f, printed.printedAt)}` : "Not printed yet: first print, no replacement",
      status: task === undefined ? hold("Unknown") : task && !task.replacedAt ? hold(`Replacement v${task.targetVersion} open`) : info(printed ? "No open replacement" : "First print"),
    },
    { kind: "notice", title: "Separate timestamps", body: "The installer's reported time and the server verification time are kept apart." },
  ];
  return {
    title: "Verify installation",
    subtitle: unitLine(f),
    titleGlyph: "cameraCheck",
    photo: { photo: "install", height: 104 },
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "verify_install"),
    primary: { glyph: "list", title: "Installation evidence", items },
    secondary: { glyph: "tag", title: "After verification", items: after },
    handoff: handoff("Verification and lot labels", "Open vehicle file", "cameraCheck", `/vehicle-file/${f.listing.id}`),
  };
}

export function buildInstallationProofView(f: JourneyFacts): InstallationProofView {
  const proofs = currentProofs(f);
  const latest = proofs && proofs.length ? [...proofs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] : null;
  const status = (ok: boolean, yes: string, no: string): StatusView => (ok ? done(yes) : hold(no));
  return {
    title: "Installation proof",
    subtitle: unitLine(f),
    evidenceHeading: { glyph: "cameraCheck", title: "Submitted evidence", caption: proofs === null ? "Evidence for this episode could not be read." : "Current inventory episode only." },
    evidence: [
      { glyph: "list", title: "Equipment installed", detail: latest ? latest.productName : "No catalog equipment submitted", trailing: { kind: "status", status: status(!!latest, "Selected", "Missing") } },
      { glyph: "cameraCheck", title: "On-vehicle photo", detail: latest?.hasPhoto ? `Photo on file for stock ${f.listing.stock || "unknown"}` : "No photo on file", trailing: { kind: "status", status: status(!!latest?.hasPhoto, "Attached", "Missing") } },
      { glyph: "signature", title: "Installer signature", detail: latest?.hasSignature ? "Captured with the submission" : "No signature on file", trailing: { kind: "status", status: status(!!latest?.hasSignature, "Signed", "Missing") } },
    ],
    installedAt: latest ? `Installed ${time(f, latest.installedAt)} (installer reported) \u00B7 received ${time(f, latest.createdAt)}` : "Installed time: Unknown",
    submitLabel: "Open vehicle file",
    resultHeading: { glyph: "tag", title: "After verification", caption: "What the lot team will see." },
    steps: [
      { glyph: "checkCircle", title: "Vehicle record updates", detail: "Verified equipment for this episode is added; a photo alone is not verification." },
      { glyph: "printer", title: "Replacement task appears if needed", detail: "Only when the new equipment changes a label that was already confirmed printed." },
      { glyph: "labelSign", title: "Lot team confirms replacement", detail: "The task closes after the updated label is placed on the vehicle." },
    ],
  };
}

// ── Lifecycle 05 · Print and replacement ─────────────────────────────

export function buildPrintReplacementView(f: JourneyFacts): LifecycleScreenView {
  const doc = currentAddendum(f);
  const printed = lastConfirmedPrint(f);
  const task = episodeReplacement(f);
  const items: BlockItem[] = [];
  if (doc === undefined || task === undefined) items.push({ kind: "notice", title: "Label status could not be read", body: "Nothing is shown as printed or replaced until the document ledger and task can be read." });
  if (task && !task.replacedAt) {
    items.push(
      { kind: "notice", title: task.reason, body: `Version ${printed?.version ?? "?"} was confirmed printed${printed?.printedAt ? ` at ${time(f, printed.printedAt)}` : ""}. Version ${task.targetVersion} is required.` },
      { kind: "fact", label: "Replacement task opened", value: time(f, task.openedAt) },
      { kind: "task", glyph: "printer", title: `Print version ${task.targetVersion}`, detail: "Confirm the exact version that printed", status: task.printConfirmedAt ? done(`Printed ${time(f, task.printConfirmedAt)}`) : info("Next") },
      { kind: "task", glyph: "labelSign", title: "Confirm label on vehicle", detail: "Only after the new version printed", status: info(task.printConfirmedAt ? "Next" : "Pending") },
    );
  } else if (doc !== undefined) {
    items.push(
      { kind: "fact", label: "Current addendum", value: doc ? `Version ${doc.version ?? "?"} \u00B7 ${doc.status ?? "unknown"}` : "None approved" },
      { kind: "fact", label: "Confirmed print", value: printed ? `Version ${printed.version ?? "?"} \u00B7 ${time(f, printed.printedAt)}` : "Not printed" },
      { kind: "fact", label: "Label on vehicle", value: task?.replacedAt ? `Replaced ${time(f, task.replacedAt)}` : "Not confirmed" },
    );
  }
  const preview: BlockItem = {
    kind: "preview",
    brand: (f.rooftopName || "Dealer").toUpperCase(),
    caption: "Dealer addendum \u00B7 current version",
    vehicle: vehicleName(f),
    facts: [
      { label: "Stock", value: f.listing.stock || "No stock number" },
      { label: "Verified dealer equipment", value: (currentProofs(f) ?? []).filter((p) => p.verifiedAt).map((p) => p.productName).join(", ") || "None verified" },
      { label: "Label version", value: doc ? `v${doc.version ?? "?"}` : "None" },
    ],
  };
  const blocked = doc === null ? "No approved addendum exists yet." : doc === undefined ? "Label status could not be read." : null;
  return {
    title: task && !task.replacedAt ? "Regenerate addendum" : "Print lot addendum",
    subtitle: unitLine(f),
    titleGlyph: "printer",
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "print_replace"),
    primary: { glyph: "tag", title: task && !task.replacedAt ? "Replacement required" : "Lot label", items },
    secondary: { glyph: "printer", title: "Addendum preview", items: [preview] },
    handoff: handoff("Lot replacement confirmation", "Open Print Center", "printer", `/print-center/${f.listing.id}`, blocked),
  };
}

// ── Lifecycle 06 · Retail clearance ──────────────────────────────────

const SAFETY_BLOCK = /INSPECTION|K208|FAILED|RECALL|REINSPECTION/;

export function buildRetailClearanceView(f: JourneyFacts): LifecycleScreenView {
  const clearance = episodeClearance(f);
  const task = episodeReplacement(f);
  const deal = f.deal !== "not_permitted" && f.deal.ok ? f.deal.value : null;
  const safety = clearance === undefined || clearance === null ? null : clearance.reasonCodes.some((c) => SAFETY_BLOCK.test(c)) ? false : true;
  const checks = retailChecks(
    {
      listingVisible: f.listing.publishedAt ? true : f.listing.status ? false : null,
      labelOnVehicle: task === undefined ? null : task && !task.replacedAt ? false : task?.replacedAt ? true : null,
      priceValidated: deal ? deal.priceVerified : null,
      safetyEvidenceCurrent: safety,
      serverClearance: clearanceVerdict(clearance),
    },
    f.listing.id,
  );
  const word = { met: "Met", blocked: "Blocked", unknown: "Unknown" } as const;
  const glyph = { marketing: "car", label: "printer", price: "dollar", safety: "list", clearance: "checkCircle" } as const;
  const items: BlockItem[] = checks.slice(0, 4).map((c) => ({
    kind: "task",
    glyph: glyph[c.key],
    title: c.label,
    detail: `${c.owner}`,
    status: c.state === "met" ? done(word.met) : c.state === "blocked" ? hold(word.blocked) : hold(word.unknown),
  }));
  const server = checks[4];
  const lc = f.lifecycle.ok ? f.lifecycle.value : null;
  const secondary: BlockItem[] = [
    { kind: "fact", label: "Publishing status", value: f.listing.publishedAt ? `Published ${time(f, f.listing.publishedAt)}` : "Not published" },
    { kind: "fact", label: "Server clearance", value: clearance === undefined ? UNAVAILABLE : clearance ? `${clearance.state.replace(/_/g, " ")} \u00B7 ${time(f, clearance.computedAt)}` : "Not computed" },
    { kind: "fact", label: "Retail ready", value: lc?.retailReadyAt ? time(f, lc.retailReadyAt) : "Not marked" },
    { kind: "notice", title: "Published is not cleared", body: "Marketing visibility, the lot label and server clearance are separate checks. Unknown is never shown as cleared." },
  ];
  const blocked = server.state === "met" ? null : server.state === "unknown" ? "Server clearance could not be read." : "Server clearance is blocked.";
  return {
    title: "Review retail readiness",
    subtitle: unitLine(f),
    titleGlyph: "checkCircle",
    photo: { photo: "showroom", height: 104 },
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "retail_clearance"),
    primary: { glyph: "checkCircle", title: "Readiness checks", items },
    secondary: { glyph: "labelSign", title: "Release decision", items: secondary },
    handoff: handoff("F&I and delivery", "Open retail decision", "checkCircle", `/get-ready-command/${f.listing.id}`, blocked),
  };
}

// ── Lifecycle 07 · Deal and delivery ─────────────────────────────────

export function buildDealDeliveryView(f: JourneyFacts): LifecycleScreenView | { notPermitted: true } {
  if (f.deal === "not_permitted") return { notPermitted: true };
  const deal = f.deal.ok ? f.deal.value : undefined;
  const verdict = clearanceVerdict(episodeClearance(f));
  const standing = deal && deal.currentDealVersion !== null
    ? signatureStanding(deal.signedDealVersion !== null && deal.signedAt ? { documentId: deal.id, signedVersion: deal.signedDealVersion, signedAt: deal.signedAt } : null, deal.currentDealVersion)
    : null;
  const task = episodeReplacement(f);
  const items: BlockItem[] = [
    { kind: "task", glyph: "checkCircle", title: "Retail clearance", detail: "Server delivery clearance", status: verdict === "cleared" ? done("Cleared") : verdict === "blocked" ? hold("Blocked") : hold("Unknown") },
    {
      kind: "task",
      glyph: "signature",
      title: "Customer paperwork",
      detail: deal === undefined ? UNAVAILABLE : !deal ? "No deal for this vehicle" : deal.currentDealVersion === null ? "No deal version recorded" : `Deal version ${deal.currentDealVersion}`,
      status: standing === "current" ? done("Signed") : standing === "reconsent_required" ? hold("Re-consent required") : hold("Unsigned"),
    },
    { kind: "task", glyph: "printer", title: "Vehicle addendum", detail: task && !task.replacedAt ? `Replacement v${task.targetVersion} outstanding` : "No open replacement", status: task === undefined ? hold("Unknown") : task && !task.replacedAt ? hold("Outstanding") : info("No replacement due") },
    { kind: "fact", label: "Customer delivery target", value: f.deliveryTarget.ok && f.deliveryTarget.value ? time(f, f.deliveryTarget.value) : "Not set" },
  ];
  const lc = f.lifecycle.ok ? f.lifecycle.value : null;
  const events = [
    lc?.retailReadyAt ? { time: time(f, lc.retailReadyAt), text: "Marked retail ready" } : null,
    deal?.createdAt ? { time: time(f, deal.createdAt), text: "Deal created" } : null,
    deal?.signedAt ? { time: time(f, deal.signedAt), text: `Customer signed deal version ${deal.signedDealVersion ?? "?"}` } : null,
    deal?.deliveredAt ? { time: time(f, deal.deliveredAt), text: "Handover recorded" } : null,
  ].filter((e): e is { time: string; text: string } => !!e);
  const blockedReason = deal?.deliveredAt ? null : handoverBlocker(verdict, standing, deal);
  return {
    title: "Deal & delivery",
    subtitle: unitLine(f),
    titleGlyph: "signature",
    phases: phaseViews(currentPhase(f)),
    facts: factStrip(f, "deal_delivery"),
    primary: { glyph: "signature", title: "Delivery checklist", items },
    secondary: {
      glyph: "checkCircle",
      title: "Delivery history",
      items: [
        events.length ? { kind: "events", events } : { kind: "fact", label: "History", value: "No delivery events yet" },
        { kind: "notice", title: "Handover is separate", body: "Deal creation, signing and sold status do not record physical delivery." },
      ],
    },
    handoff: handoff("Vehicle history", "Open deal", "signature", deal ? `/deals/${deal.id}` : null, blockedReason),
  };
}

/**
 * Why handover cannot be recorded yet. The actor, server time and receipt are
 * supplied by the server at recording time, so only the evidence gates apply here.
 */
export function handoverBlocker(clearance: "cleared" | "blocked" | null, standing: SignatureStanding | null, deal: DealFact | null | undefined): string | null {
  if (deal === undefined) return "The deal could not be read.";
  if (!deal) return "No deal exists for this vehicle.";
  if (clearance !== "cleared") return clearance === null ? "Delivery clearance could not be read." : "Delivery clearance is not met.";
  if (standing !== "current") return standing === "reconsent_required" ? "The customer must consent to the current deal version." : "Required paperwork is unsigned.";
  return null;
}

export const SCREEN_BUILDERS = {
  intake: buildIntakeView,
  authorize: buildAuthorizationView,
  get_ready: buildGetReadyView,
  verify_install: buildInstallVerificationView,
  print_replace: buildPrintReplacementView,
  retail_clearance: buildRetailClearanceView,
} as const;
