#!/usr/bin/env node
// Builds the reviewed evidence manifest for an AutoSpy OEM runtime
// certification (supabase/proposed/autospy_oem_runtime_certification.sql) from
// OEM-issued factory window stickers and licensed, archived decoder responses.
//
//   node scripts/autospy-oem-evidence-manifest.mjs <intake.json>
//
// intake.json (paths relative to it):
//   { "oem": "INFINITI", "decoderRevision": "...", "contractRef": "...",
//     "reviewer": "name", "samples": [ { "vin": "...", "model": "QX60",
//       "stickerFile": "stickers/....pdf", "stickerSource": "oem_original" | "oem_informational_copy",
//       "stickerTrim": "AUTOGRAPH", "stickerPackages": ["..."],
//       "stickerMsrpCents": 6670500, "stickerDestinationCents": 139500,
//       "decoderFile": "decoder/....json", "decoderTrim": "AUTOGRAPH",
//       "decoderPackages": ["..."], "decoderMsrpCents": 6670500,
//       "decoderDestinationCents": 139500 } ] }
// Trim, packages, total MSRP and destination are each compared exactly; an
// optional "scope" list limits which of them gate certification.
//
// It never invents evidence: every file must exist and is hashed byte for byte,
// a sticker must be declared OEM-issued, VINs must carry a valid check
// digit and be distinct. Each sample's decoder packages must equal its own
// sticker's (expected match). Expected mismatches are cross-pairings of two
// real samples whose sticker equipment differs: the comparison must fail. The
// manifest's SHA-256 is what a certification row records; the hash binds the
// row to this file, it does not prove the transcription is right, which is
// the reviewer's job.
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TRANSLIT = { A:1,B:2,C:3,D:4,E:5,F:6,G:7,H:8,J:1,K:2,L:3,M:4,N:5,P:7,R:9,S:2,T:3,U:4,V:5,W:6,X:7,Y:8,Z:9 };
const WEIGHTS = [8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2];
export function vinCheckDigitValid(vin) {
  if (typeof vin !== "string" || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    const v = /\d/.test(c) ? Number(c) : TRANSLIT[c];
    sum += v * WEIGHTS[i];
  }
  const r = sum % 11;
  return vin[8] === (r === 10 ? "X" : String(r));
}

// oem_informational_copy: an INFINITI-issued "Unofficial Copy" of the label,
// accepted by the owner on 2026-12-13; recorded as such, never as an original.
const FIELDS = ["trim", "packages", "msrp", "destination"];
export const STICKER_SOURCES = ["oem_original", "oem_informational_copy"];
const canonPackages = (list) => [...new Set((list ?? []).map((p) => String(p).trim().toUpperCase()).filter(Boolean))].sort();
const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const stable = (v) => Array.isArray(v) ? `[${v.map(stable).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",")}}`
  : JSON.stringify(v);

