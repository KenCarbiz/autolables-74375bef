// An in-memory stand-in for the service-role client, for tests only. It
// applies eq/is/in/gt filters for real (so a query that is not tenant-scoped
// reads other tenants' rows, exactly as the database would), records every
// operation with its filters, and lets a test script failures per table.

type Row = Record<string, unknown>;
type Result = { data: unknown; error: unknown };

export interface FakeOp {
  table: string;
  op: "select" | "insert" | "update" | "rpc";
  filters: Array<[string, string, unknown]>;
  columns?: string;
  rows?: Row[];
  patch?: Row;
  args?: Row;
}

export interface FakeHooks {
  /** Return a result to replace the default; throw to simulate a thrown client error. */
  insert?: (table: string, rows: Row[]) => Result | undefined;
  update?: (table: string, patch: Row, filters: Array<[string, string, unknown]>) => Result | undefined;
  select?: (table: string, filters: Array<[string, string, unknown]>, columns: string) => Result | undefined;
  rpc?: (fn: string, args: Row) => Result | undefined;
}

let seq = 0;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null));

export function fakeAdmin(db: Record<string, Row[]>, hooks: FakeHooks = {}, events: string[] = []) {
  const log: FakeOp[] = [];
  const match = (r: Row, filters: Array<[string, string, unknown]>) => filters.every(([kind, k, v]) =>
    kind === "eq" ? r[k] === v
    : kind === "is" ? (r[k] ?? null) === v
    : kind === "in" ? (v as unknown[]).includes(r[k])
    : kind === "gt" ? String(r[k]) > String(v)
    : true);

  const from = (table: string) => {
    const filters: Array<[string, string, unknown]> = [];
    let op: FakeOp["op"] = "select";
    let columns = "*";
    let payload: Row[] = [];
    let patch: Row | null = null;
    let order: [string, boolean] | null = null;
    let limitN: number | null = null;
    const rows = () => (db[table] ||= []);

    const run = (): Result => {
      log.push({ table, op, filters: [...filters], columns, ...(op === "insert" ? { rows: clone(payload) } : {}), ...(patch ? { patch: clone(patch) } : {}) });
      events.push(`${op}:${table}`);
      if (op === "insert") {
        const scripted = hooks.insert?.(table, payload);
        if (scripted) return scripted;
        const inserted = payload.map((r) => ({ id: `${table}-${++seq}`, ...clone(r) }));
        rows().push(...inserted);
        return { data: inserted.map((r) => ({ id: r.id })), error: null };
      }
      if (op === "update") {
        const scripted = hooks.update?.(table, patch!, filters);
        if (scripted) return scripted;
        const hit = rows().filter((r) => match(r, filters));
        for (const r of hit) Object.assign(r, clone(patch));
        return { data: hit.map((r) => ({ id: r.id })), error: null };
      }
      const scripted = hooks.select?.(table, filters, columns);
      if (scripted) return scripted;
      let out = rows().filter((r) => match(r, filters));
      if (order) {
        const [k, asc] = order;
        out = [...out].sort((a, b) => (String(a[k] ?? "") < String(b[k] ?? "") ? -1 : String(a[k] ?? "") > String(b[k] ?? "") ? 1 : 0) * (asc ? 1 : -1));
      }
      if (limitN != null) out = out.slice(0, limitN);
      return { data: clone(out), error: null };
    };

    const q: Record<string, unknown> = {
      select: (c?: string) => { if (op === "select") columns = c ?? "*"; return q; },
      insert: (r: Row | Row[]) => { op = "insert"; payload = Array.isArray(r) ? r : [r]; return q; },
      update: (p: Row) => { op = "update"; patch = p; return q; },
      eq: (k: string, v: unknown) => { filters.push(["eq", k, v]); return q; },
      is: (k: string, v: unknown) => { filters.push(["is", k, v]); return q; },
      in: (k: string, v: unknown[]) => { filters.push(["in", k, v]); return q; },
      gt: (k: string, v: unknown) => { filters.push(["gt", k, v]); return q; },
      not: () => q,
      order: (k: string, o?: { ascending?: boolean }) => { if (!order) order = [k, o?.ascending !== false]; return q; },
      limit: (n: number) => { limitN = n; return q; },
      maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: r.error }; },
      single: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: r.error }; },
      then: (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => {
        try { return Promise.resolve(run()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); }
      },
    };
    return q;
  };

  const rpc = async (fn: string, args: Row): Promise<Result> => {
    log.push({ table: fn, op: "rpc", filters: [], args: clone(args) });
    events.push(`rpc:${fn}`);
    return hooks.rpc?.(fn, args) ?? { data: [{ is_new: true, prior_keys: null }], error: null };
  };

  return { from, rpc, log, db, auth: { getUser: async () => ({ data: { user: null }, error: { message: "no user" } }) } };
}
