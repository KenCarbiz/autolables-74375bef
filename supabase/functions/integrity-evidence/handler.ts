// Pure request handling for integrity-evidence: counts only, for the sister app's (AutoFilm)
// super-admin integrity screen. No Deno and no Supabase imports, so vitest runs the exact code the
// edge function runs.
//
// The reply is built field by field from numbers, timestamps and names from the two lists below.
// Nothing a shopper or a row carries (ids, VIN, slug, URL, IP, user agent, free text) is copied
// into it. A value that is not recorded or could not be read is null, never 0.

import { constantTimeEquals } from "../_shared/functionAuth.ts";

/** Mirrors CustomerEngagementEventType (src/lib/engagement/customerEngagement.ts); pinned by test. */
export const KNOWN_EVENT_TYPES: ReadonlySet<string> = new Set([
  "passport_opened", "window_sticker_scanned", "public_listing_opened", "packet_opened",
  "document_opened", "document_downloaded", "document_printed", "photo_viewed", "video_played",
  "cta_clicked", "lead_form_opened", "lead_submitted", "customer_passport_opened",
  "customer_passport_closed", "customer_passport_reserve_clicked", "customer_passport_trade_clicked",
  "customer_passport_call_clicked", "customer_passport_contact_clicked", "share_clicked",
  "call_clicked", "text_clicked", "directions_clicked", "finance_clicked", "trade_clicked",
  "scroll_depth", "time_on_page", "engagement_ping", "verification_report_viewed",
  "verification_exception_viewed", "verification_evidence_opened", "verification_source_viewed",
  "verification_contact_clicked", "verification_pdf_downloaded", "verification_report_shared",
  "verification_report_printed", "verification_methodology_opened",
  "verification_traceability_opened", "verification_report_verified",
  "verification_official_source_opened", "verification_bubble_opened",
  "verification_bubble_action_clicked",
]);

/** Mirrors CustomerEngagementSurface; pinned by test. */
export const KNOWN_SURFACES: ReadonlySet<string> = new Set([
  "vehicle_passport", "window_sticker", "public_listing", "document_packet", "document_viewer",
  "lead_form", "unknown",
]);

export const MAX_WINDOW_MS = 31 * 24 * 60 * 60_000;
export const MAX_FUTURE_MS = 5 * 60_000;

export interface Scope {
  tenantId: string;
  storeId: string | null;
  since: string;
  until: string;
}

export interface Deps {
  /** The shared server secret, or undefined when the server has none. */
  secret: string | undefined;
  now: () => Date;
  /** Each read throws when it fails. */
  tenantExists: (tenantId: string) => Promise<boolean>;
  readEvents: (scope: Scope) => Promise<unknown>;
  readDwell: (scope: Scope) => Promise<unknown>;
  log?: (message: string) => void;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;

/** Milliseconds, or null. A date with no zone or a day the month does not have is refused. */
const parseIso = (v: unknown): number | null => {
  if (typeof v !== "string") return null;
  const m = ISO_RE.exec(v);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

class BadRead extends Error {}

const asRecord = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new BadRead("not an object");
  return v as Record<string, unknown>;
};
const asCount = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new BadRead("not a count");
  return v;
};
const asTime = (v: unknown): string | null => {
  if (v === null) return null;
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) throw new BadRead("not a time");
  return new Date(t).toISOString();
};

/** Folds every name outside the known list into "other", so a stored string never leaves. */
const foldCounts = (v: unknown, known: ReadonlySet<string>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [name, n] of Object.entries(asRecord(v))) {
    const key = known.has(name) ? name : "other";
    out[key] = (out[key] ?? 0) + asCount(n);
  }
  return out;
};

const parseEvents = (raw: unknown) => {
  const r = asRecord(raw);
  return {
    total: asCount(r.total),
    by_type: foldCounts(r.by_type, KNOWN_EVENT_TYPES),
    by_surface: foldCounts(r.by_surface, KNOWN_SURFACES),
    sessions: asCount(r.sessions),
    last_event_at: asTime(r.last_event_at),
    autofilm_referred: asCount(r.autofilm_referred),
  };
};

const parseDwell = (raw: unknown) => {
  const r = asRecord(raw);
  return {
    sessions: asCount(r.sessions),
    seconds: asCount(r.seconds),
    last_at: asTime(r.last_at),
    unattributed: asCount(r.unattributed),
  };
};

const EVENT_FIELDS = [
  "events.total", "events.by_type", "events.by_surface", "events.sessions", "events.last_event_at",
  "passport.opened", "autofilm_linked.events",
];
const DWELL_FIELDS = ["dwell.sessions", "dwell.seconds", "dwell.last_at"];

