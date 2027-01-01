// Mirror the pure factory-sticker engine into the edge-function tree.
//
// Supabase ships only supabase/functions/ to the edge runtime, so an edge
// module cannot import from src/. The engine has to live in both places.
// src/lib/factorySticker is the single source of truth; this script copies
// the pure modules (no fixtures, no tests) that edge code imports into
// supabase/functions/_shared/factorySticker/lib/, and
// edgeLibSync.test.ts fails the suite if the copy ever drifts.
//
// Run: bun run sync:edge-sticker

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE_DIR = join(root, "src/lib/factorySticker");
export const TARGET_DIR = join(root, "supabase/functions/_shared/factorySticker/lib");

// The truth layer and the Vehicle File read model are siblings of the engine
// in src/ and import across to it (`../factorySticker/fingerprint.ts`,
// `../factorySticker/ymm.ts`). The mirror flattens the engine into lib/, so
// each copy lands one level down as lib/vehicleTruth/ or lib/vehicleFile/ and
// its cross-imports are rewritten to `../` — the same modules, one directory
// closer. Sibling imports between the two mirrored trees
// (`../vehicleTruth/precedence.ts`) already resolve and are left alone.
// Rewriting on copy keeps src/ readable as ordinary sibling imports instead
// of contorting it to suit the mirror's shape.
export const TRUTH_SOURCE_DIR = join(root, "src/lib/vehicleTruth");
export const TRUTH_PREFIX = "vehicleTruth/";
export const DOCUMENTS_SOURCE_DIR = join(root, "src/lib/documents");
export const DOCUMENTS_PREFIX = "documents/";
export const VEHICLE_FILE_SOURCE_DIR = join(root, "src/lib/vehicleFile");
export const VEHICLE_FILE_PREFIX = "vehicleFile/";
// The market engine is a third sibling tree. It imports the shared YMM parser
// as `../factorySticker/ymm`, which the same rewrite turns into `../ymm` —
// one directory up from lib/market/, where the flattened engine lives.
export const MARKET_SOURCE_DIR = join(root, "src/lib/market");
export const MARKET_PREFIX = "market/";
// AutoSpy's pure engine ships inside the one autospy function, not in _shared:
// every _shared byte counts toward every function's upload limit.
export const AUTOSPY_SOURCE_DIR = join(root, "src/lib/autospy");
export const AUTOSPY_LOCAL_DIR = "autospy/lib/";
// The scheduled jobs function carries an identical copy.
export const AUTOSPY_LIVE_DIR = "autospy-live-chevrolet/lib/";
export const AUTOSPY_MORNING_DIR = "autospy-morning-reports/lib/";
export const AUTOSPY_NOTIFICATIONS_DIR = "autospy-morning-notifications/lib/";
const AUTOSPY_AUTHENTICATED_DIRS = [AUTOSPY_LIVE_DIR, AUTOSPY_MORNING_DIR, AUTOSPY_NOTIFICATIONS_DIR];
export const AUTOSPY_LOCAL_DIRS = [AUTOSPY_LOCAL_DIR, "autospy-jobs/lib/", ...AUTOSPY_AUTHENTICATED_DIRS];
const AUTOSPY_READ_CONTEXTS = ["autospy-live-chevrolet/context.ts", "autospy-morning-reports/context.ts", "autospy-morning-notifications/context.ts"];
const autospyContext = () => readFileSync(join(FUNCTIONS_DIR, "autospy/context.ts"), "utf8");
// The intelligence layer (MarketPass and the shadow scorers) imports the market
// engine, the truth layer and one warranty helper as siblings; all three land
// as siblings of lib/intelligence/ too, so its imports resolve unchanged.
export const INTELLIGENCE_SOURCE_DIR = join(root, "src/lib/intelligence");
export const INTELLIGENCE_PREFIX = "intelligence/";
export const WARRANTY_FILES = ["inServiceEvidence.ts"];
// Integration contracts that exactly one edge function uses ship in that
// function's own folder, not in _shared: Lovable counts all of _shared toward
// every function's upload limit (see edgeLibSync.test.ts). Their relative
// imports are re-pointed at the _shared mirror.
export const FUNCTION_LOCAL_INTELLIGENCE = {
  "autocurbContract.ts": "autocurb-handoff/autocurbContract.ts",
  "autofilmMpiContract.ts": "autofilm-mpi-ingest/autofilmMpiContract.ts",
};
export const FUNCTIONS_DIR = join(root, "supabase/functions");
export const WARRANTY_PREFIX = "warranty/";
const rewriteEngineImports = (body) => body.replace(/from "\.\.\/factorySticker\//g, 'from "../');


// The customer Passport page view (src/lib/marketPass/pageView.ts) runs the
// same functions the locked page runs, and the edge function serves it, so the
// closure of those functions is mirrored too. Unlike the trees above these
// files import each other through `@/lib/...` and through paths into
// supabase/functions/_shared, so every specifier is resolved against src/ and
// re-pointed at where its target lands in the mirror (or in _shared, which
// already lives under supabase/functions/). Relative specifiers gain the .ts
// extension Deno requires. Each file is copied one key per file; nothing else
// in these directories ships.
export const PAGE_VIEW_FILES = [
  "src/lib/passportV2Data.ts",
  "src/lib/photos.ts",
  "src/lib/packetModules.ts",
  "src/lib/stickyButtons.ts",
  "src/lib/oemWarranty.ts",
  "src/lib/iihsAwards.ts",
  "src/lib/passportRouting.ts",
  "src/lib/priceModel.ts",
  "src/lib/passport/comparables.ts",
  "src/lib/passport/evidenceFingerprint.ts",
  "src/lib/passport/fuelEconomy.ts",
  "src/lib/passport/marketComparison.ts",
  "src/lib/passport/priceProofView.ts",
  "src/lib/passport/saleCard.ts",
  "src/lib/passport/sellingPrice.ts",
  "src/lib/passport/verificationSummary.ts",
  "src/lib/payment/estimator.ts",
];
export const PAGE_VIEW_DIR = "src/lib/marketPass";
// The page view only names this type; the real interface lives in a React hook
// file the edge runtime cannot load. The mirror carries a structural stand-in.
export const LISTING_TYPE_KEY = "vehicleListingType.ts";
const LISTING_TYPE_SOURCE = "src/hooks/useVehicleListing.ts";
const LISTING_TYPE_BODY = `// deno-lint-ignore-file no-explicit-any
export type VehicleListing = Record<string, any>;
`;

const SPECIFIER = /(\bfrom\s+|\bimport\(\s*)(["'])([^"']+)\2/g;
const EXTENSIONS = [".ts", ".tsx", "/index.ts"];
const SIBLING_TREES = ["vehicleTruth", "documents", "market", "vehicleFile", "intelligence", "warranty"];

function resolveSource(fromFile, spec) {
  const base = spec.startsWith("@/") ? join(root, "src", spec.slice(2)) : resolve(dirname(fromFile), spec);
  for (const ext of ["", ...EXTENSIONS]) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`sync-edge-sticker-lib: ${relative(root, fromFile)} imports ${spec}, which does not resolve`);
}

/** Where a source file lives once mirrored: an absolute path under the mirror, or under _shared. */
function mirrorLocation(srcAbs) {
  const rel = relative(root, srcAbs).split(sep).join("/");
  if (rel.startsWith("supabase/functions/")) return srcAbs;
  if (rel === LISTING_TYPE_SOURCE) return join(TARGET_DIR, LISTING_TYPE_KEY);
  const lib = rel.match(/^src\/lib\/(.+)$/);
  if (!lib) throw new Error(`sync-edge-sticker-lib: ${rel} has no mirror location`);
  const inner = lib[1];
  if (inner.startsWith("factorySticker/")) return join(TARGET_DIR, inner.slice("factorySticker/".length));
  return join(TARGET_DIR, inner);
}

function rewriteSpecifiers(srcAbs, body) {
  const here = dirname(mirrorLocation(srcAbs));
  return body.replace(SPECIFIER, (whole, lead, quote, spec) => {
    if (!spec.startsWith("@/") && !spec.startsWith(".")) return whole;
    const target = mirrorLocation(resolveSource(srcAbs, spec));
    let rel = relative(here, target).split(sep).join("/");
    if (!rel.startsWith(".")) rel = `./${rel}`;
    return `${lead}${quote}${rel}${quote}`;
  });
}

function collectPageView(out) {
  const files = [...PAGE_VIEW_FILES];
  for (const name of readdirSync(join(root, PAGE_VIEW_DIR))) {
    if (isCopyable(name)) files.push(`${PAGE_VIEW_DIR}/${name}`);
  }
  for (const rel of files) {
    const abs = join(root, rel);
    const key = relative(TARGET_DIR, mirrorLocation(abs)).split(sep).join("/");
    out.set(key, HEADER.replace("{src}", rel) + rewriteSpecifiers(abs, readFileSync(abs, "utf8")));
  }
  out.set(LISTING_TYPE_KEY, HEADER.replace("{src}", LISTING_TYPE_SOURCE) + LISTING_TYPE_BODY);
}

const SKIP_DIRS = new Set(["__fixtures__", "__snapshots__", "__acceptance__"]);
const isCopyable = (name) => name.endsWith(".ts") && !name.endsWith(".test.ts");

const HEADER = `// GENERATED — do not edit.
// Mirror of {src}, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run \`bun run sync:edge-sticker\`.
`;

// `withHeader` is on for the source tree (the header is what the mirror is
// expected to carry) and off when reading the mirror back, so comparing the
// two compares like with like.
export function collect(dir, base = dir, out = new Map(), withHeader = true) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (SKIP_DIRS.has(entry)) continue;
      collect(full, base, out, withHeader);
      continue;
    }
    if (!isCopyable(entry)) continue;
    const rel = relative(base, full).split("\\").join("/");
    const body = readFileSync(full, "utf8");
    out.set(rel, withHeader ? HEADER.replace("{src}", `src/lib/factorySticker/${rel}`) + body : body);
  }
  return out;
}

