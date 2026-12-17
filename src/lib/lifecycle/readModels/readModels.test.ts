import { describe, expect, it } from "vitest";
import { changeRooftop, emptySelection, selectMany, toggleSelected } from "../lotAddendums";
import type { LotRow } from "../lotAddendumRows";
import type { AddendumStatus } from "../lotAddendums";
import { deskCounts, deskRow, filterDesk, selectionSummary, showroomMetrics } from "./inventoryDesk";
import { currentPhase, currentProofs, episodeReplacement, failedRead, okRead, type JourneyFacts } from "./journeyFacts";
import {
  buildAuthorizationView,
  buildDealDeliveryView,
  buildGetReadyView,
  buildInstallVerificationView,
  buildIntakeView,
  buildPrintReplacementView,
  buildRetailClearanceView,
  handoverBlocker,
  phaseViews,
  taskDurations,
} from "./screenViews";

const ROOF = "roof-1";
const lot = (id: string, status: AddendumStatus, extra: Partial<LotRow> = {}): LotRow => ({
  candidate: { id, rooftopId: ROOF, vehicleInstanceId: `i-${id}`, status, documentId: status === "unknown" ? null : `d-${id}`, documentVersion: status === "unknown" ? null : 1 },
  title: `2027 INFINITI ${id}`,
  detail: "New",
  stock: id,
  vin: `5N1DL1FS0RC${id.padStart(6, "0")}`,
  vinTail: `...${id}`,
  ...extra,
});

describe("inventory desk and showroom read model", () => {
  const rows = [lot("A1", "ready"), lot("A2", "ready"), lot("A3", "replacement_due"), lot("B1", "waiting_proof"), lot("B2", "price_review"), lot("C1", "unknown")];

  it("five selected, three eligible and two held: only three are ready", () => {
    const sel = selectMany(emptySelection(ROOF), ["A1", "A2", "A3", "B1", "B2"]);
    const c = deskCounts(rows, sel);
    expect(c).toMatchObject({ selected: 5, ready: 3, waitingProof: 1, priceReview: 1, otherHeld: 0 });
    expect(showroomMetrics(c).map((m) => m.value)).toEqual(["3", "1", "1"]);
    expect(selectionSummary(c)).toMatchObject({ selectedLabel: "5 selected", breakdown: "3 ready \u00B7 2 need attention", reviewLabel: "Review 5 addendums" });
  });

  it("unknown and held vehicles never inflate the ready count", () => {
    const sel = selectMany(emptySelection(ROOF), ["C1", "B1"]);
    expect(deskCounts(rows, sel).ready).toBe(0);
    expect(deskRow(rows[5]).status.label).toBe("Status unavailable");
  });

  it("counts follow selection changes and are identical for any two views of the same rows", () => {
    let sel = selectMany(emptySelection(ROOF), ["A1"]);
    expect(deskCounts(rows, sel).ready).toBe(1);
    sel = toggleSelected(sel, "A2");
    expect(deskCounts(rows, sel).ready).toBe(2);
    sel = toggleSelected(sel, "A1");
    expect(deskCounts(rows, sel)).toEqual(deskCounts([...rows], { ...sel }));
  });

  it("handles more than 300 units with exact stock and VIN matches first", () => {
    const big = Array.from({ length: 320 }, (_, i) => lot(`S${i}`, i % 3 ? "ready" : "printed"));
    expect(filterDesk(big, "", "all", "all")).toHaveLength(320);
    const exact = filterDesk(big, "S31", "all", "all");
    expect(exact[0].candidate.id).toBe("S31");
    const vin = big[200].vin;
    expect(filterDesk(big, vin, "all", "all")[0].candidate.id).toBe("S200");
  });

  it("selection survives filtering and paging, and a rooftop change clears it", () => {
    const sel = selectMany(emptySelection(ROOF), ["A1", "B1"]);
    const narrowed = filterDesk(rows, "A1", "all", "all");
    expect(narrowed).toHaveLength(1);
    expect(deskCounts(rows, sel).selected).toBe(2);
    const moved = changeRooftop(sel, "roof-2");
    expect(moved.ids).toEqual([]);
    expect(moved.clearedByRooftopChange).toBe(true);
  });

  it("a selected vehicle from another rooftop is never counted", () => {
    const foreign = lot("X9", "ready");
    foreign.candidate.rooftopId = "roof-2";
    const sel = selectMany(emptySelection(ROOF), ["X9"]);
    expect(deskCounts([...rows, foreign], sel)).toMatchObject({ ready: 0, missing: 1 });
  });
});

