// One-time capture of a model year from api.nhtsa.gov's 5-Star Safety Ratings
// API, for a year the flat file (Safercar_data.csv) does not carry yet. It is
// a dataset build run by hand, never a request per scan: every request is
// spaced, bounded and recorded, and the capture is stored so the revision
// built from it can be rebuilt and checked offline.
import { createHash } from "node:crypto";
import { clean, nameKey } from "./nhtsa.mjs";

export const NHTSA_API_BASE = "https://api.nhtsa.gov/SafetyRatings";
export const WALK_LIMITS = Object.freeze({ concurrency: 2, spacingMs: 250, timeoutMs: 10_000, retries: 2, maxRequests: 800 });

const sha = (s) => createHash("sha256").update(s).digest("hex");
const sortKeys = (v) => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
};
export const canonical = (v) => JSON.stringify(sortKeys(v));

export const yearPath = (year) => `/modelyear/${encodeURIComponent(year)}`;
export const makePath = (year, make) => `${yearPath(year)}/make/${encodeURIComponent(make)}`;
export const modelPath = (year, make, model) => `${makePath(year, make)}/model/${encodeURIComponent(model)}`;
export const vehiclePath = (id) => `/VehicleId/${encodeURIComponent(String(id))}`;

const retryable = (outcome) => outcome === "timeout" || outcome === "network" || outcome === "http_429" || /^http_5\d\d$/.test(outcome);

/**
 * A request budget shared by every call of one walk: at most `concurrency` in
 * flight, starts at least `spacingMs` apart, each attempt bounded by
 * `timeoutMs`, `retries` more attempts for a timeout, network error, 429 or
 * 5xx, and never more than `maxRequests` attempts in all.
 */
