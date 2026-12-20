// Clean-start background generation manifest for INFINITI, Nissan, Hyundai and
// Volkswagen. Read-only planner: it authorizes, dispatches and writes nothing.
// The base is planCleanStart's 24 background version slots and 88 native
// coverage entries, unchanged. Expansions (placement-specific masters, further
// device profiles, geographic seasons) are listed but stay held unless an
// independent approval record names exactly that expansion.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {planCleanStart} from "./clean-start-coverage-plan.mjs";

const here = (p) => new URL(p, import.meta.url);
const canonical = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);
const sha256 = (v) => createHash("sha256").update(canonical(v)).digest("hex");
export const OEMS = ["infiniti", "nissan", "hyundai", "volkswagen"];

// The six background families and the base slot each one is.
export const FAMILIES = [
  {id: "marketpass-angled-dusk", destination: "marketpass", version: "cinematic", lighting: "cinematic-dusk", building: "angled", placements: {centered: "MP-01", right: "MP-02"}},
  {id: "marketpass-angled-daylight", destination: "marketpass", version: "daylight", lighting: "daylight", building: "angled", placements: {centered: "MP-03", right: "MP-04"}},
  {id: "inventory-straight-on-daylight", destination: "inventory", version: "straight-on", lighting: "daylight", building: "straight-on", placements: {signature: "RI-01", sport: "RI-02"}},
  {id: "inventory-angled-daylight", destination: "inventory", version: "angled", lighting: "daylight", building: "angled", placements: {signature: "RI-03", sport: "RI-04"}},
  {id: "customer-room-premium-daylight", destination: "customer-room", version: "premium-hero-v1", lighting: "daylight", building: "angled", placements: {}},
  {id: "customer-room-premium-dusk", destination: "customer-room", version: "premium-hero-v2", lighting: "cinematic-dusk", building: "angled", placements: {}},
];
const CONSTRAINTS = ["oem-specific-facade", "no-dealer-name-or-signage", "no-historical-artwork", "native-canvas-no-crop-or-stretch", "new-program-provenance", "independent-approval"];
const SEASONS = ["winter", "spring", "summer", "autumn"];
const FORBIDDEN_KEYS = /dealer|store|rooftop|signage_text|tenant/i;

export function loadSources() {
  const contract = JSON.parse(readFileSync(here("./composition-contract-v1.json"), "utf8"));
  const native = JSON.parse(readFileSync(here("./native-screen-profiles-r2.pinned.json"), "utf8"));
  return {contract, native};
}

// approvals: [{expansion: "placement"|"device-profile"|"season", oem, family, value, approved_by, evidence_sha256, approved_on}]
function approvalIndex(approvals) {
  const idx = new Map();
  for (const [i, a] of approvals.entries()) {
    for (const k of Object.keys(a)) if (FORBIDDEN_KEYS.test(k)) throw Error(`approval ${i}: dealer-specific field ${k} is not allowed in a master manifest`);
    if (!["placement", "device-profile", "season"].includes(a.expansion) || !OEMS.includes(a.oem) || !FAMILIES.some((f) => f.id === a.family)
      || typeof a.value !== "string" || !/^[a-f0-9]{64}$/.test(a.evidence_sha256 ?? "") || !/^[A-Za-z0-9._@-]{2,80}$/.test(a.approved_by ?? "")
      || !/^\d{4}-\d{2}-\d{2}$/.test(a.approved_on ?? "")) throw Error(`approval ${i}: invalid`);
    if (a.family.startsWith("customer-room")) throw Error(`approval ${i}: Customer Room expansions need the separate Customer Room approval`);
    idx.set([a.expansion, a.oem, a.family, a.value].join("|"), a);
  }
  return idx;
}

