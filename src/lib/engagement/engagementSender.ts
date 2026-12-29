// Truthful sender for the shopper engagement tracker. An outcome is what the server SAID, never what
// the transport did: a beacon the browser accepted is "queued_unconfirmed", a 2xx without a body that
// says the event was kept is "unknown". Shared contract: AutoFilm docs/analytics-2/RECEIPT-ARCHITECTURE.md.

export type EngagementOutcome =
  | "stored"
  | "duplicate_confirmed"
  | "suppressed_by_policy"
  | "partial"
  | "rejected"
  | "retryable_failure"
  | "queued_unconfirmed"
  | "unknown";

export type EngagementStats = Record<EngagementOutcome, number> & { resent: number; dropped: number };

export const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];
const MAX_WAITING = 60;

const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function classifyEngagementReply(status: number, body: unknown): { outcome: EngagementOutcome; retry: boolean } {
  if (status === 429 || status >= 500) return { outcome: "retryable_failure", retry: true };
  if (status < 200 || status >= 300) return { outcome: "rejected", retry: false };
  const b = rec(body);
  if (!b || b.ok !== true) return { outcome: "unknown", retry: false };
  if (b.suppressed === true || b.preview === true || b.bot === true) return { outcome: "suppressed_by_policy", retry: false };
  if (b.event_stored === false || b.stored === false) return { outcome: "partial", retry: b.retry === true };
  if (b.duplicate === true && b.event_stored === true) return { outcome: "duplicate_confirmed", retry: false };
  if (b.event_stored === true) return { outcome: "stored", retry: false };
  return { outcome: "unknown", retry: false };
}

export type SenderEnv = {
  fetch: (url: string, init: RequestInit) => Promise<{ status: number; json?: () => Promise<unknown> }>;
  beacon: ((url: string, body: Blob) => boolean) | null;
  hidden: () => boolean;
  later: (fn: () => void, ms: number) => unknown;
};

const emptyStats = (): EngagementStats => ({
  stored: 0, duplicate_confirmed: 0, suppressed_by_policy: 0, partial: 0, rejected: 0,
  retryable_failure: 0, queued_unconfirmed: 0, unknown: 0, resent: 0, dropped: 0,
});

export function createEngagementSender(env: SenderEnv, delays = RETRY_DELAYS_MS) {
  const stats = emptyStats();
  let waiting = 0;

  const attempt = async (url: string, body: string, headers?: Record<string, string>): Promise<{ outcome: EngagementOutcome; retry: boolean }> => {
    try {
      const r = await env.fetch(url, {
        method: "POST", body, keepalive: true, mode: "cors", credentials: "omit",
        headers: { "Content-Type": "text/plain", ...headers },
      });
      let parsed: unknown = null;
      try { parsed = r.json ? await r.json() : null; } catch { parsed = null; }
      return classifyEngagementReply(r.status, parsed);
    } catch {
      return { outcome: "retryable_failure", retry: true };
    }
  };

  /** Resolves with the FIRST attempt's outcome so a caller is never held for the resends. Resends reuse
   *  the same body (and so the same event ids): the server keeps each event once. `stats` counts the
   *  final outcome of each send. */
  function send(url: string, body: string, leaving = false, headers?: Record<string, string>): Promise<EngagementOutcome> {
    if (!headers && (leaving || env.hidden()) && env.beacon) {
      try {
        if (env.beacon(url, new Blob([body], { type: "text/plain" }))) {
          stats.queued_unconfirmed++;
          return Promise.resolve("queued_unconfirmed");
        }
      } catch { /* fall through to fetch */ }
    }
    return new Promise((resolve) => {
      const run = async (tries: number): Promise<void> => {
        const res = await attempt(url, body, headers);
        if (tries === 0) resolve(res.outcome);
        if (res.retry && tries < delays.length) {
          if (waiting >= MAX_WAITING) { stats.retryable_failure++; stats.dropped++; return; }
          waiting++;
          env.later(() => { waiting--; stats.resent++; void run(tries + 1); }, delays[tries]);
          return;
        }
        stats[res.outcome]++;
      };
      void run(0);
    });
  }

  return { send, stats, waiting: () => waiting };
}