// Lovable uploads every byte outside the function folders with every function
// (edgeLibSync.test.ts), so the mirror carries only what edge code reaches: a
// module that nothing under supabase/functions imports, directly or through
// other mirrored modules, stays in src/ alone and joins the mirror on the first
// sync after an edge file imports it. Type-only imports count as reaching.
const relativeImports = (body) => ts.preProcessFile(body, true, true).importedFiles
  .map((f) => f.fileName)
  .filter((spec) => spec.startsWith("."));

function edgeSources(dir = FUNCTIONS_DIR, out = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (full === TARGET_DIR) continue;
    if (entry.isDirectory()) edgeSources(full, out);
    else if (entry.name.endsWith(".ts")) out.set(full, readFileSync(full, "utf8"));
  }
  return out;
}

function reachedFromEdge(candidates) {
  const sources = edgeSources();
  // The function-local copies are written after the mirror, so a stale one on
  // disk must not decide what the mirror carries.
  for (const [dest, body] of collectFunctionLocal()) sources.set(join(FUNCTIONS_DIR, dest), body);
  const reached = new Set();
  const queue = [...sources];
  while (queue.length) {
    const [file, body] = queue.pop();
    for (const spec of relativeImports(body)) {
      const key = relative(TARGET_DIR, resolve(dirname(file), spec)).split(sep).join("/");
      if (reached.has(key) || !candidates.has(key)) continue;
      reached.add(key);
      queue.push([join(TARGET_DIR, key), candidates.get(key)]);
    }
  }
  return reached;
}

