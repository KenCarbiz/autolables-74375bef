// VerifiedHeroConfiguration: the factory configuration of one listed vehicle,
// derived from the saved NeoVIN response its build sheet names. Contract and
// field sources: marketpass-2027/exact-match/autolabels/CONTRACT.md.
// Pure; the caller does the reads.

import { extractNeovin, neovinBody, NEOVIN_PARSER_ID, NEOVIN_PARSER_VERSION } from "../_shared/neovinExtract.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" ? v.trim() || null : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
const up = (v: unknown): string | null => str(v)?.toUpperCase().replace(/\s+/g, " ") ?? null;

export const HERO_CONFIG_SCHEMA = "autolabels.verified-hero-configuration/2";

// Catalog trim and drivetrain per 2027 INFINITI version code, from the hero
// catalog's single-code rows (AutoFilm hero_catalog.ts revision 4c7bb4322d506f77).
// Used only to cross-check a proven version code, never to infer one.
export const CATALOG_VERSION_CODES: Record<string, Record<string, { trim: string; drivetrain: string }>> = {
  "2027|INFINITI|QX60": {
    "84617": { trim: "AUTOGRAPH", drivetrain: "AWD" }, "84217": { trim: "LUXE", drivetrain: "AWD" },
    "84317": { trim: "LUXE", drivetrain: "FWD" }, "84417": { trim: "SPORT", drivetrain: "AWD" },
  },
  "2027|INFINITI|QX65": {
    "85017": { trim: "LUXE", drivetrain: "AWD" }, "85117": { trim: "SPORT", drivetrain: "AWD" },
    "85217": { trim: "AUTOGRAPH", drivetrain: "AWD" },
  },
  "2027|INFINITI|QX80": {
    "83617": { trim: "AUTOGRAPH", drivetrain: "4WD" }, "86617": { trim: "AUTOGRAPH", drivetrain: "4WD" },
    "83317": { trim: "LUXE", drivetrain: "2WD" }, "86317": { trim: "LUXE", drivetrain: "2WD" },
    "83217": { trim: "LUXE", drivetrain: "4WD" }, "86217": { trim: "LUXE", drivetrain: "4WD" },
    "83117": { trim: "PURE", drivetrain: "2WD" }, "86117": { trim: "PURE", drivetrain: "2WD" },
    "83017": { trim: "PURE", drivetrain: "4WD" }, "86017": { trim: "PURE", drivetrain: "4WD" },
    "83417": { trim: "SPORT", drivetrain: "4WD" }, "86417": { trim: "SPORT", drivetrain: "4WD" },
  },
};

/** Keys are "option:<code>", "paint:<code>" or "version:<code>"; values the catalog code. */
export interface ReviewedCodeMap { roof?: Record<string, string>; wheel?: Record<string, string>; appearance?: Record<string, string> }
export interface ReviewedRules {
  revision: string;
  /** The provider field proven to carry the catalog version code; null until proven. */
  versionCodeField: string | null;
  /** Per "year|MAKE|MODEL"; a model with no entry has no reviewed mapping. */
  codeMaps: Record<string, ReviewedCodeMap>;
  /** Per "year|MAKE|MODEL": reviewed appearance evidence. Absent: every appearance identity is unverified. */
  appearance?: Record<string, ReviewedAppearance>;
}

export type InteriorVisibility = "not-material" | "material" | "unknown";
export interface ReviewedAppearance {
  /** The approved camera/lighting profile the exterior identity is computed for, and its interior-visibility review. */
  exteriorProfile?: { profileId: string; approvalRef: string; interiorVisibility: InteriorVisibility };
  /** Keyed "interior:<provider interior code>": the reviewed colour, material, seating and dashboard it stands for. */
  interior?: Record<string, { color: string; material: string; seating: string; dashboard: string; approvalRef: string }>;
}

