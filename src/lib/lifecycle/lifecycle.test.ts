import { describe, expect, it } from "vitest";
import { dependencyHolds, formatElapsed, formatStoreTime, openStationEnteredAt, phaseClock, taskTimeline, type StageEvent } from "./stageClock";
import { attemptsFromNotifyResult, dispatchLedger, planDispatchRetry, type DispatchTarget } from "./dispatch";
import {
  confirmPhysicalReplacement,
  confirmReplacementPrint,
  labelFingerprint,
  planLabelAction,
  replacementStep,
  verifiedEquipment,
  type ConfirmedPrint,
  type InstallEvidence,
  type LabelContent,
  type ReplacementTask,
} from "./labelReplacement";
import {
  addendumStatus,
  batchJobKey,
  changeRooftop,
  confirmBatchPages,
  emptySelection,
  planBatch,
  rankSearch,
  remainingItems,
  selectMany,
  staleRows,
  toggleSelected,
  type BatchCandidate,
  type BatchJobState,
} from "./lotAddendums";
import { canRecordHandover, retailChecks, signatureStanding } from "./retailDelivery";

const T = "tenant-harte";
const CUR = "inst-2";
const OLD = "inst-1";

describe("stage clocks", () => {
  const events: StageEvent[] = [
    { vehicleInstanceId: OLD, type: "phase_entered", phase: "get_ready", occurredAt: "2026-06-01T12:00:00Z" },
    { vehicleInstanceId: CUR, type: "phase_entered", phase: "get_ready", occurredAt: "2026-12-16T16:20:00Z" },
    { vehicleInstanceId: CUR, type: "task_entered", taskKey: "prep", occurredAt: "2026-12-16T16:20:00Z" },
    { vehicleInstanceId: CUR, type: "task_started", taskKey: "prep", occurredAt: "2026-12-16T16:25:00Z" },
    { vehicleInstanceId: CUR, type: "task_blocked", taskKey: "prep", occurredAt: "2026-12-16T16:30:00Z" },
    { vehicleInstanceId: CUR, type: "task_resumed", taskKey: "prep", occurredAt: "2026-12-16T16:40:00Z" },
  ];

  it("measures phase age from the actual entry on the current episode", () => {
    const c = phaseClock(events, CUR, "get_ready", "2026-12-16T16:55:00Z");
    expect(c.enteredAt).toBe("2026-12-16T16:20:00Z");
    expect(formatElapsed(c.ageMs)).toBe("35 min");
  });

  it("is not reset by an unrelated label edit or another phase", () => {
    const withEdit: StageEvent[] = [
      ...events,
      { vehicleInstanceId: CUR, type: "phase_entered", phase: "print_replace", occurredAt: "2026-12-16T16:50:00Z" },
      { vehicleInstanceId: CUR, type: "task_completed", taskKey: "addendum_edit", occurredAt: "2026-12-16T16:51:00Z" },
    ];
    expect(phaseClock(withEdit, CUR, "get_ready", "2026-12-16T16:55:00Z").enteredAt).toBe("2026-12-16T16:20:00Z");
  });

  it("shows an unrecorded phase as unknown instead of guessing", () => {
    const c = phaseClock(events, CUR, "verify_install", "2026-12-16T16:55:00Z");
    expect(c.ageMs).toBeNull();
    expect(formatElapsed(c.ageMs)).toBe("Unknown");
    expect(formatStoreTime(null, "America/New_York")).toBe("Unknown");
  });

  it("keeps blocked time and start apart from entry", () => {
    const t = taskTimeline(events, CUR, "prep", "2026-12-16T16:55:00Z");
    expect(t.state).toBe("in_progress");
    expect(t.startedAt).toBe("2026-12-16T16:25:00Z");
    expect(t.blockedMs).toBe(10 * 60000);
  });

  it("renders server time in the rooftop zone", () => {
    expect(formatStoreTime("2026-12-16T16:20:00Z", "America/New_York")).toBe("11:20 AM");
  });

  it("dates the open station from the previous sign-off, not from an addendum edit", () => {
    const stations = [
      { name: "Detail", done: true, completedAt: "2026-12-16T15:45:00Z" },
      { name: "Prep and install", done: false, completedAt: null },
    ];
    expect(openStationEnteredAt(stations, "2026-12-16T13:00:00Z")).toEqual({ station: "Prep and install", enteredAt: "2026-12-16T15:45:00Z" });
    expect(openStationEnteredAt([{ ...stations[0], done: false }, stations[1]], "2026-12-16T13:00:00Z").enteredAt).toBe("2026-12-16T13:00:00Z");
    expect(openStationEnteredAt([{ ...stations[0], completedAt: null }, stations[1]], "2026-12-16T13:00:00Z").enteredAt).toBeNull();
  });

  it("explains which prerequisite and owner hold a dependent task", () => {
    const tl = { detail: taskTimeline(events, CUR, "detail", "2026-12-16T16:55:00Z"), prep: taskTimeline(events, CUR, "prep", "2026-12-16T16:55:00Z") };
    const holds = dependencyHolds(
      [
        { taskKey: "detail", requires: [], owner: "Detail team" },
        { taskKey: "prep", requires: [], owner: "Prep lead" },
        { taskKey: "photos", requires: ["detail", "prep"], owner: "Merchandising" },
      ],
      tl,
    );
    expect(holds).toEqual([
      { taskKey: "detail", heldBy: [] },
      { taskKey: "prep", heldBy: [] },
      { taskKey: "photos", heldBy: [{ taskKey: "detail", owner: "Detail team" }, { taskKey: "prep", owner: "Prep lead" }] },
    ].filter((h) => h.heldBy.length));
  });
});