/** Every file the mirror should contain: whatever edge code reaches of the engine, the truth layer, shared document primitives, the Vehicle File read model, the market engine, the intelligence layer, and the closure the customer Passport page view runs. */
export function collectAll() {
  const out = collect(SOURCE_DIR);
  const truth = collect(TRUTH_SOURCE_DIR, TRUTH_SOURCE_DIR, new Map(), false);
  for (const [rel, body] of truth) {
    const key = TRUTH_PREFIX + rel;
    out.set(key, HEADER.replace("{src}", `src/lib/vehicleTruth/${rel}`) + rewriteEngineImports(body));
  }
  const documents = collect(DOCUMENTS_SOURCE_DIR, DOCUMENTS_SOURCE_DIR, new Map(), false);
  for (const [rel, body] of documents) {
    const key = DOCUMENTS_PREFIX + rel;
    out.set(key, HEADER.replace("{src}", `src/lib/documents/${rel}`) + body);
  }
  const market = collect(MARKET_SOURCE_DIR, MARKET_SOURCE_DIR, new Map(), false);
  for (const [rel, body] of market) {
    out.set(MARKET_PREFIX + rel, HEADER.replace("{src}", `src/lib/market/${rel}`) + rewriteEngineImports(body));
  }
  const vehicleFile = collect(VEHICLE_FILE_SOURCE_DIR, VEHICLE_FILE_SOURCE_DIR, new Map(), false);
  for (const [rel, body] of vehicleFile) {
    const key = VEHICLE_FILE_PREFIX + rel;
    out.set(key, HEADER.replace("{src}", `src/lib/vehicleFile/${rel}`) + rewriteEngineImports(body));
  }
  const intelligence = collect(INTELLIGENCE_SOURCE_DIR, INTELLIGENCE_SOURCE_DIR, new Map(), false);
  for (const [rel, body] of intelligence) {
    if (rel in FUNCTION_LOCAL_INTELLIGENCE) continue;
    out.set(INTELLIGENCE_PREFIX + rel, HEADER.replace("{src}", `src/lib/intelligence/${rel}`) + body);
  }
  for (const name of WARRANTY_FILES) {
    const body = readFileSync(join(root, "src/lib/warranty", name), "utf8");
    out.set(WARRANTY_PREFIX + name, HEADER.replace("{src}", `src/lib/warranty/${name}`) + body);
  }
  collectPageView(out);
  const reached = reachedFromEdge(out);
  for (const rel of [...out.keys()]) if (!reached.has(rel)) out.delete(rel);
  for (const [rel, body] of out) out.set(rel, stripComments(rel, body));
  return out;
}