// No saved response proves a version, roof, wheel or appearance source, so
// production ships with none and verification fails closed.
export const PRODUCTION_RULES: ReviewedRules = { revision: "reviewed-0", versionCodeField: null, codeMaps: {} };

export const heroConfigRevision = (rules: ReviewedRules = PRODUCTION_RULES): string =>
  `hero-4;${NEOVIN_PARSER_ID}-${NEOVIN_PARSER_VERSION};${rules.revision}`;

const DRIVE: Record<string, string> = {
  "AWD": "AWD", "ALL WHEEL DRIVE": "AWD", "ALL-WHEEL DRIVE": "AWD",
  "4WD": "4WD", "4X4": "4WD", "FOUR WHEEL DRIVE": "4WD", "FOUR-WHEEL DRIVE": "4WD", "4-WHEEL DRIVE": "4WD",
  "FWD": "FWD", "FRONT WHEEL DRIVE": "FWD", "FRONT-WHEEL DRIVE": "FWD",
  "RWD": "RWD", "REAR WHEEL DRIVE": "RWD", "REAR-WHEEL DRIVE": "RWD", "2WD": "2WD",
};
const driveOf = (v: unknown): string | null => { const u = up(v); return u ? DRIVE[u] ?? null : null; };

export type FieldStatus = "verified" | "missing" | "unproven_source" | "unrecognized" | "conflict" | "not_applicable";
export interface FieldEvidence { status: FieldStatus; source: string | null }
export interface ConflictDetail { field: string; values: string[]; sources: string[] }

// Exterior-first appearance policy (Ken, 10 Dec 2026; AL marketpass/media-governance-20261210
// EXTERIOR-APPEARANCE-POLICY.md): three identities, each domain-separated and versioned so a
// hash of one can never be read as another. None is the AutoFilm exact_configuration_sha.
export const APPEARANCE_IDENTITY_VERSION = 1;
export const IDENTITY_DOMAINS = {
  fullConfiguration: "autolabels.full-configuration",
  exteriorAppearance: "autolabels.exterior-appearance",
  interiorAppearance: "autolabels.interior-appearance",
} as const;
export type IdentityKind = keyof typeof IDENTITY_DOMAINS;

export interface AppearanceIdentity {
  domain: string;
  version: number;
  sha: string | null;
  status: "verified" | "unverified";
  /** rulesRevision|sourceSnapshotId: the evidence revision this identity was computed from. */
  sourceRevision: string;
  evidence: string[];
  profileId: string | null;
  approvalRef: string | null;
  blockers: string[];
}

const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v ?? null);

