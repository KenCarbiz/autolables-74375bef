// Delivery of passport dwell seconds, kept apart from the hook so that it can be tested without a page.
//
// Seconds are gathered, cut into a batch with its own request key, and sent. The database keeps a key
// once, so a batch whose outcome is not known is sent again UNCHANGED and cannot be added twice.
// Three rules the earlier version broke:
//   1. Seconds gathered while a request is outstanding are never thrown away. A batch the server
//      refused without writing goes back by ADDING its seconds to what was gathered meanwhile, and a
//      page that is going away sends what it gathered beside the outstanding batch, under its own key.
//   2. Only a reply that says ok: true is a confirmation. A reply that cannot be read (no body, no
//      "ok") is "not known", never "kept".
//   3. A batch is sent again only when sending it again is safe. Without a request key (a database
//      that has not got the parameter yet) a repeat could be added twice, so it is not repeated.

export type DwellReply = { error?: { code?: string | null } | null; data?: unknown } | null | undefined;

export type DwellDeps = {
  /** `leaving` is true when the page is going away and the request must be allowed to outlive it. */
  send: (args: Record<string, unknown>, leaving: boolean) => Promise<DwellReply>;
  /** A signed-in staff browser sends nothing. */
  staff: () => Promise<boolean>;
  /** The changing part of a request key. */
  stamp: () => string;
};

export type DwellStats = { confirmed: number; refused: number; returned: number; gaveUp: number; notKnown: number; resent: number };

type Batch = { key: string; modules: Record<string, number>; tries: number; sending: boolean };

// The server wrote nothing and never will for this page: the passport is gone, the input is wrong, or
// the VIN names a vehicle at more than one rooftop ("ambiguous" is the server's word for that).
const NEVER = new Set(["not_found", "bad_input", "ambiguous"]);
export const DWELL_MAX_TRIES = 5;
export const DWELL_MAX_WAITING = 4;

export function createDwellSender(slug: string, sid: string, deps: DwellDeps) {
  let acc: Record<string, number> = {};
  let queue: Batch[] = [];
  let seq = 0;
  let keyless = false;
  const stats: DwellStats = { confirmed: 0, refused: 0, returned: 0, gaveUp: 0, notKnown: 0, resent: 0 };

  const add = (module: string, seconds = 1) => { acc[module] = (acc[module] || 0) + seconds; };
  const cut = () => {
    if (!Object.keys(acc).length || queue.length >= DWELL_MAX_WAITING) return;
    queue.push({ key: `${sid}-${deps.stamp()}-${seq++}`, modules: acc, tries: 0, sending: false });
    acc = {};
  };
  const drop = (b: Batch) => { queue = queue.filter((x) => x !== b); };

  const outcomeNotKnown = (b: Batch, keyed: boolean) => {
    if (!keyed) { drop(b); stats.notKnown++; return; }
    if (++b.tries >= DWELL_MAX_TRIES) { drop(b); stats.gaveUp++; }
  };

  const deliver = async (b: Batch, leaving: boolean) => {
    b.sending = true;
    try {
      if (await deps.staff()) { queue = []; acc = {}; return; }
      const keyed = !keyless;
      const args: Record<string, unknown> = { _slug: slug, _session: sid, _modules: b.modules };
      if (keyed) args._request_key = b.key;
      if (b.tries > 0) stats.resent++;
      let res: DwellReply;
      try { res = await deps.send(args, leaving); } catch { res = undefined; }
      if (res?.error) {
        // The function with a key does not exist yet, so nothing ran: the next send goes without one.
        if (keyed && res.error.code === "PGRST202") { keyless = true; return; }
        outcomeNotKnown(b, keyed);
        return;
      }
      const d = res?.data && typeof res.data === "object" ? (res.data as { ok?: unknown; reason?: unknown }) : null;
      if (d?.ok === true) { drop(b); stats.confirmed++; return; }
      if (d?.ok === false) {
        drop(b);
        if (NEVER.has(String(d.reason ?? ""))) { stats.refused++; return; }
        for (const [m, s] of Object.entries(b.modules)) acc[m] = (acc[m] || 0) + s;
        stats.returned++;
        return;
      }
      outcomeNotKnown(b, keyed);
    } finally {
      b.sending = false;
    }
  };

  /** On screen: one request at a time. Leaving: everything not already on its way goes now. */
  const flush = (leaving = false) => {
    if (leaving) {
      cut();
      for (const b of [...queue]) if (!b.sending) void deliver(b, true);
      return;
    }
    if (queue.some((b) => b.sending)) return;
    if (!queue.length) cut();
    if (queue[0]) void deliver(queue[0], false);
  };

  return {
    add, flush, stats,
    /** Seconds gathered and not yet in a batch. */
    gathered: () => ({ ...acc }),
    /** Batches cut and not yet settled. */
    waiting: () => queue.map((b) => ({ key: b.key, modules: { ...b.modules }, tries: b.tries, sending: b.sending })),
  };
}
