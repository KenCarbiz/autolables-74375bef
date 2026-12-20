export type DispatchTargetKind = "dept" | "vendor";

export interface DispatchTarget {
  /** Stable key: the department slug, or "vendor:<email>" for a vendor. */
  key: string;
  name: string;
  kind: DispatchTargetKind;
}

export type DispatchAttemptStatus = "dispatched" | "failed" | "acknowledged";

export interface DispatchAttempt {
  targetKey: string;
  status: DispatchAttemptStatus;
  occurredAt: string;
  detail?: string | null;
}

/**
 * Confirmed per-recipient outcome. "not_attempted" means no server record exists:
 * a department with no configured address never became a target. A display state
 * such as "sending" is never stored here.
 */
export type DispatchOutcome = "acknowledged" | "dispatched" | "failed" | "not_attempted";

export interface DispatchLedgerRow {
  target: DispatchTarget;
  outcome: DispatchOutcome;
  lastAt: string | null;
  attempts: number;
}

const RANK: Record<DispatchOutcome, number> = { not_attempted: 0, failed: 1, dispatched: 2, acknowledged: 3 };

/** A success is final: a later failed retry record can never demote a target that was reached. */
export function dispatchLedger(targets: DispatchTarget[], attempts: DispatchAttempt[]): DispatchLedgerRow[] {
  return targets.map((target) => {
    const mine = attempts.filter((a) => a.targetKey === target.key);
    let outcome: DispatchOutcome = "not_attempted";
    let lastAt: string | null = null;
    for (const a of mine) {
      if (RANK[a.status] >= RANK[outcome]) outcome = a.status;
      if (!lastAt || Date.parse(a.occurredAt) > Date.parse(lastAt)) lastAt = a.occurredAt;
    }
    return { target, outcome, lastAt, attempts: mine.length };
  });
}

export interface RetryPlan {
  depts: string[];
  vendorKeys: string[];
  /** Targets already reached; listed so the UI can say they will not be sent again. */
  skipped: string[];
}

/** Only outstanding recipients are retried. Reached targets are never re-dispatched. */
export function planDispatchRetry(ledger: DispatchLedgerRow[]): RetryPlan {
  const plan: RetryPlan = { depts: [], vendorKeys: [], skipped: [] };
  for (const row of ledger) {
    if (row.outcome === "dispatched" || row.outcome === "acknowledged") {
      plan.skipped.push(row.target.key);
    } else if (row.target.kind === "dept") {
      plan.depts.push(row.target.key);
    } else {
      plan.vendorKeys.push(row.target.key);
    }
  }
  return plan;
}

export interface NotifyResultTarget {
  dept?: string | null;
  ok?: boolean | null;
  error?: string | null;
}

/**
 * Turns one notify-getready response into per-target attempts. Vendors are named
 * by position only when the server returned exactly one result per vendor sent,
 * the same rule the Get Ready Command hook applies; otherwise each vendor stays
 * unconfirmed rather than being credited with another vendor's result.
 */
export function attemptsFromNotifyResult(
  sent: DispatchTarget[],
  results: NotifyResultTarget[],
  occurredAt: string,
): DispatchAttempt[] {
  const vendorsSent = sent.filter((t) => t.kind === "vendor");
  const vendorResults = results.filter((r) => (r.dept ?? "") === "vendor");
  const canNameVendors = vendorResults.length === vendorsSent.length;
  const attempts: DispatchAttempt[] = [];
  let vi = 0;
  for (const r of results) {
    const dept = r.dept ?? "";
    if (dept === "vendor") {
      const target = canNameVendors ? vendorsSent[vi] : undefined;
      vi += 1;
      if (!target) continue;
      attempts.push({ targetKey: target.key, status: r.ok === true ? "dispatched" : "failed", occurredAt, detail: r.error ?? null });
    } else if (sent.some((t) => t.kind === "dept" && t.key === dept)) {
      attempts.push({ targetKey: dept, status: r.ok === true ? "dispatched" : "failed", occurredAt, detail: r.error ?? null });
    }
  }
  return attempts;
}