describe("dispatch recovery", () => {
  const targets: DispatchTarget[] = [
    { key: "service", name: "Service", kind: "dept" },
    { key: "detail", name: "Detail", kind: "dept" },
    { key: "vendor:tint@example.com", name: "Tint vendor", kind: "vendor" },
  ];

  it("records a distinct outcome per recipient and retries only outstanding ones", () => {
    const attempts = attemptsFromNotifyResult(targets, [{ dept: "service", ok: true }, { dept: "vendor", ok: false, error: "smtp" }], "2026-12-16T13:47:00Z");
    const ledger = dispatchLedger(targets, attempts);
    expect(ledger.map((r) => r.outcome)).toEqual(["dispatched", "not_attempted", "failed"]);
    const plan = planDispatchRetry(ledger);
    expect(plan.depts).toEqual(["detail"]);
    expect(plan.vendorKeys).toEqual(["vendor:tint@example.com"]);
    expect(plan.skipped).toEqual(["service"]);
  });

  it("never re-dispatches a reached target, even after a later failed record", () => {
    const ledger = dispatchLedger(targets, [
      { targetKey: "service", status: "dispatched", occurredAt: "2026-12-16T13:47:00Z" },
      { targetKey: "service", status: "failed", occurredAt: "2026-12-16T13:50:00Z" },
      { targetKey: "detail", status: "acknowledged", occurredAt: "2026-12-16T13:55:00Z" },
    ]);
    expect(ledger[0].outcome).toBe("dispatched");
    expect(planDispatchRetry(ledger).skipped).toEqual(["service", "detail"]);
  });

  it("does not credit vendors by position when the counts disagree", () => {
    const two: DispatchTarget[] = [...targets, { key: "vendor:pdr@example.com", name: "PDR", kind: "vendor" }];
    const attempts = attemptsFromNotifyResult(two, [{ dept: "vendor", ok: true }], "2026-12-16T13:47:00Z");
    expect(attempts).toEqual([]);
  });
});

const evidence = (over: Partial<InstallEvidence>): InstallEvidence => ({
  id: "p1", tenantId: T, vehicleInstanceId: CUR, productId: "ppf", productName: "Paint protection",
  installedAt: "2026-12-16T15:58:00Z", verifiedAt: "2026-12-16T16:02:00Z", ...over,
});

const content = (lines: LabelContent["lines"]): LabelContent => ({
  vehicleInstanceId: CUR, stock: "4664N", vin: "5N1DL1FS0TC330815", lines, totalCents: lines.reduce((s, l) => s + (l.priceCents ?? 0), 0), templateVersion: "harte-lot-v3",
});

describe("install evidence", () => {
  it("uses only verified, current-episode, catalog evidence", () => {
    const eq = verifiedEquipment([
      evidence({}),
      evidence({ id: "old", vehicleInstanceId: OLD, productId: "tint" }),
      evidence({ id: "unv", productId: "wheel", verifiedAt: undefined }),
      evidence({ id: "nul", productId: "mats", verifiedAt: null }),
      evidence({ id: "free", productId: null }),
      evidence({ id: "other", tenantId: "other", productId: "lock" }),
      evidence({ id: "dup", verifiedAt: "2026-12-16T17:00:00Z" }),
    ], T, CUR);
    expect(eq).toEqual([{ productId: "ppf", productName: "Paint protection", installedAt: "2026-12-16T15:58:00Z", verifiedAt: "2026-12-16T16:02:00Z", proofId: "p1" }]);
  });

  it("keeps installed time separate from server verification", () => {
    const [e] = verifiedEquipment([evidence({})], T, CUR);
    expect(e.installedAt).not.toBe(e.verifiedAt);
  });
});