// ── Vehicle journey ───────────────────────────────────────────────────

const INST = "inst-current";
const NOW = "2026-12-16T18:08:00Z"; // 1:08 PM America/New_York

function facts(over: Partial<JourneyFacts> = {}): JourneyFacts {
  return {
    now: NOW,
    timeZone: "America/New_York",
    rooftopName: "Synthetic INFINITI",
    listing: { id: "veh-1", vin: "5N1DL1FS0RC330815", ymm: "2027 INFINITI QX60", trim: "SPORT", condition: "new", stock: "T100N", createdAt: "2026-12-16T13:00:00Z", publishedAt: null, status: "draft" },
    lifecycle: okRead({ state: "K208_IN_PROGRESS", stateChangedAt: "2026-12-16T15:00:00Z", authorizedAt: "2026-12-16T13:47:00Z", gateReason: null, retailReadyAt: null }),
    instance: okRead({ id: INST, acquiredAt: "2026-12-16T13:12:00Z", openedReason: "feed_arrival", createdAt: "2026-12-16T13:12:00Z" }),
    ingest: okRead([]),
    tasks: okRead([]),
    holds: okRead([]),
    dispatches: okRead([]),
    proofs: okRead([]),
    documents: okRead([]),
    replacement: okRead(null),
    clearance: okRead(null),
    deal: okRead(null),
    deliveryTarget: okRead(null),
    ...over,
  };
}

describe("journey phase", () => {
  it("follows the server lifecycle state for the first three steps", () => {
    expect(currentPhase(facts({ lifecycle: okRead({ state: "PRELOAD_EXCEPTION", stateChangedAt: null, authorizedAt: null, gateReason: "VIN mismatch", retailReadyAt: null }) }))).toBe("intake");
    expect(currentPhase(facts({ lifecycle: okRead({ state: "AWAITING_MANAGER_AUTHORIZATION", stateChangedAt: null, authorizedAt: null, gateReason: null, retailReadyAt: null }) }))).toBe("authorize");
    expect(currentPhase(facts())).toBe("get_ready");
  });

  it("an unreadable, missing or held state has no step, and every step stays upcoming", () => {
    expect(currentPhase(facts({ lifecycle: failedRead }))).toBeNull();
    expect(currentPhase(facts({ lifecycle: okRead(null) }))).toBeNull();
    expect(currentPhase(facts({ lifecycle: okRead({ state: "ON_HOLD", stateChangedAt: null, authorizedAt: null, gateReason: "Title issue", retailReadyAt: null }) }))).toBeNull();
    expect(phaseViews(null).every((p) => p.state === "upcoming")).toBe(true);
  });

  it("after get ready the first unmet evidence gate decides", () => {
    const final = okRead({ state: "FINAL_READY_VERIFICATION", stateChangedAt: "2026-12-16T17:00:00Z", authorizedAt: null, gateReason: null, retailReadyAt: null });
    const unprinted = okRead([{ id: "d1", type: "addendum", status: "approved", version: 1, printedAt: null }]);
    expect(currentPhase(facts({ lifecycle: final, documents: unprinted }))).toBe("print_replace");
    const printed = okRead([{ id: "d1", type: "addendum", status: "printed", version: 1, printedAt: "2026-12-16T16:07:00Z" }]);
    expect(currentPhase(facts({ lifecycle: final, documents: printed }))).toBe("retail_clearance");
    const openTask = okRead({ id: "t1", vehicleInstanceId: INST, reason: "Verified paint protection changed the label", targetVersion: 2, openedAt: "2026-12-16T18:11:00Z", printConfirmedAt: null, replacedAt: null });
    expect(currentPhase(facts({ lifecycle: final, documents: printed, replacement: openTask }))).toBe("print_replace");
  });
});