/** readFile(path) -> Buffer | null. Returns { manifest, sha256 } or throws with every problem listed. */
export function buildManifest(intake, readFile) {
  const problems = [];
  const oem = String(intake?.oem ?? "").trim().toUpperCase();
  if (oem !== "INFINITI") problems.push("oem must be INFINITI");
  for (const k of ["decoderRevision", "contractRef", "reviewer"]) if (!String(intake?.[k] ?? "").trim()) problems.push(`${k} required`);
  // Certified fields. INFINITI (owner decision 2026-12-13): trim, msrp and
  // destination; package differences are still reported but do not gate.
  const scope = Array.isArray(intake?.scope) ? [...new Set(intake.scope)] : FIELDS;
  if (!scope.length || !scope.every((f) => FIELDS.includes(f)) || !scope.includes("trim") || !scope.includes("msrp")) problems.push(`scope must list fields from ${FIELDS.join(", ")} and include trim and msrp`);
  const samples = Array.isArray(intake?.samples) ? intake.samples : [];
  const seen = new Set();
  const rows = [];
  for (const [i, s] of samples.entries()) {
    const tag = `sample ${i + 1}`;
    const vin = String(s?.vin ?? "").trim().toUpperCase();
    if (!vinCheckDigitValid(vin)) problems.push(`${tag}: VIN ${vin || "(missing)"} fails the check digit`);
    if (seen.has(vin)) problems.push(`${tag}: duplicate VIN ${vin}`);
    seen.add(vin);
    if (!STICKER_SOURCES.includes(s?.stickerSource)) problems.push(`${tag}: stickerSource must be ${STICKER_SOURCES.join(" or ")}; AutoLabels-generated or synthetic stickers are not evidence`);
    const sticker = s?.stickerFile ? readFile(s.stickerFile) : null;
    const decoder = s?.decoderFile ? readFile(s.decoderFile) : null;
    if (!sticker) problems.push(`${tag}: sticker file missing`);
    if (!decoder) problems.push(`${tag}: archived decoder response missing`);
    const stickerPackages = canonPackages(s?.stickerPackages), decoderPackages = canonPackages(s?.decoderPackages);
    const cents = (k) => Number.isSafeInteger(s?.[k]) && s[k] > 0 ? s[k] : null;
    for (const k of ["stickerMsrpCents", "stickerDestinationCents", "decoderMsrpCents", "decoderDestinationCents"]) {
      if (cents(k) === null) problems.push(`${tag}: ${k} (positive whole cents) required`);
    }
    const trim = (k) => String(s?.[k] ?? "").trim().toUpperCase();
    if (!trim("stickerTrim") || !trim("decoderTrim")) problems.push(`${tag}: stickerTrim and decoderTrim required`);
    const differences = [];
    if (trim("stickerTrim") !== trim("decoderTrim")) differences.push("trim");
    if (!sameSet(stickerPackages, decoderPackages)) differences.push("packages");
    if (cents("stickerMsrpCents") !== cents("decoderMsrpCents")) differences.push("msrp");
    if (cents("stickerDestinationCents") !== cents("decoderDestinationCents")) differences.push("destination");
    rows.push({ vin, stickerSource: s?.stickerSource ?? null, model: String(s?.model ?? "").trim().toUpperCase(), stickerSha256: sticker ? sha256(sticker) : null,
      decoderSha256: decoder ? sha256(decoder) : null,
      sticker: { trim: trim("stickerTrim"), packages: stickerPackages, msrpCents: cents("stickerMsrpCents"), destinationCents: cents("stickerDestinationCents") },
      decoder: { trim: trim("decoderTrim"), packages: decoderPackages, msrpCents: cents("decoderMsrpCents"), destinationCents: cents("decoderDestinationCents") },
      differences, outcome: differences.some((d) => scope.includes(d)) ? "mismatch" : "match" });
  }
  const unexpected = rows.filter((r) => r.outcome !== "match");
  for (const r of unexpected) problems.push(`VIN ${r.vin}: decoder differs from its own sticker on ${r.differences.filter((d) => scope.includes(d)).join(", ")}; certification needs the decoder fixed or the sample reviewed`);
  const mismatches = [];
  for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) {
    const x = rows[a].sticker, y = rows[b].sticker;
    const differ = { trim: x.trim !== y.trim, packages: !sameSet(x.packages, y.packages), msrp: x.msrpCents !== y.msrpCents, destination: x.destinationCents !== y.destinationCents };
    if (rows[a].model === rows[b].model && !sameSet(x.packages, y.packages) && scope.some((f) => differ[f])) {
      mismatches.push({ decoderVin: rows[a].vin, stickerVin: rows[b].vin, outcome: "mismatch" });
    }
  }
  const matchVins = rows.filter((r) => r.outcome === "match").length;
  if (matchVins < 3) problems.push(`at least three expected-match VINs required, have ${matchVins}`);
  if (mismatches.length < 1) problems.push("at least one expected mismatch required: two same-model samples with different factory equipment");
  if (problems.length) throw new Error(problems.join("\n"));
  const manifest = { schema: "autospy-oem-evidence/1", oem, certifiedFields: [...scope].sort(), contractRef: intake.contractRef.trim(), decoderRevision: intake.decoderRevision.trim(),
    reviewer: intake.reviewer.trim(), samples: rows, expectedMismatches: mismatches,
    expectedMatchVins: matchVins, expectedMismatchVins: new Set(mismatches.flatMap((m) => [m.decoderVin, m.stickerVin])).size };
  const text = stable(manifest);
  return { manifest, text, sha256: sha256(Buffer.from(text)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.argv[2];
  if (!path) { console.error("usage: autospy-oem-evidence-manifest.mjs <intake.json>"); process.exit(2); }
  const base = dirname(resolve(path));
  try {
    const { text, sha256: digest, manifest } = buildManifest(JSON.parse(readFileSync(path, "utf8")),
      (p) => { const f = resolve(base, p); return existsSync(f) ? readFileSync(f) : null; });
    process.stdout.write(text + "\n");
    console.error(`manifest sha256 ${digest}; ${manifest.expectedMatchVins} match VINs, ${manifest.expectedMismatchVins} mismatch VINs`);
  } catch (e) {
    console.error(String(e.message ?? e));
    process.exit(1);
  }
}
