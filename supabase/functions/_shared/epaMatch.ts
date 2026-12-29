// Matches a listing to one fueleconomy.gov vehicle record without guessing.
//
// The previous matcher took the first EPA model whose name started with the
// listing's model and then the highest-scoring option even when every option
// contradicted the car, so gas F-150s landed on the F-150 Lightning, a Grand
// Cherokee 4xe and a Fusion Hybrid landed on gas engines, and 4WD QX80s landed
// on the 2WD record. This version scores every (model, option) pair together
// and enforces three rules:
//   * A known fact on the listing (powertrain, drivetrain, engine liters) that
//     contradicts the candidate rejects that candidate outright.
//   * The fetched record's own atvType must agree with the listing's
//     powertrain; a name alone never decides it.
//   * When candidates that could both be this car disagree on MPG, or span
//     different powertrains while the listing's powertrain is unknown, nothing
//     is matched. No EPA data is better than another vehicle's EPA data.
// The decision is pure: matchEpaCandidates takes a candidate list, matchEpa
// fetches the same candidates from a client and runs the same steps. The same
// facts and records give the same answer whatever order they arrive in.

export const EPA_MATCHER_VERSION = "epa-match-v8";
// Matchers whose stored records the sweep does not redo. v3-v6 rewarded a
// partial variant name ("Sport" inside "Red Sport"), so their records are
// matched again. v7 records stay until a re-check of the inventory is wanted.
export const VERIFIED_MATCHERS: readonly string[] = ["epa-match-v8", "epa-match-v7"];

export type Powertrain = "ev" | "phev" | "hybrid" | "mild_hybrid" | "gas" | "diesel";
export type Drive = "4" | "2";

export interface ListingFacts {
  year: string;
  make: string;
  model: string;
  trim: string | null;
  liters: string | null;
  drive: Drive | null;
  powertrain: Powertrain | null;
  /** "manual" or "auto" from the decode; the EPA menu often lists both for one engine. */
  trans?: Trans | null;
  cylinders?: number | null;
  /**
   * City and highway MPG stated by this VIN's own decode. Used only to choose
   * between EPA records that all fit the car but differ in MPG (a turbo and a
   * non-turbo engine of the same size, a trim-specific hybrid rating): the
   * record whose figures equal the decode's is this car's.
   */
  decodedMpg?: { city: number; highway: number } | null;
  /** Body style and door count as decoded ("Sedan", "Hatchback", "Convertible"; 4, 5). */
  body?: string | null;
  doors?: number | null;
  turbo?: boolean;
  supercharged?: boolean;
  /** Forward gears of a stepped transmission, or cvt for a continuously variable one. */
  speeds?: number | null;
  cvt?: boolean;
  /** Fuel grade the decode states; used only to choose between records that differ. */
  fuelGrade?: FuelGrade | null;
}

export type FuelGrade = "regular" | "midgrade" | "premium" | "diesel" | "e85";

export type Trans = "manual" | "auto";

export interface MenuItem { text: string; value: string }

export interface EpaVehicle {
  id: number | string;
  atvType?: string | null;
  fuelType?: string | null;
  fuelType1?: string | null;
  city08?: unknown;
  highway08?: unknown;
  comb08?: unknown;
  [k: string]: unknown;
}

export interface EpaClient {
  models(year: string, make: string): Promise<MenuItem[]>;
  options(year: string, make: string, model: string): Promise<MenuItem[]>;
  vehicle(id: string): Promise<EpaVehicle | null>;
  /** GET /vehicle/emissions/{id}: one entry per certification. Optional so match-only clients still type-check. */
  emissions?(id: string): Promise<Record<string, unknown>[]>;
}

export type MatchRefusal =
  | "missing_ymm"
  | "no_model_match"
  | "no_option_match"
  | "ambiguous_powertrain"
  | "ambiguous_option"
  | "powertrain_unverified"
  | "record_unavailable";