// Lovable's deploy counts every file under supabase/functions/_shared toward each
// function's ~4.5 MB upload limit, so the generated mirror ships without the
// source's comments: the source in src/ keeps them, and only the header stays.
const HEADER_END = "source file and run `bun run sync:edge-sticker`.\n";
const printer = ts.createPrinter({ removeComments: true });
function stripComments(rel, body) {
  const cut = body.indexOf(HEADER_END);
  const head = cut >= 0 ? body.slice(0, cut + HEADER_END.length) : "";
  const code = cut >= 0 ? body.slice(cut + HEADER_END.length) : body;
  const sf = ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  return head + printer.printFile(sf);
}

/** Function-local copies, keyed by path under supabase/functions/. */
export function collectFunctionLocal() {
  const out = new Map();
  for (const [rel, dest] of Object.entries(FUNCTION_LOCAL_INTELLIGENCE)) {
    const from = join(TARGET_DIR, "intelligence");
    const to = dirname(join(FUNCTIONS_DIR, dest));
    const body = readFileSync(join(INTELLIGENCE_SOURCE_DIR, rel), "utf8").replace(/from "(\.{1,2}\/[^"]+)"/g, (_m, spec) => {
      const target = relative(to, resolve(from, spec)).split(sep).join("/");
      return `from "${target.startsWith(".") ? target : "./" + target}"`;
    });
    out.set(dest, stripComments(dest, HEADER.replace("{src}", `src/lib/intelligence/${rel}`) + body));
  }
  return out;
}

// Each function ships only the engine files its own code reaches, because the
// autospy function sits at the shared upload ceiling (edgeLibSync.test.ts).
function autospyReach(dir, lib) {
  const fnDir = join(FUNCTIONS_DIR, dirname(dir));
  const libImports = (body) => [...body.matchAll(/from\s+"\.\/lib\/([^"]+)"/g)].map((m) => m[1]);
  // Relative imports resolve from the importing file, so nested engine folders
  // (rollout/) pull their own siblings and their parent's files.
  const siblings = (body, from = "") => [...body.matchAll(/from\s+"(\.{1,2}\/[^"]+)"/g)]
    .map((m) => posix.normalize(posix.join(posix.dirname(from), m[1])))
    .filter((r) => !r.startsWith(".."));
  const queue = existsSync(fnDir)
    ? readdirSync(fnDir).filter((n) => n.endsWith(".ts")).flatMap((n) => libImports(readFileSync(join(fnDir, n), "utf8")))
    : [];
  if (AUTOSPY_AUTHENTICATED_DIRS.includes(dir)) queue.push(...libImports(autospyContext()));
  const reached = new Set();
  while (queue.length) {
    const rel = queue.pop();
    if (reached.has(rel) || !lib.has(rel)) continue;
    reached.add(rel);
    queue.push(...siblings(lib.get(rel), rel));
  }
  return reached;
}