/** SHA-256 over "<domain>/v<version>" NUL canonical JSON: the prefix keeps the three identities (and any future version) apart. */
export async function appearanceIdentitySha(kind: IdentityKind, material: unknown, version = APPEARANCE_IDENTITY_VERSION): Promise<string> {
  const text = `${IDENTITY_DOMAINS[kind]}/v${version}\u0000${canonical(material)}`;
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface VerifiedHeroConfiguration {
  schemaVersion: string;
  vin: string;
  inventoryInstanceId: string | null;
  detailVersion: string;
  condition: "new" | "used" | "cpo" | null;
  modelYear: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  versionCode: string | null;
  drivetrain: string | null;
  paintCode: string | null;
  roofCode: string | null;
  wheelCode: string | null;
  appearanceCodes: string[] | null;
  configurationVerified: boolean;
  conflicts: string[];
  identities: Record<IdentityKind, AppearanceIdentity>;
  evidence: {
    binding: {
      tenantId: string; storeId: string | null; inventoryInstanceId: string | null; vin: string;
      sourceSnapshotId: string | null; payloadHash: string | null; requestTier: string | null;
      captureStatus: string | null; fetchedAt: string | null; parser: string; parserVersion: number | null;
      rulesRevision: string; truthSnapshotVersion: number | null;
    };
    coverage: { basis: string | null; partial: boolean | null; generic: boolean | null };
    fields: Record<string, FieldEvidence>;
    conflictDetails: ConflictDetail[];
    blockers: string[];
  };
}

export interface HeroConfigInput {
  tenantId: string;
  vin: string;
  listing: Obj;
  file: Obj | null;
  /** neovin_snapshots row named by build_sheet.source_snapshot.id, read tenant+VIN scoped. */
  snapshot: Obj | null;
  truth: { has_unresolved_conflicts?: unknown; snapshot_version?: unknown } | null;
  /** A failed authoritative read is not evidence of an absent conflict or file. */
  identityReadFailed?: boolean;
  /** The response's detail_version. */
  detailVersion: string;
  rules?: ReviewedRules;
}

const CONFIG_FIELDS = ["modelYear", "make", "model", "trim", "versionCode", "drivetrain", "paintCode", "roofCode", "wheelCode", "appearanceCodes"] as const;
// Gaps that leave the installed list unproven as complete.
const INCOMPLETE_GAPS = ["installed_code_without_detail", "installed_item_conflict", "provider_record_partial", "provider_record_from_listing", "generic_trim_match"];

async function sha(material: unknown): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(material)));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export async function deriveHeroConfiguration(input: HeroConfigInput): Promise<VerifiedHeroConfiguration> {
  const rules = input.rules ?? PRODUCTION_RULES;
  const vin = input.vin.toUpperCase();
  const L = input.listing;
  const mc = isObj(L.mc_attributes) ? L.mc_attributes : {};
  const sheet = isObj(mc.build_sheet) ? mc.build_sheet : null;
  const ss = sheet && isObj(sheet.source_snapshot) ? sheet.source_snapshot : null;
  const blockers: string[] = [];
  const fields: Record<string, FieldEvidence> = {};
  const details: ConflictDetail[] = [];
  const conflict = (field: string, values: (string | null)[], sources: string[]) => {
    details.push({ field, values: values.map((v) => v ?? "absent"), sources });
    fields[field] = { status: "conflict", source: fields[field]?.source ?? null };
  };

  const cond = str(L.condition)?.toLowerCase();
  const condition = cond === "new" || cond === "used" || cond === "cpo" ? cond : null;
  if (condition !== "new") blockers.push(condition ? "condition_not_new" : "condition_unknown");
  if (L.archived_at != null || !["published", "active"].includes(String(L.status ?? ""))) blockers.push("listing_not_live");
  if (str(L.vin)?.toUpperCase() !== vin) blockers.push("listing_vin_mismatch");
  if (!input.tenantId.trim() || L.tenant_id !== input.tenantId) blockers.push("listing_tenant_mismatch");
  if (!str(L.id)) blockers.push("inventory_instance_missing");
  if (!(str(L.owning_store_id) ?? str(L.store_id))) blockers.push("owning_store_missing");
  if (input.identityReadFailed === true) blockers.push("identity_read_failed");

  // Binding: sheet -> saved response -> current parser.
  const pv = Number(sheet?.parser_version);
  if (!sheet) blockers.push("build_sheet_absent");
  else {
    if (sheet.parser_version == null || pv !== NEOVIN_PARSER_VERSION) blockers.push("parser_revision_stale");
    if (sheet.generic === true) blockers.push("generic_build");
    if ((sheet.request_tier ?? ss?.request_tier) !== "neovin_strict" ||
      (ss?.request_tier != null && ss.request_tier !== "neovin_strict")) blockers.push("request_tier_not_strict");
  }
  if (!ss?.id) blockers.push("source_snapshot_unnamed");
  else if (ss.capture_status !== "stored" && ss.capture_status !== "deduplicated") blockers.push("source_capture_unconfirmed");
  const snap = input.snapshot;
  let payload: unknown = null;
  if (ss?.id) {
    if (!snap) blockers.push("source_snapshot_unreadable");
    else if (snap.id !== ss.id || snap.tenant_id !== input.tenantId
      || str(snap.vin)?.toUpperCase() !== vin || !ss.payload_hash || snap.payload_hash !== ss.payload_hash) {
      blockers.push("source_snapshot_mismatch");
    } else payload = snap.payload;
  }
  const body = payload ? neovinBody(payload) : null;
  const c = body ? extractNeovin(payload) : null;
  if (body && str(body.vin)?.toUpperCase() !== vin) { blockers.push("payload_vin_mismatch"); }
  if (c?.generic) blockers.push("generic_build");
  if (c?.coverage.partial) blockers.push("provider_record_partial");
  if (c?.coverage.basis === "listing") blockers.push("provider_record_from_listing");

  const bindingInvalid = ["payload_vin_mismatch", "listing_vin_mismatch", "listing_tenant_mismatch", "inventory_instance_missing", "owning_store_missing", "identity_read_failed"];
  const usable = !!c && !bindingInvalid.some((b) => blockers.includes(b)) && condition === "new";
  const src = (k: string) => `neovin_snapshot.${k}`;
  const out = { modelYear: null as number | null, make: null as string | null, model: null as string | null, trim: null as string | null,
    versionCode: null as string | null, drivetrain: null as string | null, paintCode: null as string | null,
    roofCode: null as string | null, wheelCode: null as string | null, appearanceCodes: null as string[] | null };

  if (!usable) {
    for (const f of CONFIG_FIELDS) fields[f] = { status: condition && condition !== "new" ? "not_applicable" : "missing", source: null };
  } else {
    const b = body!;
    const file = input.file ?? {};
    const yr = Number(str(b.year));
    out.modelYear = Number.isInteger(yr) && yr > 1980 ? yr : null;
    out.make = up(b.make);
    out.model = up(b.model);
    out.trim = up(b.trim);
    for (const [f, k, listed] of [["modelYear", "year", file.year], ["make", "make", file.make], ["model", "model", file.model], ["trim", "trim", file.trim]] as const) {
      const v = f === "modelYear" ? (out.modelYear === null ? null : String(out.modelYear)) : out[f as "make"];
      fields[f] = { status: v ? "verified" : "missing", source: src(k) };
      const l = up(listed);
      if (v && l && l !== v) conflict(f, [v, l], [src(k), `vehicle_files.${k}`]);
    }

    const drive = driveOf(b.drivetrain);
    out.drivetrain = drive;
    fields.drivetrain = { status: drive ? "verified" : str(b.drivetrain) ? "unrecognized" : "missing", source: src("drivetrain") };
    const df = isObj(mc.decoded_facts) ? mc.decoded_facts : null;
    const dfDrive = driveOf(df?.drivetrain);
    if (drive && dfDrive && dfDrive !== drive) conflict("drivetrain", [drive, dfDrive], [src("drivetrain"), "mc_attributes.decoded_facts.drivetrain"]);
    if (isObj(mc.field_conflicts) && mc.field_conflicts.drivetrain) conflict("drivetrain", [drive, up((mc.field_conflicts.drivetrain as Obj).feed)], [src("drivetrain"), "mc_attributes.field_conflicts.drivetrain"]);
    const vTok = /\b(AWD|4WD|FWD|RWD|2WD)\b/.exec(up(b.version) ?? "")?.[1] ?? null;
    if (drive && vTok && vTok !== drive) conflict("drivetrain", [drive, vTok], [src("drivetrain"), src("version")]);

    const ymmKey = `${out.modelYear}|${out.make}|${out.model}`;
    const catalog = CATALOG_VERSION_CODES[ymmKey] ?? null;
    if (!rules.versionCodeField) fields.versionCode = { status: "unproven_source", source: null };
    else {
      const vc = str(b[rules.versionCodeField]);
      fields.versionCode = { status: vc ? "verified" : "missing", source: src(rules.versionCodeField) };
      if (vc && !catalog?.[vc]) fields.versionCode = { status: "unrecognized", source: src(rules.versionCodeField) };
      else if (vc) {
        out.versionCode = vc;
        const cat = catalog![vc];
        if (out.trim && cat.trim !== out.trim) conflict("versionCode", [vc, out.trim], [src(rules.versionCodeField), src("trim")]);
        if (drive && cat.drivetrain !== drive) conflict("versionCode", [vc, drive], [src(rules.versionCodeField), src("drivetrain")]);
      }
    }

    // Installed = in the options_packages list or verified true; never verified false, never available-only.
    const installed = c!.installed.filter((i) => i.code && i.verified !== false && (i.in_options_packages || i.verified === true));
    // Paint needs the canonical exterior code AND an installed factory paint row with that code.
    // The provider's exterior_color.confidence is never evidence on its own (Ken, 10 Dec 2026).
    const extCode = up(c!.colors.exterior?.code);
    const paintItems = c!.installed.filter((i) => i.kind === "paint" && i.code && i.verified !== false);
    const installedPaint = installed.filter((i) => i.kind === "paint");
    fields.paintCode = { status: "missing", source: src("exterior_color.code") };
    if (extCode) {
      const other = paintItems.find((i) => up(i.code) !== extCode);
      const proof = installedPaint.find((i) => up(i.code) === extCode);
      if (other) conflict("paintCode", [extCode, up(other.code)], [src("exterior_color.code"), other.sources[0]]);
      else if (proof) { out.paintCode = extCode; fields.paintCode = { status: "verified", source: `${src("exterior_color.code")}+installed_paint` }; }
    }

    const map = rules.codeMaps[ymmKey] ?? null;
    const keys = [
      ...installed.map((i) => `option:${up(i.code)}`),
      ...(out.paintCode && fields.paintCode.status === "verified" ? [`paint:${out.paintCode}`] : []),
      ...(out.versionCode && fields.versionCode.status === "verified" ? [`version:${out.versionCode}`] : []),
    ];
    const conflictedCodes = new Set(c!.installed.filter((i) => i.conflicts.length && i.code).map((i) => `option:${up(i.code)}`));
    // Mapped rows outside the installed proof: verified false conflicts, unproven leaves the field null.
    const excluded = (m: Record<string, string>) => c!.installed.filter((i) => i.code && !installed.includes(i) && m[`option:${up(i.code)}`]);
    const unverifiedMapped = (m: Record<string, string>) => excluded(m).some((i) => i.verified === false);
    const complete = typeof b.options_packages === "string" && !c!.completeness.gaps.some((g) => INCOMPLETE_GAPS.includes(g));

    for (const f of ["roofCode", "wheelCode"] as const) {
      const m = map?.[f === "roofCode" ? "roof" : "wheel"];
      if (!m) { fields[f] = { status: "unproven_source", source: null }; continue; }
      const hits = keys.filter((k) => m[k]);
      const vals = [...new Set(hits.map((k) => m[k]))];
      fields[f] = { status: "missing", source: hits.length ? `reviewed_map.${hits.join("+")}` : "reviewed_map" };
      if (vals.length > 1) conflict(f, vals, hits);
      else if (hits.some((k) => conflictedCodes.has(k)) || unverifiedMapped(m)) conflict(f, vals, hits);
      else if (excluded(m).length) continue;
      else if (vals.length === 1) { out[f] = vals[0]; fields[f] = { status: "verified", source: `reviewed_map.${hits.join("+")}` }; }
    }

    const am = map?.appearance;
    if (!am) fields.appearanceCodes = { status: "unproven_source", source: null };
    else {
      const hits = keys.filter((k) => am[k]);
      const vals = [...new Set(hits.map((k) => am[k]))].sort();
      fields.appearanceCodes = { status: "missing", source: "reviewed_map" };
      if (hits.some((k) => conflictedCodes.has(k)) || unverifiedMapped(am)) conflict("appearanceCodes", vals, hits);
      else if (excluded(am).length) {  }
      // A known option is not proof of the complete appearance: missing or
      // conflicting installed detail can hide another visible option. Price
      // gaps alone do not invalidate established equipment identity.
      else if (!complete) blockers.push("appearance_installed_list_incomplete");
      else if (vals.length) { out.appearanceCodes = vals; fields.appearanceCodes = { status: "verified", source: `reviewed_map.${hits.join("+")}` }; }
      else { out.appearanceCodes = []; fields.appearanceCodes = { status: "verified", source: "reviewed_map.none_installed" }; }
    }
  }

  if (input.truth?.has_unresolved_conflicts === true) blockers.push("truth_record_has_unresolved_conflicts");
  const conflicts = [...new Set(details.map((d) => d.field))];
  const allVerified = CONFIG_FIELDS.every((f) => fields[f]?.status === "verified");
  const uniqueBlockers = [...new Set(blockers)];
  const configurationVerified = allVerified && conflicts.length === 0 && uniqueBlockers.length === 0;

  const storeId = str(L.owning_store_id) ?? str(L.store_id);
  const tv = Number(input.truth?.snapshot_version);
  const binding = {
    tenantId: input.tenantId, storeId, inventoryInstanceId: str(L.id), vin,
    sourceSnapshotId: str(ss?.id), payloadHash: str(ss?.payload_hash), requestTier: str(sheet?.request_tier ?? ss?.request_tier),
    captureStatus: str(ss?.capture_status), fetchedAt: str(ss?.fetched_at), parser: NEOVIN_PARSER_ID,
    parserVersion: Number.isFinite(pv) && sheet?.parser_version != null ? pv : null,
    rulesRevision: heroConfigRevision(rules), truthSnapshotVersion: Number.isFinite(tv) && input.truth?.snapshot_version != null ? tv : null,
  };
  const identities = await deriveIdentities({ ...out, configurationVerified, ymmKey: `${out.modelYear}|${out.make}|${out.model}`, fields,
    interiorCode: configurationVerified ? up(c?.colors.interior?.code) : null, rules, sourceRevision: `${binding.rulesRevision}|${binding.sourceSnapshotId ?? "none"}` });
  const idShas = Object.fromEntries(Object.entries(identities).map(([k, v]) => [k, v.sha]));
  const normalized = { condition, ...out, configurationVerified, conflicts, binding, identities: idShas };
  return {
    schemaVersion: HERO_CONFIG_SCHEMA,
    vin,
    inventoryInstanceId: binding.inventoryInstanceId,
    detailVersion: await sha([input.detailVersion, normalized]),
    condition,
    ...out,
    configurationVerified,
    conflicts,
    identities,
    evidence: {
      binding,
      coverage: { basis: c?.coverage.basis ?? null, partial: c ? c.coverage.partial : null, generic: c ? c.generic : null },
      fields,
      conflictDetails: details,
      blockers: uniqueBlockers,
    },
  };
}