export function limitedClient({ fetchImpl = globalThis.fetch, limits = WALK_LIMITS, base = NHTSA_API_BASE, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const log = [];
  let attempts = 0, active = 0, nextStart = 0;
  const queue = [];
  const acquire = () => new Promise((resolve) => {
    const go = () => { active++; resolve(); };
    if (active < limits.concurrency) go(); else queue.push(go);
  });
  const release = () => { active--; const next = queue.shift(); if (next) next(); };

  async function once(path, attempt) {
    const wait = Math.max(0, nextStart - now());
    nextStart = Math.max(now(), nextStart) + limits.spacingMs;
    if (wait) await sleep(wait);
    const started = now();
    const entry = { path, attempt, started_at: new Date(started).toISOString(), ms: 0, status: null, outcome: "network", bytes: 0, sha256: null };
    try {
      const res = await fetchImpl(`${base}${path}${path.includes("?") ? "&" : "?"}format=json`, {
        headers: { Accept: "application/json" }, signal: AbortSignal.timeout(limits.timeoutMs),
      });
      entry.status = res.status;
      const text = await res.text();
      entry.bytes = Buffer.byteLength(text);
      entry.sha256 = sha(text);
      if (!res.ok) entry.outcome = `http_${res.status}`;
      else {
        try { entry.body = JSON.parse(text); entry.outcome = "ok"; } catch (_e) { entry.outcome = "invalid_json"; }
      }
    } catch (e) {
      entry.outcome = e?.name === "TimeoutError" || e?.name === "AbortError" ? "timeout" : "network";
    }
    entry.ms = now() - started;
    return entry;
  }

  async function get(path) {
    await acquire();
    try {
      for (let attempt = 0; attempt <= limits.retries; attempt++) {
        // The slot is taken before any wait, so two requests in flight can never both take the last one.
        if (attempts >= limits.maxRequests) {
          log.push({ path, attempt, started_at: null, ms: 0, status: null, outcome: "budget_exhausted", bytes: 0, sha256: null });
          return null;
        }
        attempts++;
        const entry = await once(path, attempt);
        const { body, ...recorded } = entry;
        log.push(recorded);
        if (entry.outcome === "ok") return body;
        if (!retryable(entry.outcome)) return null;
        if (attempt < limits.retries) await sleep(1000 * (attempt + 1));
      }
      return null;
    } finally {
      release();
    }
  }
  return { get, log, attempts: () => attempts };
}

const results = (body) => (Array.isArray(body?.Results) ? body.Results : []);

/**
 * Walks one model year: makes, then each make's models, then each model's
 * tested variants, then each variant's VehicleId record. A model whose
 * variant list or any variant record could not be read is captured as
 * incomplete and the builder leaves it out, so the live lookup answers it.
 * `extra` lists [year, make] pairs walked the same way for a field-mapping
 * cross-check against the flat file.
 */
export async function walkModelYear(year, opts = {}) {
  const client = opts.client ?? limitedClient(opts);
  const startedAt = new Date().toISOString();
  const responses = {};
  const keep = (path, body) => { if (body) responses[path] = body; return body; };
  const walkMakes = async (y, makes) => {
    const models = [];
    await Promise.all(makes.map(async (make) => {
      const body = keep(makePath(y, make), await client.get(makePath(y, make)));
      for (const r of results(body)) if (clean(r.Model)) models.push([y, make, clean(r.Model)]);
    }));
    const variants = [];
    await Promise.all(models.map(async ([yy, make, model]) => {
      const body = keep(modelPath(yy, make, model), await client.get(modelPath(yy, make, model)));
      for (const r of results(body)) if (Number(r.VehicleId) > 0) variants.push(Number(r.VehicleId));
    }));
    await Promise.all([...new Set(variants)].map(async (id) => { keep(vehiclePath(id), await client.get(vehiclePath(id))); }));
  };
  const top = keep(yearPath(year), await client.get(yearPath(year)));
  await walkMakes(year, [...new Set(results(top).map((r) => clean(r.Make)).filter(Boolean))]);
  for (const [y, make] of opts.extra ?? []) await walkMakes(y, [make]);
  const finishedAt = new Date().toISOString();
  const capture = {
    schema: 1, source: NHTSA_API_BASE, year: Number(year), extra: opts.extra ?? [], started_at: startedAt, finished_at: finishedAt,
    limits: opts.limits ?? WALK_LIMITS, requests: client.log, responses: sortKeys(responses),
  };
  return { ...capture, content_sha256: sha(canonical(capture.responses)) };
}

export function requestSummary(capture) {
  const by = {};
  for (const r of capture.requests) by[r.outcome] = (by[r.outcome] ?? 0) + 1;
  const sent = capture.requests.filter((r) => r.outcome !== "budget_exhausted");
  const finalByPath = new Map();
  for (const r of capture.requests) finalByPath.set(r.path, r.outcome);
  const failedPaths = [...finalByPath].filter(([, o]) => o !== "ok").map(([p]) => p);
  return {
    attempts: sent.length, outcomes: by,
    stalled: capture.requests.filter((r) => r.outcome === "timeout").length,
    failed_paths: failedPaths,
    ms_p50: percentile(sent.map((r) => r.ms), 0.5), ms_p95: percentile(sent.map((r) => r.ms), 0.95), ms_max: Math.max(0, ...sent.map((r) => r.ms)),
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

// The API's VehicleId fields for each star the flat file publishes. The
// side seats are the combined barrier-and-pole ratings, as in the flat file.
export const API_STARS = {
  overall: "OverallRating", frontDriver: "FrontCrashDriversideRating", frontPassenger: "FrontCrashPassengersideRating",
  frontOverall: "OverallFrontCrashRating", sideDriver: "SideCrashDriversideRating", sidePassenger: "SideCrashPassengersideRating",
  sideBarrier: "sideBarrierRating-Overall", sideFront: "combinedSideBarrierAndPoleRating-Front", sideRear: "combinedSideBarrierAndPoleRating-Rear",
  sideOverall: "OverallSideCrashRating", pole: "SidePoleCrashRating", rollover: "RolloverRating",
};

/** 1-5, 0 for "Not Rated", undefined for anything else (a blank or missing API field is not Not Rated). */
export function apiStar(v) {
  const s = clean(v);
  if (/^not\s*rated$/i.test(s)) return 0;
  return /^[1-5]$/.test(s) ? Number(s) : undefined;
}

/**
 * Index rows for every model of the capture's year whose variant list and
 * every variant record were read and valid. Returns rows keyed by make and
 * model in the flat-file row layout (NHTSA_FIELDS), with the API's own
 * VehicleId and VehicleDescription as provenance.
 */
export function apiRows(capture, year = capture.year) {
  const responses = capture.responses ?? {};
  const out = {};
  const excluded = [], badStars = [], highRisk = [];
  let variants = 0, models = 0;
  const makes = results(responses[yearPath(year)]).map((r) => clean(r.Make)).filter(Boolean);
  for (const make of [...new Set(makes)]) {
    const mb = responses[makePath(year, make)];
    if (!mb) { excluded.push(`${year} ${make}: model list not read`); continue; }
    for (const model of [...new Set(results(mb).map((r) => clean(r.Model)).filter(Boolean))]) {
      const vb = responses[modelPath(year, make, model)];
      if (!vb) { excluded.push(`${year} ${make} ${model}: variant list not read`); continue; }
      const listed = results(vb).filter((r) => Number(r.VehicleId) > 0);
      const rows = [];
      let ok = true;
      for (const v of listed) {
        const rec = results(responses[vehiclePath(v.VehicleId)])[0];
        if (!rec || Number(rec.VehicleId) !== Number(v.VehicleId)) { excluded.push(`${year} ${make} ${model}: VehicleId ${v.VehicleId} not read`); ok = false; break; }
        const stars = {};
        for (const [k, f] of Object.entries(API_STARS)) {
          const s = apiStar(rec[f]);
          if (s === undefined) { badStars.push(`${v.VehicleId} ${f}=${JSON.stringify(rec[f] ?? null)}`); ok = false; }
          stars[k] = s ?? 0;
        }
        if (!ok) { excluded.push(`${year} ${make} ${model}: VehicleId ${v.VehicleId} has a star outside 1-5 / Not Rated`); break; }
        const riskRaw = Number(rec.RolloverPossibility);
        let risk = Number.isFinite(riskRaw) && riskRaw > 0 ? riskRaw : null;
        if (risk !== null && risk >= 1) { highRisk.push(`${v.VehicleId} ${riskRaw}`); risk = null; }
        const concerns = Object.entries(rec)
          .filter(([k, t]) => /safetyconcern/i.test(k) && clean(t) && !/^(no|none|n\/a|0)$/i.test(clean(t)))
          .map(([k, t]) => [k.replace(/SafetyConcern$/i, ""), String(t).trim()])
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        rows.push([
          "", "", 1,
          stars.overall, stars.frontDriver, stars.frontPassenger, stars.frontOverall,
          stars.sideDriver, stars.sidePassenger, stars.sideBarrier, stars.sideFront, stars.sideRear, stars.sideOverall, stars.pole,
          stars.rollover, risk, concerns, [null, null, null],
          "api", Number(v.VehicleId), clean(rec.VehicleDescription ?? v.VehicleDescription),
        ]);
      }
      if (!ok || !rows.length) { if (ok) excluded.push(`${year} ${make} ${model}: no tested variant listed`); continue; }
      rows.sort((a, b) => a[19] - b[19]);
      ((out[nameKey(make)] ??= {})[nameKey(model)] = rows);
      variants += rows.length;
      models++;
    }
  }
  return { rows: out, variants, models, excluded, badStars, highRisk };
}