describe("episode isolation", () => {
  it("prior-episode, duplicate and non-catalog proofs never count", () => {
    const f = facts({
      proofs: okRead([
        { id: "p0", productId: "ppf", productName: "PPF", vehicleInstanceId: "inst-old", installedAt: null, verifiedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z", hasPhoto: true, hasSignature: true },
        { id: "p1", productId: "ppf", productName: "PPF", vehicleInstanceId: INST, installedAt: "2026-12-16T18:00:00Z", verifiedAt: "2026-12-16T18:05:00Z", createdAt: "2026-12-16T18:05:00Z", hasPhoto: true, hasSignature: true },
        { id: "p2", productId: "ppf", productName: "PPF", vehicleInstanceId: INST, installedAt: "2026-12-16T18:00:00Z", verifiedAt: "2026-12-16T18:06:00Z", createdAt: "2026-12-16T18:06:00Z", hasPhoto: true, hasSignature: true },
        { id: "p3", productId: null, productName: "Free text", vehicleInstanceId: INST, installedAt: null, verifiedAt: "2026-12-16T18:06:00Z", createdAt: "2026-12-16T18:06:00Z", hasPhoto: true, hasSignature: true },
      ]),
    });
    expect(currentProofs(f)?.map((p) => p.id)).toEqual(["p1"]);
    const v = buildInstallVerificationView(f);
    expect(v.primary.items.filter((i) => i.kind === "task")).toHaveLength(1);
  });

  it("without a readable episode no evidence is shown as counted", () => {
    expect(currentProofs(facts({ instance: failedRead }))).toBeNull();
    expect(currentProofs(facts({ instance: okRead(null) }))).toBeNull();
  });

  it("a reacquired vehicle does not inherit the prior episode's replacement task", () => {
    const old = okRead({ id: "t0", vehicleInstanceId: "inst-old", reason: "x", targetVersion: 2, openedAt: "2026-01-01T00:00:00Z", printConfirmedAt: "2026-01-01T01:00:00Z", replacedAt: "2026-01-01T02:00:00Z" });
    expect(episodeReplacement(facts({ replacement: old }))).toBeNull();
  });

  it("another episode's clearance is unknown, never cleared", () => {
    const clearance = okRead({ state: "cleared_for_delivery", reasonCodes: [], computedAt: NOW, vehicleInstanceId: "inst-old" });
    const v = buildRetailClearanceView(facts({ clearance }));
    expect(v.handoff.blockedReason).toBe("Server clearance could not be read.");
  });
});

describe("missing values and long names", () => {
  it("missing timestamps render Unknown and never borrow another time", () => {
    const v = buildIntakeView(facts({ instance: okRead({ id: INST, acquiredAt: null, openedReason: null, createdAt: null }) }));
    const events = v.secondary.items[0];
    expect(events.kind === "events" && events.events.at(-1)?.time).toBe("Unknown");
  });

  it("a preload exception blocks the handoff with its reason", () => {
    const v = buildIntakeView(facts({ lifecycle: okRead({ state: "PRELOAD_EXCEPTION", stateChangedAt: null, authorizedAt: null, gateReason: "VIN does not match rooftop", retailReadyAt: null }) }));
    expect(v.handoff.blockedReason).toBe("Clear the preload exception first.");
    expect(v.primary.items.some((i) => i.kind === "notice" && i.body.includes("VIN does not match rooftop"))).toBe(true);
  });

  it("keeps a long vehicle name intact and a missing stock explicit", () => {
    const longName = "2027 INFINITI QX80 AUTOGRAPH 4WD WITH PREMIUM SENSORY PACKAGE AND EXTENDED PROTECTION";
    const v = buildPrintReplacementView(facts({ listing: { ...facts().listing, ymm: longName, trim: null, stock: null } }));
    expect(v.subtitle).toContain(longName);
    expect(v.subtitle).toContain("No stock number");
  });

  it("an unreadable document ledger says so and blocks printing", () => {
    const v = buildPrintReplacementView(facts({ documents: failedRead }));
    expect(v.handoff.blockedReason).toBe("Label status could not be read.");
  });
});

describe("stage clock acceptance scenario (synthetic)", () => {
  // Entered inventory 8:12 AM, authorized 8:47, prep entered 11:20, started 11:30,
  // blocked 11:45, resumed 12:00, completed 1:08 PM (America/New_York, EST).
  const f = facts({
    lifecycle: okRead({ state: "DETAIL_IN_PROGRESS", stateChangedAt: "2026-12-16T16:20:00Z", authorizedAt: "2026-12-16T13:47:00Z", gateReason: null, retailReadyAt: null }),
    tasks: okRead([{ id: "prep", department: "vendor", vehicleInstanceId: INST, createdAt: "2026-12-16T16:20:00Z", startedAt: "2026-12-16T16:30:00Z", completedAt: "2026-12-16T18:08:00Z", dueAt: null, supersededAt: null, waitingOn: null }]),
    holds: okRead([{ taskId: "prep", placedAt: "2026-12-16T16:45:00Z", releasedAt: "2026-12-16T17:00:00Z", reason: "Parts" }]),
  });

  it("separates inventory age, phase time, queue, blocked and active work", () => {
    const d = taskDurations(f, "prep");
    expect(d.elapsedMs).toBe((60 + 48) * 60000);
    expect(d.queueMs).toBe(10 * 60000);
    expect(d.blockedMs).toBe(15 * 60000);
    expect(d.activeMs).toBe(83 * 60000);
    const timing = buildGetReadyView(f).secondary.items;
    const val = (label: string) => timing.find((i) => i.kind === "fact" && i.label === label);
    expect(val("Inventory age")).toMatchObject({ value: "4 h 56 min" });
    expect(val("Queue time")).toMatchObject({ value: "10 min" });
    expect(val("Blocked time")).toMatchObject({ value: "15 min" });
    expect(val("Active work")).toMatchObject({ value: "1 h 23 min" });
  });

  it("an unrelated document or price change does not move the clocks", () => {
    const edited = { ...f, documents: okRead([{ id: "d9", type: "addendum", status: "approved", version: 7, printedAt: null }]) };
    expect(taskDurations(edited, "prep")).toEqual(taskDurations(f, "prep"));
  });

  it("multiple blocks add up and an open block runs to now", () => {
    const g = { ...f, tasks: okRead([{ ...(f.tasks.ok ? f.tasks.value[0] : ({} as never)), completedAt: null }]), holds: okRead([
      { taskId: "prep", placedAt: "2026-12-16T16:45:00Z", releasedAt: "2026-12-16T17:00:00Z", reason: "Parts" },
      { taskId: "prep", placedAt: "2026-12-16T18:00:00Z", releasedAt: null, reason: "Waiting on vendor" },
    ]) };
    expect(taskDurations(g, "prep").blockedMs).toBe((15 + 8) * 60000);
  });

  it("renders times in the rooftop zone across a daylight-saving change", () => {
    const summer = buildIntakeView(facts({ timeZone: "America/Los_Angeles", instance: okRead({ id: INST, acquiredAt: "2026-07-01T15:12:00Z", openedReason: null, createdAt: null }) }));
    const ev = summer.secondary.items[0];
    expect(ev.kind === "events" && ev.events.at(-1)?.time).toBe("8:12 AM");
  });
});

describe("retail clearance and delivery", () => {
  it("published but not cleared stays blocked", () => {
    const v = buildRetailClearanceView(facts({
      listing: { ...facts().listing, publishedAt: "2026-12-16T17:24:00Z", status: "published" },
      clearance: okRead({ state: "blocked_inspection_in_progress", reasonCodes: ["INSPECTION_IN_PROGRESS"], computedAt: NOW, vehicleInstanceId: INST }),
    }));
    const marketing = v.primary.items[0];
    const safety = v.primary.items[3];
    expect(marketing.kind === "task" && marketing.status.label).toBe("Met");
    expect(safety.kind === "task" && safety.status.label).toBe("Blocked");
    expect(v.handoff.blockedReason).toBe("Server clearance is blocked.");
  });

  it("an outstanding replacement shows the label check blocked", () => {
    const v = buildRetailClearanceView(facts({ replacement: okRead({ id: "t1", vehicleInstanceId: INST, reason: "r", targetVersion: 2, openedAt: NOW, printConfirmedAt: null, replacedAt: null }) }));
    const label = v.primary.items[1];
    expect(label.kind === "task" && label.status.label).toBe("Blocked");
  });

  it("deal data is not shown to a viewer without deal access", () => {
    expect(buildDealDeliveryView(facts({ deal: "not_permitted" }))).toEqual({ notPermitted: true });
  });

  it("a signature for version 2 does not satisfy version 3; a matching one does", () => {
    const base = { id: "a1", status: "pending", createdAt: NOW, priceVerified: true, deliveredAt: null, signedAt: NOW };
    const cleared = okRead({ state: "cleared_for_delivery", reasonCodes: [], computedAt: NOW, vehicleInstanceId: INST });
    const stale = buildDealDeliveryView(facts({ clearance: cleared, deal: okRead({ ...base, currentDealVersion: 3, signedDealVersion: 2 }) }));
    expect("notPermitted" in stale ? null : stale.handoff.blockedReason).toBe("The customer must consent to the current deal version.");
    const current = buildDealDeliveryView(facts({ clearance: cleared, deal: okRead({ ...base, currentDealVersion: 3, signedDealVersion: 3 }) }));
    expect("notPermitted" in current ? "x" : current.handoff.blockedReason).toBeUndefined();
  });

  it("delivery is blocked when clearance is missing or blocked, or paperwork unsigned", () => {
    const deal = { id: "a1", status: null, createdAt: null, priceVerified: null, deliveredAt: null, currentDealVersion: 1, signedDealVersion: null, signedAt: null };
    expect(handoverBlocker(null, "current", deal)).toBe("Delivery clearance could not be read.");
    expect(handoverBlocker("blocked", "current", deal)).toBe("Delivery clearance is not met.");
    expect(handoverBlocker("cleared", "unsigned", deal)).toBe("Required paperwork is unsigned.");
    expect(handoverBlocker("cleared", "current", undefined)).toBe("The deal could not be read.");
    expect(handoverBlocker("cleared", "current", deal)).toBeNull();
  });
});

describe("dispatch record", () => {
  it("shows a server-recorded failure as failed, and a later success wins", () => {
    const fail = { dept: "detail", at: "2026-12-16T13:50:00Z", failed: true };
    const view = (d: typeof fail[]) => buildAuthorizationView(facts({ dispatches: okRead(d) }));
    const lines = (v: ReturnType<typeof view>) => (v.secondary?.items ?? []).filter((i) => i.kind === "fact").map((i) => (i as { value: string }).value);
    expect(lines(view([fail]))).toEqual(["Failed 8:50 AM, not reached"]);
    expect(lines(view([fail, { dept: "detail", at: "2026-12-16T13:55:00Z", failed: false }]))).toEqual(["Sent 8:55 AM"]);
  });
});

describe("install proof review in the journey", () => {
  const base = { productId: "prod-1", productName: "Paint protection", vehicleInstanceId: INST, installedAt: "2026-12-16T14:00:00Z", createdAt: "2026-12-16T14:05:00Z", hasPhoto: true, hasSignature: true };
  const status = (proofs: Parameters<typeof okRead>[0]) =>
    buildInstallVerificationView(facts({ proofs: okRead(proofs as never) })).primary.items.filter((i) => i.kind === "task").map((i) => (i as { status: { label: string } }).status.label);

  it("pending and rejected proofs never read as verified", () => {
    expect(status([{ ...base, id: "p1", verifiedAt: null, reviewState: "pending" }])).toEqual(["Waiting for review"]);
    expect(status([{ ...base, id: "p1", verifiedAt: null, reviewState: "rejected", reviewReason: "Wrong VIN" }])).toEqual(["Rejected: Wrong VIN"]);
  });

  it("a resubmission replaces a rejected proof for the same product", () => {
    const proofs = [
      { ...base, id: "p1", verifiedAt: null, reviewState: "rejected" as const, reviewReason: "Blurry" },
      { ...base, id: "p2", verifiedAt: null, reviewState: "pending" as const },
    ];
    expect(currentProofs(facts({ proofs: okRead(proofs) }))?.map((p) => p.id)).toEqual(["p2"]);
  });
});