describe("print and replacement", () => {
  const v1 = content([{ productId: "nitro", name: "Nitrogen tires", priceCents: 19900 }]);
  const v2 = content([{ productId: "nitro", name: "Nitrogen tires", priceCents: 19900 }, { productId: "ppf", name: "Paint protection", priceCents: 89500 }]);
  const printed: ConfirmedPrint = { vehicleInstanceId: CUR, documentId: "doc-1", version: 1, fingerprint: labelFingerprint(v1), confirmedAt: "2026-12-16T16:07:00Z" };
  const base = { instanceId: CUR, changeReason: "Paint protection verified after the last print" };

  it("sends a vehicle with no confirmed print to the first-print queue (install before print)", () => {
    expect(planLabelAction({ ...base, content: v2, lastConfirmed: null, openTask: null })).toEqual({ kind: "first_print" });
  });

  it("ignores a prior episode's print for a reacquired VIN", () => {
    expect(planLabelAction({ ...base, content: v2, lastConfirmed: { ...printed, vehicleInstanceId: OLD }, openTask: null })).toEqual({ kind: "first_print" });
  });

  it("creates exactly one task when verified install changes a confirmed label", () => {
    const a = planLabelAction({ ...base, content: v2, lastConfirmed: printed, openTask: null });
    expect(a).toMatchObject({ kind: "create_task", targetVersion: 2 });
  });

  it("does nothing for a replay or a content-identical proof", () => {
    expect(planLabelAction({ ...base, content: v1, lastConfirmed: printed, openTask: null })).toEqual({ kind: "none" });
    const task: ReplacementTask = { id: "t1", vehicleInstanceId: CUR, reason: "x", targetVersion: 2, targetFingerprint: labelFingerprint(v2), owner: "Lot", printConfirmedAt: null, replacedAt: null };
    expect(planLabelAction({ ...base, content: v2, lastConfirmed: printed, openTask: task })).toEqual({ kind: "none" });
  });

  it("updates the open task instead of adding another on a second change", () => {
    const task: ReplacementTask = { id: "t1", vehicleInstanceId: CUR, reason: "x", targetVersion: 2, targetFingerprint: labelFingerprint(v2), owner: "Lot", printConfirmedAt: null, replacedAt: null };
    const v3 = content([...v2.lines, { productId: "tint", name: "Window tint", priceCents: 29900 }]);
    expect(planLabelAction({ ...base, content: v3, lastConfirmed: printed, openTask: task })).toMatchObject({ kind: "update_task", taskId: "t1" });
  });

  it("holds the replacement while a price approval is pending", () => {
    expect(planLabelAction({ ...base, content: v2, lastConfirmed: printed, openTask: null, pendingApproval: { reason: "Price above rule", owner: "Sales manager" } })).toMatchObject({ kind: "hold" });
  });

  it("separates print confirmation from physical replacement and rejects a stale version", () => {
    const task: ReplacementTask = { id: "t1", vehicleInstanceId: CUR, reason: "x", targetVersion: 2, targetFingerprint: labelFingerprint(v2), owner: "Lot", printConfirmedAt: null, replacedAt: null };
    expect(confirmPhysicalReplacement(task, "2026-12-16T16:30:00Z")).toMatchObject({ ok: false, error: "print_not_confirmed" });
    expect(confirmReplacementPrint(task, printed)).toMatchObject({ ok: false, error: "stale_version" });
    const p2 = confirmReplacementPrint(task, { ...printed, version: 2, fingerprint: labelFingerprint(v2), confirmedAt: "2026-12-16T16:20:00Z" });
    expect(replacementStep(p2.task)).toBe("replace_on_vehicle");
    const done = confirmPhysicalReplacement(p2.task, "2026-12-16T16:30:00Z");
    expect(replacementStep(done.task)).toBe("done");
  });

  it("fingerprint ignores line order", () => {
    expect(labelFingerprint(v2)).toBe(labelFingerprint({ ...v2, lines: [...v2.lines].reverse() }));
  });
});