export function collectAutospyLocal() {
  const out = new Map();
  const lib = collect(AUTOSPY_SOURCE_DIR, AUTOSPY_SOURCE_DIR, new Map(), false);
  const reach = new Map(AUTOSPY_LOCAL_DIRS.map((dir) => [dir, autospyReach(dir, lib)]));
  for (const [rel, body] of lib) {
    // V2 routes remain default off. Runtime integration must explicitly select
    // each function's required closure instead of shipping unused candidates.
    if (/V2\.ts$/.test(rel)) {
      // Only the dependency closure reached by each default-off Chevrolet
      // reader is eligible for that function. No optimizer or write
      // module is pulled in simply because it exists in src.
      for (const dir of AUTOSPY_AUTHENTICATED_DIRS) {
        if (reach.get(dir).has(rel)) {
          const dest = dir + rel;
          out.set(dest, stripComments(dest, HEADER.replace("{src}", `src/lib/autospy/${rel}`) + body));
        }
      }
      // Explicit dependency closure for the guarded collection route only.
      // Keep these local to jobs; no new shared bytes or staff API modules.
      if (new Set(["batchInventoryV2.ts","collectV2.ts","collectionInvocationV2.ts","collectionPersistenceV2.ts","intelligenceV2.ts","morningReportPublicationV2.ts","persistenceV2.ts","runtimeCollectionV2.ts","scopedCollectionV2.ts","sponsorScopeV2.ts"]).has(rel)) {
        const dest = "autospy-jobs/lib/" + rel;
        out.set(dest, HEADER.replace("{src}", "src/lib/autospy/" + rel) + body);
      }
      continue;
    }
    for (const dir of AUTOSPY_LOCAL_DIRS) {
      if (!reach.get(dir).has(rel)) continue;
      const dest = dir + rel;
      out.set(dest, stripComments(dest, HEADER.replace("{src}", `src/lib/autospy/${rel}`) + body));
    }
  }
  for (const context of AUTOSPY_READ_CONTEXTS) {
    out.set(context, stripComments(context,
      HEADER.replace("{src}", "supabase/functions/autospy/context.ts") + autospyContext()));
  }
  return out;
}

export function readAutospyLocal() {
  const out = new Map();
  for (const local of AUTOSPY_LOCAL_DIRS) {
    const dir = join(FUNCTIONS_DIR, local);
    if (!existsSync(dir)) continue;
    const walk = (sub) => {
      for (const e of readdirSync(join(dir, sub), { withFileTypes: true })) {
        if (e.isDirectory()) walk(sub + e.name + "/");
        else out.set(local + sub + e.name, readFileSync(join(dir, sub, e.name), "utf8"));
      }
    };
    walk("");
  }
  for (const context of AUTOSPY_READ_CONTEXTS) {
    const contextPath = join(FUNCTIONS_DIR, context);
    if (existsSync(contextPath)) out.set(context, readFileSync(contextPath, "utf8"));
  }
  return out;
}

export function readFunctionLocal() {
  const out = new Map();
  for (const dest of Object.values(FUNCTION_LOCAL_INTELLIGENCE)) {
    const file = join(FUNCTIONS_DIR, dest);
    if (existsSync(file)) out.set(dest, readFileSync(file, "utf8"));
  }
  return out;
}

export function readMirror() {
  const out = new Map();
  try {
    collect(TARGET_DIR, TARGET_DIR, out, false);
  } catch {
    // A missing mirror is simply an empty one; the caller reports the diff.
  }
  return out;
}

function main() {
  const source = collectAll();
  rmSync(TARGET_DIR, { recursive: true, force: true });
  for (const [rel, body] of source) {
    const dest = join(TARGET_DIR, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
  }
  for (const [dest, body] of collectFunctionLocal()) writeFileSync(join(FUNCTIONS_DIR, dest), body);
  for (const local of AUTOSPY_LOCAL_DIRS) {
    rmSync(join(FUNCTIONS_DIR, local), { recursive: true, force: true });
    mkdirSync(join(FUNCTIONS_DIR, local), { recursive: true });
  }
  for (const [dest, body] of collectAutospyLocal()) {
    mkdirSync(dirname(join(FUNCTIONS_DIR, dest)), { recursive: true });
    writeFileSync(join(FUNCTIONS_DIR, dest), body);
  }
  console.log(`synced ${source.size} files -> ${relative(root, TARGET_DIR)}`);
}

if (process.argv[1] && process.argv[1].endsWith("sync-edge-sticker-lib.mjs")) main();