export async function handler(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });

  const secret = (deps.secret ?? "").trim();
  if (!secret) return json(503, { ok: false, error: "not_configured" });
  if (!(await constantTimeEquals(req.headers.get("x-lookup-secret") ?? "", secret))) {
    return json(401, { ok: false, error: "unauthorized" });
  }

  const bad = (field: string) => json(400, { ok: false, error: "bad_input", field });
  let body: Record<string, unknown>;
  try {
    body = asRecord(await req.json());
  } catch {
    return bad("body");
  }

  if (body.contract !== 1) return json(400, { ok: false, error: "unsupported_contract" });
  if (typeof body.tenant_id !== "string" || !UUID_RE.test(body.tenant_id)) return bad("tenant_id");
  const rawStore = body.store_id ?? null;
  if (rawStore !== null && (typeof rawStore !== "string" || !UUID_RE.test(rawStore))) return bad("store_id");
  const since = parseIso(body.since);
  if (since === null) return bad("since");
  const until = parseIso(body.until);
  if (until === null) return bad("until");
  const now = deps.now();
  if (since >= until || until > now.getTime() + MAX_FUTURE_MS) return bad("until");
  if (until - since > MAX_WINDOW_MS) return bad("since");

  const scope: Scope = {
    tenantId: body.tenant_id.toLowerCase(),
    storeId: rawStore === null ? null : (rawStore as string).toLowerCase(),
    since: new Date(since).toISOString(),
    until: new Date(until).toISOString(),
  };
  const log = deps.log ?? (() => {});

  try {
    if (!(await deps.tenantExists(scope.tenantId))) return json(404, { ok: false, error: "unknown_tenant" });
  } catch {
    // Without this answer an unknown tenant would read as a quiet one, so nothing is counted.
    log("[integrity-evidence] tenant read failed");
    return json(503, { ok: false, error: "read_failed" });
  }

  const not_recorded: { field: string; why: string }[] = [
    {
      field: "passport.rendered_confirmed",
      why: "The vehicle-page:rendered message is posted by the browser to the framing page only; AutoLabels stores no record of it.",
    },
    {
      field: "suppressed.preview",
      why: "Preview, staff and Global Privacy Control views are dropped before storage, so no count of them exists.",
    },
    {
      field: "suppressed.bot",
      why: "AutoLabels does not detect bots; automated traffic, if any, is stored as an ordinary event and is in these counts.",
    },
  ];
  const unreadable: { field: string; why: string }[] = [];

  const attempt = async <T>(read: () => Promise<unknown>, parse: (raw: unknown) => T, fields: string[], label: string): Promise<T | null> => {
    try {
      return parse(await read());
    } catch {
      // The cause is not logged verbatim: a database message can quote row values.
      log(`[integrity-evidence] ${label} read failed`);
      for (const field of fields) unreadable.push({ field, why: "read failed" });
      return null;
    }
  };

  const [events, dwell] = await Promise.all([
    attempt(() => deps.readEvents(scope), parseEvents, EVENT_FIELDS, "events"),
    attempt(() => deps.readDwell(scope), parseDwell, DWELL_FIELDS, "dwell"),
  ]);

  // Dwell rows carry no store. For one store they are matched through the listing; a row that matches
  // no listing could belong to this store, so the figures are withheld rather than understated.
  const dwellUnattributable = dwell !== null && scope.storeId !== null && dwell.unattributed > 0;
  if (dwellUnattributable) {
    for (const field of DWELL_FIELDS) {
      not_recorded.push({ field, why: "Some dwell rows in this window cannot be matched to a store." });
    }
  }
  const dwellOut = dwell === null || dwellUnattributable ? null : dwell;

  // A referrer is the only stored trace of AutoFilm, and a browser may withhold it: a positive count
  // is real, but none found does not mean none happened.
  const linked = events && events.autofilm_referred > 0 ? events.autofilm_referred : null;
  if (events && linked === null) {
    not_recorded.push({
      field: "autofilm_linked.events",
      why: "No event in this window has an autofilm.io referrer, and no AutoFilm reference is stored on events; counting links needs the shopper tracker to store an identifier AutoFilm passes in (for example a MarketPASS open id in metadata).",
    });
  }

  return json(200, {
    ok: true,
    contract: 1,
    tenant_id: scope.tenantId,
    store_id: scope.storeId,
    since: scope.since,
    until: scope.until,
    generated_at: now.toISOString(),
    complete: unreadable.length === 0,
    events: {
      total: events?.total ?? null,
      by_type: events?.by_type ?? null,
      by_surface: events?.by_surface ?? null,
      sessions: events?.sessions ?? null,
      last_event_at: events?.last_event_at ?? null,
    },
    passport: {
      opened: events ? events.by_type.passport_opened ?? 0 : null,
      rendered_confirmed: null,
    },
    dwell: {
      sessions: dwellOut?.sessions ?? null,
      seconds: dwellOut?.seconds ?? null,
      last_at: dwellOut?.last_at ?? null,
    },
    autofilm_linked: {
      events: linked,
      basis: linked === null ? null : "customer_engagement_events.referrer (autofilm.io origin; lower bound)",
      // The caller compares counts only for "identifier" (an id AutoFilm issued, stored on the event).
      // A referrer is a floor and says so; nothing here may ever claim "identifier" until that id is stored.
      kind: linked === null ? null : "referrer_lower_bound",
    },
    not_recorded,
    unreadable,
  });
}