describe("lot addendum batch", () => {
  const cands: BatchCandidate[] = [
    { id: "a", rooftopId: "harte", vehicleInstanceId: "ia", status: "ready", documentId: "da", documentVersion: 1 },
    { id: "b", rooftopId: "harte", vehicleInstanceId: "ib", status: "replacement_due", documentId: "db", documentVersion: 2 },
    { id: "c", rooftopId: "harte", vehicleInstanceId: "ic", status: "waiting_proof", documentId: "dc", documentVersion: 1 },
    { id: "d", rooftopId: "harte", vehicleInstanceId: "id", status: "price_review", documentId: "dd", documentVersion: 1 },
  ];

  it("derives one status and keeps unreadable facts unknown", () => {
    expect(addendumStatus({ vehicleInstanceId: "x", unverifiedInstalls: 0, pricePendingApproval: false, openReplacement: false, hasConfirmedCurrentPrint: null, documentVersion: 1 })).toBe("unknown");
    expect(addendumStatus({ vehicleInstanceId: "x", unverifiedInstalls: 1, pricePendingApproval: false, openReplacement: false, hasConfirmedCurrentPrint: false, documentVersion: 1 })).toBe("waiting_proof");
  });

  it("keeps selection across filters and clears it explicitly on rooftop change", () => {
    let s = selectMany(emptySelection("harte"), ["a", "b"]);
    s = toggleSelected(s, "c");
    expect(s.ids).toEqual(["a", "b", "c"]);
    const moved = changeRooftop(s, "nissan");
    expect(moved.ids).toEqual([]);
    expect(moved.clearedByRooftopChange).toBe(true);
  });

  it("releases only the eligible subset and names the fix for the rest", () => {
    const plan = planBatch(selectMany(emptySelection("harte"), ["a", "b", "c", "d", "gone"]), cands);
    expect(plan.release.map((c) => c.id)).toEqual(["a", "b"]);
    expect(plan.held.map((h) => [h.id, h.owner])).toEqual([["c", "Installer"], ["d", "Sales manager"]]);
    expect(plan.missing).toEqual(["gone"]);
  });

  it("confirms partial output and keeps the rest retryable; replays add nothing", () => {
    const items = [{ vehicleInstanceId: "ia", documentId: "da", version: 1 }, { vehicleInstanceId: "ib", documentId: "db", version: 2 }];
    let job: BatchJobState = { key: batchJobKey("harte", items), rooftopId: "harte", items, confirmations: [] };
    expect(job.key).toBe(batchJobKey("harte", [...items].reverse()));
    job = confirmBatchPages(job, ["da"], "porter-1", "2026-12-16T16:07:00Z");
    job = confirmBatchPages(job, ["da"], "porter-1", "2026-12-16T16:08:00Z");
    expect(job.confirmations).toHaveLength(1);
    expect(remainingItems(job).map((i) => i.documentId)).toEqual(["db"]);
  });

  it("flags a row whose document changed during preview", () => {
    expect(staleRows([{ vehicleInstanceId: "ia", documentId: "da", version: 1 }], { da: 2 })).toEqual([{ documentId: "da", releasedVersion: 1, currentVersion: 2 }]);
  });

  it("puts an exact stock match first", () => {
    const rows = [
      { id: "1", stock: "4664N1", vin: "5N1AAAAAAAA111111", title: "QX50" },
      { id: "2", stock: "4664N", vin: "5N1DL1FS0TC330815", title: "QX60" },
    ];
    expect(rankSearch(rows, "4664n").map((r) => r.id)).toEqual(["2", "1"]);
    expect(rankSearch(rows, "330815").map((r) => r.id)).toEqual(["2"]);
  });
});

describe("retail clearance and delivery", () => {
  it("keeps marketing visibility independent of clearance", () => {
    const checks = retailChecks({ listingVisible: true, labelOnVehicle: false, priceValidated: true, safetyEvidenceCurrent: null, serverClearance: "blocked" }, "veh-1");
    expect(Object.fromEntries(checks.map((c) => [c.key, c.state]))).toEqual({ marketing: "met", label: "blocked", price: "met", safety: "unknown", clearance: "blocked" });
  });

  it("binds signatures to their version and blocks handover without current consent and a receipt", () => {
    expect(signatureStanding({ documentId: "d", signedVersion: 2, signedAt: "x" }, 3)).toBe("reconsent_required");
    expect(canRecordHandover({ clearance: "cleared", signatures: ["reconsent_required"], actor: "a", occurredAt: "t", receiptId: "r" }).ok).toBe(false);
    expect(canRecordHandover({ clearance: "cleared", signatures: ["current"], actor: "a", occurredAt: "t", receiptId: null }).ok).toBe(false);
    expect(canRecordHandover({ clearance: null, signatures: ["current"], actor: "a", occurredAt: "t", receiptId: "r" }).ok).toBe(false);
    expect(canRecordHandover({ clearance: "cleared", signatures: ["current"], actor: "a", occurredAt: "t", receiptId: "r" }).ok).toBe(true);
  });
});
