// Per-recipient delivery for Get Ready work orders. Deno-free so it is unit
// tested from supabase/tests/edgeShared; index.ts supplies the database,
// mail and audit calls.
//
// Every recipient is claimed in getready_notification_deliveries before the
// send and finished after it. A recipient already sent this work order is not
// sent again, and when the claim cannot be recorded nothing is sent: an
// untracked send is what let a retry email everyone twice.

export type Dept = "detail" | "service" | "vendor";
export type Outcome = "sent" | "failed" | "already_sent" | "in_flight" | "not_tracked";

export interface Recipient {
  email: string;
  label: string;
  ref?: string | null;
}

export interface Target {
  dept: Dept;
  label: string;
  subject: string;
  blurb: string;
  instructions: string;
  recipients: Recipient[];
}

export interface ClaimResult {
  claimed: boolean;
  state: "claimed" | "already_sent" | "in_flight";
  delivery_id?: string;
  recipient_key: string;
  recipient_hint: string;
}

export interface SendResult {
  ok: boolean;
  status: number | null;
  error?: string;
}

export interface DeliveryRecord {
  dept: Dept;
  label: string;
  recipient_id: string | null;
  hint: string | null;
  outcome: Outcome;
  status: number | null;
}

export interface TargetSummary {
  dept: Dept;
  label: string;
  ok: boolean;
  recipients: number;
  attempted: number;
  sent: number;
  failed: number;
  already_sent: number;
  in_flight: number;
  not_tracked: number;
  recipient_ids: string[];
  last_status: number | null;
}

export interface DeliveryDeps {
  claim(target: Target, recipient: Recipient): Promise<ClaimResult>;
  send(target: Target, recipient: Recipient): Promise<SendResult>;
  finish(deliveryId: string, result: SendResult): Promise<void>;
  audit(target: Target, summary: TargetSummary): Promise<void>;
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export function uniqueRecipients(recipients: Recipient[]): Recipient[] {
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const r of recipients) {
    const email = normalizeEmail(r.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || seen.has(email)) continue;
    seen.add(email);
    out.push({ ...r, email });
  }
  return out;
}

function summarize(target: Target, records: DeliveryRecord[]): TargetSummary {
  const count = (o: Outcome) => records.filter((r) => r.outcome === o).length;
  const sent = count("sent");
  const failed = count("failed");
  const already = count("already_sent");
  const failures = records.filter((r) => r.outcome === "failed");
  return {
    dept: target.dept,
    label: target.label,
    ok: sent + already > 0,
    recipients: records.length,
    attempted: sent + failed,
    sent,
    failed,
    already_sent: already,
    in_flight: count("in_flight"),
    not_tracked: count("not_tracked"),
    recipient_ids: records.map((r) => r.recipient_id).filter((id): id is string => !!id),
    last_status: failures.length ? failures[failures.length - 1].status : null,
  };
}

export async function deliverTargets(
  targets: Target[],
  deps: DeliveryDeps,
): Promise<{ records: DeliveryRecord[]; summaries: TargetSummary[] }> {
  const all: DeliveryRecord[] = [];
  const summaries: TargetSummary[] = [];
  for (const target of targets) {
    const records: DeliveryRecord[] = [];
    for (const recipient of uniqueRecipients(target.recipients)) {
      const base = { dept: target.dept, label: recipient.label || target.label };
      let claim: ClaimResult;
      try {
        claim = await deps.claim(target, recipient);
      } catch {
        records.push({ ...base, recipient_id: null, hint: null, outcome: "not_tracked", status: null });
        continue;
      }
      const ident = { recipient_id: claim.recipient_key, hint: claim.recipient_hint };
      if (!claim.claimed || !claim.delivery_id) {
        records.push({ ...base, ...ident, outcome: claim.state === "already_sent" ? "already_sent" : "in_flight", status: null });
        continue;
      }
      let result: SendResult;
      try {
        result = await deps.send(target, recipient);
      } catch (e) {
        result = { ok: false, status: null, error: e instanceof Error ? e.message : String(e) };
      }
      try {
        await deps.finish(claim.delivery_id, result);
      } catch {
        // The claim stays "sending" and is marked abandoned after 15 minutes.
      }
      records.push({ ...base, ...ident, outcome: result.ok ? "sent" : "failed", status: result.status });
    }
    const summary = summarize(target, records);
    if (summary.attempted > 0) {
      try {
        await deps.audit(target, summary);
      } catch {
        // Best-effort: the delivery rows already hold the outcome.
      }
    }
    summaries.push(summary);
    all.push(...records);
  }
  return { records: all, summaries };
}

export function dispatchResponse(
  attemptId: string,
  summaries: TargetSummary[],
  records: DeliveryRecord[],
): { status: number; body: Record<string, unknown> } {
  const anyReached = summaries.some((s) => s.ok);
  const attempted = summaries.reduce((n, s) => n + s.attempted, 0);
  const untracked = records.length > 0 && records.every((r) => r.outcome === "not_tracked");
  return {
    status: anyReached ? 200 : 502,
    body: {
      ok: anyReached,
      ...(untracked ? { error: "tracking_unavailable" } : {}),
      attempt_id: attemptId,
      replayed: anyReached && attempted === 0,
      dispatched: summaries.map((s) => ({
        dept: s.dept, ok: s.ok, recipients: s.recipients, label: s.label, recipient_ids: s.recipient_ids,
        sent: s.sent, failed: s.failed, already_sent: s.already_sent, in_flight: s.in_flight, not_tracked: s.not_tracked,
      })),
      deliveries: records,
    },
  };
}