export interface MatchResult {
  vehicle: EpaVehicle;
  model: string;
  option: string;
  basis: {
    matcher_version: string;
    powertrain: Powertrain | null;
    record_powertrain: Powertrain;
    drive: Drive | null;
    liters: string | null;
    candidates: number;
    /** True when the decode's own MPG chose between records that disagreed. */
    decode_mpg?: true;
    /** Other EPA ids carrying exactly the same figures; the lowest id is used. */
    equivalent_ids?: string[];
  };
}

const norm = (s: string) => s.toLowerCase().replace(/\b([24])[- ]?door\b/g, "$1dr").replace(/[^a-z0-9]/g, "");

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);

export function litersOf(s: string | null | undefined): string | null {
  const m = String(s ?? "").match(/(\d\.\d)\s*-?\s*l(?![a-z])/i);
  return m ? m[1] : null;
}

export function transOf(s: string | null | undefined): Trans | null {
  const t = String(s ?? "").trim().toLowerCase();
  if (!t) return null;
  if (/^man\b|\bmanual\b/.test(t) && !/automatic|auto\b|manual mode|auto-?manual|am-s/.test(t)) return "manual";
  if (/\bauto|automatic|cvt|variable gear|\bav\b|dct|dual.?clutch/.test(t)) return "auto";
  return null;
}

/** Cylinder count from "2.7L V6", "1.5L I4" or EPA's "6 cyl". */
export function cylindersOf(s: string | null | undefined): number | null {
  const t = String(s ?? "");
  const m = t.match(/(\d{1,2})\s*cyl/i) ?? t.match(/\b[VIHW](\d{1,2})\b/) ?? t.match(/\bflat[- ]?(\d)\b/i);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 2 && n <= 16 ? n : null;
}

export function speedsOf(s: string | null | undefined): number | null {
  const t = String(s ?? "");
  const m = t.match(/(\d{1,2})\s*-?\s*(?:speed|spd)/i) ?? t.match(/\((?:AM-?S?|S|A)(\d{1,2})\)/);
  return m ? Number(m[1]) : null;
}