export function buildBackgroundManifest({contract, native}, approvals = []) {
  const plan = planCleanStart(contract, native);
  if (plan.backgroundVersionSlots !== 24 || plan.planningRows !== 88) throw Error("base coverage changed: expected 24 slots and 88 entries");
  const idx = approvalIndex(approvals);
  const fam = new Map(FAMILIES.map((f) => [`${f.destination}|${f.version}`, f]));
  const nativeById = new Map(native.profiles.map((p) => [p.id, p]));
  const base = plan.rows.map((r) => {
    const f = fam.get(`${r.destination}|${r.version}`);
    if (!f) throw Error("row outside the six families: " + r.id);
    return {id: r.id, kind: "base", oem: r.oem, family: f.id, destination: r.destination, lighting: f.lighting, building: f.building,
      placement: "shared", compositions: r.compositionVariants, deviceProfile: r.deviceProfile, width: r.width, height: r.height,
      season: "master", constraints: CONSTRAINTS, status: r.destination === "customer-room" ? "held:customer-room-design-pending" : "held:generation-not-authorized",
      generationAuthorized: false};
  });
  const slots = [...new Set(base.map((r) => `${r.oem}|${r.family}`))];
  if (slots.length !== 24) throw Error("expected 24 OEM background version slots");

  const expansions = [];
  const pushExp = (r, expansion, value, extra) => {
    const a = idx.get([expansion, r.oem, r.family, value].join("|"));
    expansions.push({...r, ...extra, id: `${r.id}#${expansion}:${value}`, kind: "expansion", expansion,
      status: r.destination === "customer-room" ? "held:customer-room-design-pending"
        : a ? "approved-for-planning" : `held:${expansion}-approval-required`,
      approval: a ? {approved_by: a.approved_by, approved_on: a.approved_on, evidence_sha256: a.evidence_sha256} : null,
      generationAuthorized: false});
  };
  for (const r of base) {
    const f = FAMILIES.find((x) => x.id === r.family);
    for (const [placement, code] of Object.entries(f.placements)) pushExp(r, "placement", placement, {placement, compositions: [code]});
    for (const season of SEASONS) pushExp(r, "season", season, {season});
  }
  // Further device profiles: native profiles of the destination's family that the base excludes.
  for (const oem of OEMS) for (const f of FAMILIES) {
    const exclude = plan.excludedInitialProfiles.filter((id) => {
      const p = nativeById.get(id);
      return f.destination === "customer-room" ? p.family === "customer-room-signature"
        : f.destination === "inventory" ? p.family === `inventory-oem-${oem === "hyundai" ? "signature" : "classic"}` : p.family === "marketpass-signature";
    });
    for (const id of exclude) {
      const p = nativeById.get(id);
      const seed = base.find((r) => r.oem === oem && r.family === f.id);
      pushExp({...seed, id: [oem, f.destination, f.version, id].join("/"), deviceProfile: id, width: p.width, height: p.height}, "device-profile", id, {});
    }
  }
  base.sort((a, b) => a.id.localeCompare(b.id));
  expansions.sort((a, b) => a.id.localeCompare(b.id));
  const body = {schema: "mp-background-generation-manifest-v1", sourceRevisions: plan.sourceRevisions, oems: OEMS, families: FAMILIES.map((f) => f.id),
    backgroundVersionSlots: slots.length, baseEntries: base.length, base, expansions,
    expansionSummary: Object.fromEntries(["placement", "season", "device-profile"].map((e) => [e, {
      total: expansions.filter((x) => x.expansion === e).length,
      approvedForPlanning: expansions.filter((x) => x.expansion === e && x.status === "approved-for-planning").length}])),
    holds: plan.holds, generationAuthorized: false, publicationAuthorized: false, paidDispatch: false, historicalArtworkEligible: false};
  return {...body, manifestSha256: sha256(body)};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ap = process.argv.find((a) => a.startsWith("--approvals="));
  const m = buildBackgroundManifest(loadSources(), ap ? JSON.parse(readFileSync(ap.slice(12), "utf8")) : []);
  const {base, expansions, ...summary} = m;
  process.stdout.write(JSON.stringify(process.argv.includes("--full") ? m : summary, null, 2) + "\n");
}