/** Folded into detail_version (list and detail alike) so it moves when a hero-config input outside the hashed row fields moves. */
export const heroIdentityMaterial = (row: Obj, file: Obj | null): unknown[] => [
  heroConfigRevision(), file?.year ?? null, file?.make ?? null, file?.model ?? null, file?.trim ?? null,
  row.owning_store_id ?? null, row.store_id ?? null,
];

type IdentityInput = {
  modelYear: number | null; make: string | null; model: string | null; trim: string | null; versionCode: string | null; drivetrain: string | null;
  paintCode: string | null; roofCode: string | null; wheelCode: string | null; appearanceCodes: string[] | null;
  configurationVerified: boolean; ymmKey: string; fields: Record<string, FieldEvidence>; interiorCode: string | null; rules: ReviewedRules; sourceRevision: string;
};

/** Never inferred: an identity is verified only from a verified configuration plus reviewed appearance evidence for that model. Otherwise sha null. */
async function deriveIdentities(i: IdentityInput): Promise<Record<IdentityKind, AppearanceIdentity>> {
  const make = (kind: IdentityKind, o: Partial<AppearanceIdentity>): AppearanceIdentity => ({
    domain: IDENTITY_DOMAINS[kind], version: APPEARANCE_IDENTITY_VERSION, sha: null, status: "unverified", sourceRevision: i.sourceRevision,
    evidence: [], profileId: null, approvalRef: null, blockers: [], ...o,
  });
  const config = { modelYear: i.modelYear, make: i.make, model: i.model, trim: i.trim, versionCode: i.versionCode, drivetrain: i.drivetrain,
    paintCode: i.paintCode, roofCode: i.roofCode, wheelCode: i.wheelCode, appearanceCodes: i.appearanceCodes ? [...i.appearanceCodes].sort() : null };
  const configEvidence = CONFIG_FIELDS.map((f) => i.fields[f]?.source).filter((x): x is string => !!x);
  if (!i.configurationVerified) {
    const b = ["configuration_not_verified"];
    return { fullConfiguration: make("fullConfiguration", { blockers: b }), exteriorAppearance: make("exteriorAppearance", { blockers: b }), interiorAppearance: make("interiorAppearance", { blockers: b }) };
  }
  const review = i.rules.appearance?.[i.ymmKey] ?? null;

  let interior: AppearanceIdentity;
  const entry = i.interiorCode ? review?.interior?.[`interior:${i.interiorCode}`] : undefined;
  if (!review?.interior) interior = make("interiorAppearance", { blockers: ["interior_source_unproven"] });
  else if (!i.interiorCode) interior = make("interiorAppearance", { blockers: ["interior_code_missing"] });
  else if (!entry || ![entry.color, entry.material, entry.seating, entry.dashboard, entry.approvalRef].every((x) => typeof x === "string" && x.trim())) {
    interior = make("interiorAppearance", { blockers: ["interior_code_unreviewed"] });
  } else {
    const material = { modelYear: i.modelYear, make: i.make, model: i.model, trim: i.trim, versionCode: i.versionCode, appearanceCodes: config.appearanceCodes,
      color: up(entry.color), material: up(entry.material), seating: up(entry.seating), dashboard: up(entry.dashboard) };
    interior = make("interiorAppearance", { status: "verified", sha: await appearanceIdentitySha("interiorAppearance", material),
      evidence: [...configEvidence, `reviewed_interior.interior:${i.interiorCode}`], approvalRef: entry.approvalRef });
  }

  const full = interior.status === "verified"
    ? make("fullConfiguration", { status: "verified", sha: await appearanceIdentitySha("fullConfiguration", { ...config, interior: interior.sha }), evidence: configEvidence })
    : make("fullConfiguration", { blockers: ["interior_not_verified"] });

  let exterior: AppearanceIdentity;
  const p = review?.exteriorProfile;
  if (!p || !p.profileId?.trim() || !p.approvalRef?.trim()) exterior = make("exteriorAppearance", { blockers: ["camera_profile_unapproved"] });
  else if (p.interiorVisibility === "not-material") {
    exterior = make("exteriorAppearance", { status: "verified", sha: await appearanceIdentitySha("exteriorAppearance", { ...config, profileId: p.profileId, interior: "not-material" }),
      evidence: configEvidence, profileId: p.profileId, approvalRef: p.approvalRef });
  } else if (p.interiorVisibility === "material" && interior.status === "verified") {
    exterior = make("exteriorAppearance", { status: "verified", sha: await appearanceIdentitySha("exteriorAppearance", { ...config, profileId: p.profileId, interior: interior.sha }),
      evidence: [...configEvidence, ...interior.evidence.slice(-1)], profileId: p.profileId, approvalRef: p.approvalRef });
  } else {
    exterior = make("exteriorAppearance", { profileId: p.profileId, blockers: [p.interiorVisibility === "material" ? "visible_interior_not_verified" : "interior_visibility_unknown"] });
  }
  return { fullConfiguration: full, exteriorAppearance: exterior, interiorAppearance: interior };
}