export const isCvt = (s: string | null | undefined): boolean =>
  /cvt|continuously variable|variable gear|\(av\b|\(av-/i.test(String(s ?? ""));

export function fuelGradeOf(s: string | null | undefined): FuelGrade | null {
  const t = String(s ?? "").toLowerCase();
  if (/e85|flex/.test(t)) return "e85";
  if (/premium/.test(t)) return "premium";
  if (/midgrade/.test(t)) return "midgrade";
  if (/diesel/.test(t)) return "diesel";
  if (/regular/.test(t)) return "regular";
  return null;
}

export function driveOf(s: string | null | undefined): Drive | null {
  const t = String(s ?? "").toLowerCase();
  if (/\b4-wheel\b/.test(t)) return "4";
  if (/\b2-wheel\b/.test(t)) return "2";
  if (/\b(awd|4wd|4x4|all.?wheel|four.?wheel|quattro|xdrive|4matic|4motion|sh-awd)\b/.test(t)) return "4";
  if (/\b(fwd|rwd|2wd|4x2|front.?wheel|rear.?wheel|two.?wheel)\b/.test(t)) return "2";
  return null;
}

/** Powertrain as the listing's own decode states it; null when it says nothing. */
export function listingPowertrain(input: { powertrainType?: unknown; fuelType?: unknown; trim?: unknown; model?: unknown }): Powertrain | null {
  const pt = String(input.powertrainType ?? "").trim().toUpperCase();
  const fuel = String(input.fuelType ?? "").trim().toLowerCase();
  const text = `${input.model ?? ""} ${input.trim ?? ""}`.toLowerCase();
  if (pt === "BEV" || pt === "EV" || fuel === "electric" || (!pt && fuel === "electricity")) return "ev";
  if (pt === "PHEV" || /\b(4xe|plug-?in|phev|energi|prime)\b/.test(text)) return "phev";
  if (pt === "HEV" || pt === "FHEV" || /\bhybrid\b/.test(text)) return "hybrid";
  if (pt === "MHEV") return "mild_hybrid";
  if (/diesel/.test(fuel) || pt === "DIESEL") return "diesel";
  if (pt === "COMBUSTION" || pt === "ICE") return "gas";
  return null;
}

/** Powertrain an EPA model/option name claims, or null when the name says nothing. */
export function namedPowertrain(text: string): Powertrain | null {
  const t = text.toLowerCase();
  if (/\b(4xe|plug-?in|phev|energi)\b/.test(t) || /\bprime\b/.test(t)) return "phev";
  if (/\b(lightning|electric|ev|bev|e-tron|ioniq [56]|bolt)\b/.test(t)) return "ev";
  if (/\b(hybrid|hev)\b/.test(t)) return "hybrid";
  if (/\bdiesel\b/.test(t)) return "diesel";
  return null;
}

/** Powertrain the fetched record itself states. */
export function recordPowertrain(v: EpaVehicle): Powertrain {
  const atv = String(v.atvType ?? "").toLowerCase();
  const fuel = `${v.fuelType ?? ""} ${v.fuelType1 ?? ""}`.toLowerCase();
  if (atv === "ev" || String(v.fuelType1 ?? "").toLowerCase() === "electricity") return "ev";
  if (atv.includes("plug-in") || fuel.includes("or electricity")) return "phev";
  if (atv === "hybrid") return "hybrid";
  if (atv === "diesel" || fuel.includes("diesel")) return "diesel";
  return "gas";
}

const compatible = (listing: Powertrain, record: Powertrain): boolean =>
  listing === record || (listing === "mild_hybrid" && (record === "gas" || record === "hybrid"));

const mpgKey = (v: EpaVehicle) => `${v.city08 ?? ""}/${v.highway08 ?? ""}/${v.comb08 ?? ""}`;

interface Candidate { model: string; option: MenuItem; score: number; named: Powertrain | null }

// Model names that share a leading word with a different vehicle. The longer
// nameplate is a candidate only when the decoded model says it too.
const SIBLING_NAMEPLATES: Record<string, string[]> = {
  bronco: ["sport"], corolla: ["cross"], transit: ["connect"], eclipse: ["cross"], atlas: ["cross sport"],
  outlander: ["sport"], rangerover: ["sport", "velar", "evoque"], discovery: ["sport"], santafe: ["sport", "xl"],
  mustang: ["mach-e"], crown: ["signia"],
};

// Words a decode adds to a model name that EPA's menu leaves off. Only these
// permit falling back to the first word; "Range Rover Velar" must not widen to "Range".
const GENERIC_TAIL = new Set([
  "van", "sedan", "coupe", "hatchback", "convertible", "wagon", "suv", "pickup", "truck", "cargo", "passenger",
  "crew", "cab", "unlimited", "limited", "classic", "ld", "1500", "2", "4", "5", "door", "dr", "2dr", "4dr", "5dr",
]);

/** True when the text `short` leads `long` and does not stop inside a number ("CX-5" in "CX-50"). */
function leads(long: string, short: string): boolean {
  const s = norm(short);
  if (!norm(long).startsWith(s)) return false;
  if (!/\d$/.test(s)) return true;
  // Read the next character as written: "C300 4matic" continues with a new word.
  let end = 0;
  while (end < long.length && norm(long.slice(0, end)).length < s.length) end++;
  return !/^\d/.test(long.slice(end));
}

function otherNameplate(model: string, epaModel: string): boolean {
  const target = norm(model);
  return Object.entries(SIBLING_NAMEPLATES).some(([base, extras]) =>
    target.startsWith(base) && norm(epaModel).startsWith(base) &&
    extras.some((w) => new RegExp(`\\b${w.replace(/[- ]/g, "[- ]?")}\\b`, "i").test(epaModel) && !target.includes(norm(w))));
}

function selectModels(f: ListingFacts, names: readonly string[]): string[] {
  const all = [...new Set(names)].sort();
  const target = norm(f.model);
  let models = all.filter((m) => leads(m, f.model) || (norm(m).length >= 3 && leads(f.model, m) && target !== norm(m)));
  if (!models.length) {
    const [first, ...tail] = f.model.split(/\s+/);
    if (first && words(tail.join(" ")).every((w) => GENERIC_TAIL.has(w))) {
      models = all.filter((m) => norm(m.split(/\s+/)[0] ?? "") === norm(first));
    }
  }
  // A family name such as "C-Class" never appears on EPA's menu, which lists
  // the badge ("C300 4matic"). Fall back to the trim only when it reads as a
  // badge (letters and a number), so a trim like "S" or "XLT" never widens it.
  const badge = norm(f.trim ?? "");
  if (!models.length && badge.length >= 3 && /[a-z]/.test(badge) && /\d/.test(badge)) {
    models = all.filter((m) => leads(m, badge));
  }
  return models.filter((m) => !otherNameplate(f.model, m));
}

/** True when the EPA model name states a body style the decoded car does not have. */
function bodyConflict(f: ListingFacts, model: string): boolean {
  const body = String(f.body ?? "").toLowerCase();
  const name = model.toLowerCase();
  const doors = name.match(/\b([2345])[- ]?(?:dr|door)\b/);
  if (doors && f.doors && Number(doors[1]) !== f.doors) return true;
  if (!body) return false;
  if (/convertible|cabrio|roadster|spyder|spider/.test(name) && !/convertible|cabrio|roadster|spyder|spider/.test(body)) return true;
  if (/wagon|wagen/.test(name.replace(/volkswagen/g, "")) && /sedan|coupe|convertible/.test(body)) return true;
  if (/\bcoupe\b/.test(name) && /sedan|hatchback|wagon|convertible/.test(body)) return true;
  if (/hatchback/.test(name) && /sedan/.test(body)) return true;
  if (/\bsedan\b/.test(name) && /hatchback/.test(body)) return true;
  return false;
}

/** Narrows to entries stating a feature the decode states, when any entry states it. */
const prefer = <T>(list: T[], wanted: boolean, has: (x: T) => boolean): T[] => {
  const some = wanted ? list.filter(has) : [];
  return some.length ? some : list;
};

/** Every option that no known fact contradicts, scored by how much it confirms. */
function scoreOptions(f: ListingFacts, entries: readonly { model: string; option: MenuItem }[]): { candidates: Candidate[]; rejected: string[] } {
  const target = norm(f.model);
  const trimWords = new Set(words(f.trim ?? ""));
  let candidates: Candidate[] = [];
  const rejected: string[] = [];
  const reject = (id: string, why: string) => { rejected.push(`${id}:${why}`); };
  for (const { model: m, option: o } of entries) {
    const text = `${m} ${o.text}`;
    const named = namedPowertrain(text);
    const drive = driveOf(text);
    const liters = litersOf(o.text);
    const trans = transOf(o.text);
    const cyl = cylindersOf(o.text);
    const speeds = speedsOf(o.text);
    if (f.powertrain && named && !compatible(f.powertrain, named)) { reject(o.value, "powertrain"); continue; }
    if (f.drive && drive && drive !== f.drive) { reject(o.value, "drivetrain"); continue; }
    if (f.liters && liters && liters !== f.liters) { reject(o.value, "displacement"); continue; }
    if (f.trans && trans && trans !== f.trans) { reject(o.value, "transmission"); continue; }
    if (f.cylinders && cyl && cyl !== f.cylinders) { reject(o.value, "cylinders"); continue; }
    if (f.cvt ? trans === "auto" && !isCvt(o.text) : !!f.speeds && (isCvt(o.text) || (!!speeds && speeds !== f.speeds))) {
      reject(o.value, "gears"); continue;
    }
    if (bodyConflict(f, m)) { reject(o.value, "body"); continue; }
    let score = 0;
    if (f.powertrain && named && compatible(f.powertrain, named)) score += 3;
    if (f.drive && drive === f.drive) score += 2;
    if (f.liters && liters === f.liters) score += 2;
    const extraOf = (token: string) => words(token).filter((w) =>
      !(target.includes(norm(w)) || driveOf(w)) &&
      !(namedPowertrain(w) && f.powertrain && named && compatible(f.powertrain, named)));
    // Words the EPA model name adds beyond the listing's model ("Red Sport",
    // "Pickup") name one variant together. A trim that carries only some of
    // them ("SPORT" against "Red Sport") is a different variant, not a
    // closer one: the 2019 Q50 3.0t Sport took Red Sport 400's 26 highway
    // MPG from exactly that partial match.
    const phrase = m.split(/\s+/).filter((t) => !t.includes("/")).flatMap(extraOf);
    if (trimWords.size && phrase.length) {
      const hits = phrase.filter((w) => trimWords.has(w)).length;
      if (hits > 0 && hits < phrase.length) { reject(o.value, "variant_name"); continue; }
      score += hits === phrase.length ? 2 * hits : -phrase.length;
    }
    for (const token of m.split(/\s+/).filter((t) => t.includes("/"))) {
      const extra = extraOf(token);
      // "Sport/SE/SEL" lists alternative trims: one of them matching is a match.
      if (extra.length && trimWords.size) score += extra.some((w) => trimWords.has(w)) ? 2 : -1;
    }
    candidates.push({ model: m, option: o, score, named });
  }
  candidates = prefer(candidates, !!f.turbo, (c) => /turbo/i.test(c.option.text));
  candidates = prefer(candidates, !!f.supercharged, (c) => /\bSC\b|supercharg/i.test(c.option.text));
  candidates = prefer(candidates, /convertible|cabrio|roadster/i.test(f.body ?? ""), (c) => /convertible|cabrio|roadster|spyder|spider/i.test(c.model));
  return { candidates, rejected };
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a: string, b: string) => Number(a) - Number(b) || order(a, b);

/** The best-scored candidates, whose records decide the match. */
function topCandidates(f: ListingFacts, candidates: Candidate[]): Candidate[] | { refused: MatchRefusal } {
  // Without a stated powertrain, a model line that also comes as a hybrid,
  // plug-in or EV cannot be told apart by name, and the MPG differs by a lot.
  if (!f.powertrain && new Set(candidates.map((c) => c.named ?? "gas")).size > 1) return { refused: "ambiguous_powertrain" };
  // A hybrid, plug-in or EV listing whose line has an explicitly named
  // variant uses that variant; an unnamed one is checked against its record.
  let pool = candidates;
  if (f.powertrain && f.powertrain !== "gas" && f.powertrain !== "mild_hybrid") {
    const named = candidates.filter((c) => c.named === f.powertrain);
    if (named.length) pool = named;
  }
  const sorted = [...pool].sort((a, b) =>
    b.score - a.score || order(a.model, b.model) || order(a.option.text, b.option.text) || byId(a.option.value, b.option.value));
  return sorted.filter((c) => c.score === sorted[0].score);
}

/** Every record field a sticker or report prints: candidates that differ in any of them are different answers. */
const PRINTED_FIELDS = [
  "city08", "highway08", "comb08", "fuelType", "atvType", "fuelCost08", "youSaveSpend", "co2TailpipeGpm",
  "ghgScore", "feScore", "range", "rangeA", "combA08", "combE", "charge240",
] as const;
const printed = (v: EpaVehicle, k: string): string => {
  const s = String(v[k] ?? "").trim();
  return s !== "" && Number.isFinite(Number(s)) ? String(Number(s)) : s.toLowerCase();
};

function decide(
  f: ListingFacts,
  top: Candidate[],
  records: readonly (EpaVehicle | null)[],
  total: number,
): MatchResult | { refused: MatchRefusal; differ?: string[] } {
  // A record that cannot be read might be this car, so nothing can be chosen.
  if (records.some((v) => !v || v.id == null)) return { refused: "record_unavailable" };
  let verified = top.map((c, i) => ({ c, v: records[i] as EpaVehicle, rp: recordPowertrain(records[i] as EpaVehicle) }))
    .filter((x) => (f.powertrain ? compatible(f.powertrain, x.rp) : x.rp === (x.c.named ?? "gas")))
    .filter((x) => { const d = driveOf(String(x.v.drive ?? "")); return !f.drive || !d || d === f.drive; });
  if (!verified.length) return { refused: "powertrain_unverified" };
  const differs = () => PRINTED_FIELDS.filter((k) => new Set(verified.map((x) => printed(x.v, k))).size > 1);
  let decodeChose = false;
  const decoded = f.decodedMpg && f.decodedMpg.city > 0 && f.decodedMpg.highway > 0 ? f.decodedMpg : null;
  if (decoded && new Set(verified.map((x) => mpgKey(x.v))).size > 1) {
    const same = verified.filter((x) => Number(x.v.city08) === decoded.city && Number(x.v.highway08) === decoded.highway);
    if (same.length && new Set(same.map((x) => mpgKey(x.v))).size === 1) { verified = same; decodeChose = true; }
  }
  if (f.fuelGrade && differs().length) verified = prefer(verified, true, (x) => fuelGradeOf(String(x.v.fuelType ?? "")) === f.fuelGrade);
  if (!f.powertrain && new Set(verified.map((x) => x.rp)).size > 1) return { refused: "ambiguous_powertrain" };
  const differ = differs();
  if (differ.length) return { refused: "ambiguous_option", differ };

  verified.sort((a, b) => byId(String(a.v.id), String(b.v.id)));
  const best = verified[0];
  const others = [...new Set(verified.slice(1).map((x) => String(x.v.id)).filter((id) => id !== String(best.v.id)))];
  return {
    vehicle: best.v,
    model: best.c.model,
    option: best.c.option.text,
    basis: {
      matcher_version: EPA_MATCHER_VERSION,
      powertrain: f.powertrain,
      record_powertrain: best.rp,
      drive: f.drive,
      liters: f.liters,
      candidates: total,
      ...(decodeChose ? { decode_mpg: true as const } : {}),
      ...(others.length ? { equivalent_ids: others } : {}),
    },
  };
}

/** One EPA vehicle as a local reference set holds it: its menu model and option text, plus the record. */
export interface EpaCandidate { model: string; option: string; vehicle: EpaVehicle }

export type EpaMatchOutcome =
  | ({ status: "matched"; reasons: string[] } & MatchResult)
  | { status: "ambiguous" | "no_match"; refused: MatchRefusal; reasons: string[] };

/** Pure matcher over a candidate list for one model year and make. */
export function matchEpaCandidates(f: ListingFacts, list: readonly EpaCandidate[]): EpaMatchOutcome {
  const out = (refused: MatchRefusal, reasons: string[]): EpaMatchOutcome =>
    ({ status: refused.startsWith("ambiguous") || refused === "record_unavailable" ? "ambiguous" : "no_match", refused, reasons });
  if (!/^\d{4}$/.test(f.year) || !f.make || !f.model) return out("missing_ymm", ["year, make and model are required"]);
  const year = list.filter((c) => c.vehicle.year == null || String(c.vehicle.year) === f.year);
  const models = new Set(selectModels(f, year.map((c) => c.model)));
  if (!models.size) return out("no_model_match", [`no EPA model for ${f.year} ${f.make} ${f.model}`]);
  const rows = year.filter((c) => models.has(c.model));
  const byValue = new Map(rows.map((c) => [String(c.vehicle.id), c.vehicle]));
  const { candidates, rejected } = scoreOptions(f, rows.map((c) => ({ model: c.model, option: { text: c.option, value: String(c.vehicle.id) } })));
  if (!candidates.length) return out("no_option_match", [...rejected].sort());
  const top = topCandidates(f, candidates);
  if ("refused" in top) return out(top.refused, ["the model line has several powertrains and the decode states none"]);
  const r = decide(f, top, top.map((c) => byValue.get(c.option.value) ?? null), candidates.length);
  if ("refused" in r) {
    const ids = top.map((c) => c.option.value).sort(byId).join(",");
    return out(r.refused, [r.differ ? `records ${ids} differ in ${r.differ.join(", ")}` : `records ${ids} could not settle the match`]);
  }
  return { status: "matched", reasons: [], ...r };
}

export async function matchEpa(f: ListingFacts, api: EpaClient, maxFetches = 6): Promise<MatchResult | { refused: MatchRefusal }> {
  if (!/^\d{4}$/.test(f.year) || !f.make || !f.model) return { refused: "missing_ymm" };
  const models = selectModels(f, (await api.models(f.year, f.make)).map((m) => m.text));
  if (!models.length) return { refused: "no_model_match" };
  const entries: { model: string; option: MenuItem }[] = [];
  for (const model of models) {
    for (const option of await api.options(f.year, f.make, model)) entries.push({ model, option });
  }
  const { candidates } = scoreOptions(f, entries);
  if (!candidates.length) return { refused: "no_option_match" };
  const top = topCandidates(f, candidates);
  if ("refused" in top) return top;
  if (top.length > (f.decodedMpg ? maxFetches * 2 : maxFetches)) return { refused: "ambiguous_option" };
  const records: (EpaVehicle | null)[] = [];
  for (const c of top) records.push(await api.vehicle(c.option.value));
  const r = decide(f, top, records, candidates.length);
  return "refused" in r ? { refused: r.refused } : r;
}

/**
 * Whether a stored EPA record contradicts the car it is attached to. Used by
 * readers so a record written by the earlier matcher is not shown when the
 * listing's own decode disagrees with it.
 */
export function storedEpaConflict(
  record: { matchedOption?: unknown; fuelType?: unknown } | null | undefined,
  facts: { powertrain: Powertrain | null; drive: Drive | null; liters: string | null; text?: string | null },
): string | null {
  if (!record) return null;
  const option = String(record.matchedOption ?? "");
  const fuel = String(record.fuelType ?? "").toLowerCase();
  const stored: Powertrain | null =
    fuel === "electricity" ? "ev"
      : fuel.includes("or electricity") ? "phev"
        : namedPowertrain(option);
  // Older records do not keep atvType, and some hybrid-only lines (Venza) are
  // named without "Hybrid"; an unnamed gasoline record on a hybrid listing is
  // left to the engine and drivetrain checks rather than called a conflict.
  const unnamedOnHybrid = stored === null && facts.powertrain === "hybrid";
  if (facts.powertrain && !unnamedOnHybrid && !compatible(facts.powertrain, stored ?? "gas")) return "powertrain";
  // An electric or plug-in record needs the car itself to say so; a listing
  // whose decode is silent (a gas F-150 Lariat) is never shown EV figures.
  if (!facts.powertrain && (stored === "ev" || stored === "phev") && namedPowertrain(facts.text ?? "") !== stored) return "powertrain";
  const sd = driveOf(option);
  if (facts.drive && sd && sd !== facts.drive) return "drivetrain";
  const sl = litersOf(option.split("—")[1] ?? option);
  if (facts.liters && sl && sl !== facts.liters) return "engine";
  return null;
}
