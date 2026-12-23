import { canMarkConnecticutK208AsIs, connecticutWarrantyDraft } from "../_shared/factorySticker/lib/documents/connecticutWarrantyDraft.ts";
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";
import { json, preflight } from "../_shared/http.ts";
import { adminClient, isServiceOrCron } from "../_shared/supabase.ts";
import { resolveAllowedOrigin } from "../_shared/security.ts";
import { invokeFunction } from "../_shared/invoke.ts";
import { findVehiclesNeedingForms } from "../_shared/complianceFormsSweep.ts";
import { parseYmm } from "../_shared/factorySticker/lib/ymm.ts";
import {
  buildUsedVehicleWindowSticker, evaluateUsedStickerAutoPublish, extractUsedStickerEquipment,
  USED_WINDOW_STICKER_CONTENT_VERSION,
} from "../_shared/factorySticker/lib/documents/usedVehicleWindowSticker.ts";
import { renderUsedCarStickerPdf } from "../_shared/usedCarStickerPdf.ts";
import {
  BUYERS_GUIDE_POLICY_VERSION, evaluateBuyersGuideAutoPublish,
} from "../_shared/factorySticker/lib/documents/buyersGuideAutoPublish.ts";

// ──────────────────────────────────────────────────────────────────────
// generate-vehicle-forms — fills the EXACT official government forms for a
// vehicle from real data, using pdf-lib against the AcroForm templates in
// /public/forms, and files the results.
//
//   FTC Buyers Guide (16 CFR 455): fills the EXACT official form and keeps the
//     correct 2 pages — As-Is front [p1]+back [p3], or Implied front [p2]+back
//     [p3] — driven by the warranty box already resolved by
//     create_draft_buyers_guide. English fills the AcroForm; Spanish (16 CFR
//     455.5, sale conducted in Spanish) overlays the flat government artwork at
//     measured coordinates. Four exact variants: EN/ES × As-Is/Implied.
//   CT K-208: fills the header AcroForm (year/make/model/body/VIN×17/mileage +
//     dealer name/phone/address/town/state/zip/principal/license). The pass/fail
//     grid + signatures are overlaid in a later pass once the inspection signs.
//   Used-vehicle window sticker (document_type 'window'): renders the dealer's
//     own equipment-and-price sheet from the saved NeoVIN build record and,
//     unlike the two government forms, PUBLISHES it without a human click.
//     See publishWindowSticker below for why that is the right bar for this
//     one document and not for the others.
//
// Body: { tenant_id, vin, kinds?: ("buyers_guide"|"k208"|"window")[] }
// Auth: service-role/cron OR a signed-in manager member of the tenant.
// ──────────────────────────────────────────────────────────────────────

const BUCKET = "signed-archives";

// template_id filed on a newly minted version, per document type. "window"
// matches create_draft_window_sticker's stub so the ingest row and a
// regenerated version name the same template.
const TEMPLATE_ID_FOR: Record<string, string> = {
  k208: "ct-k208",
  buyers_guide: "ftc-buyers-guide",
  window: "used-car-sticker",
};

// The condition vocabulary a used-vehicle document applies to. Kept in one
// place because the K-208, the window sticker and the sweep must agree; a
// feed that writes "pre-owned" used to fall out of every one of them.
const USED_CONDITIONS = ["used", "cpo", "certified", "certified pre-owned", "pre-owned", "preowned"];

// Where the official PDF templates (/public/forms/*.pdf) are served from. These
// are bundled with the app, so the app's OWN deployed origin serves them — not
// the marketing site. Resolve it per request: the caller's app_base, else the
// browser Origin header, else the APP_BASE_URL secret, else the app host. (The
// old hard-coded "autolabels.io" default fetched from the marketing site, which
// doesn't serve /forms, so every fill 500'd.)
function resolveAppBase(req: Request, appBase?: string): string {
  return resolveAllowedOrigin(
    [appBase, req.headers.get("origin"), Deno.env.get("APP_BASE_URL")],
    TEMPLATE_HOST_FALLBACKS[0],
  );
}

// Hosts known to serve the bundled /forms/*.pdf masters. The first is the
// default when nothing else resolves; loadTemplate retries the rest when a
// resolved base can't serve the template (cron/service calls carry no Origin,
// and app.autolabels.io does not resolve — that made every nightly fill 500).
const TEMPLATE_HOST_FALLBACKS = [
  "https://www.autolabels.io",
  "https://autolabels.io",
  "https://autolables.lovable.app",
];


const MANAGER_ROLES = new Set([
  "owner", "general_manager", "gsm", "admin", "manager",
  "sales_manager", "used_car_manager", "inventory_manager",
]);
// deno-lint-ignore no-explicit-any
async function isManagerMember(admin: any, req: Request, tenantId: string): Promise<boolean> {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return false;
  const { data: u } = await admin.auth.getUser(jwt);
  const uid = u?.user?.id;
  if (!uid) return false;
  const { data: pa } = await admin.from("user_roles").select("role").eq("user_id", uid).eq("role", "admin").maybeSingle();
  if (pa) return true;
  const { data: m } = await admin.from("tenant_members").select("role").eq("tenant_id", tenantId).eq("user_id", uid).not("accepted_at", "is", null).maybeSingle();
  return !!m && MANAGER_ROLES.has(String(m.role).trim().toLowerCase());
}

// K-208 VIN is 17 individual character boxes, left to right.
const K208_VIN_FIELDS = ["FillText14","FillText15","FillText16","FillText17","FillText18","FillText19","FillText20","FillText21","FillText22","FillText23","FillText24","FillText25","FillText26","FillText27","FillText28","FillText30","FillText3"];

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// compliance_form_templates registry keys per bundled template file. The
// fallback version is only used when the registry has no active row (e.g. a
// project where the migration hasn't landed); when a row exists, its pinned
// hash MUST match the fetched bytes or the fill fails — never silently fill a
// wrong-revision government form.
const TEMPLATE_KEYS: Record<string, string> = {
  "ftc-buyers-guide-en.pdf": "ftc-buyers-guide-en",
  "ftc-buyers-guide-es.pdf": "ftc-buyers-guide-es",
  "k208-inspection.pdf": "ct-k208",
};
const FALLBACK_TEMPLATE_VERSION = "2026.07.1";

interface VerifiedTemplate { bytes: ArrayBuffer; version: string; contentHash: string; verified: boolean }

// deno-lint-ignore no-explicit-any
async function loadTemplate(admin: any, base: string, name: string): Promise<VerifiedTemplate> {
  // Try the resolved base first, then the known template hosts. A dead or
  // non-serving base must not fail the fill — the drift check below is what
  // guarantees we only ever fill the exact approved master bytes.
  const candidates = [base, ...TEMPLATE_HOST_FALLBACKS.filter((h) => h !== base)];
  let bytes: ArrayBuffer | null = null;
  const failures: string[] = [];
  for (const host of candidates) {
    try {
      const res = await fetch(`${host}/forms/${name}`);
      if (!res.ok) { failures.push(`${host} ${res.status}`); continue; }
      bytes = await res.arrayBuffer();
      break;
    } catch (e) {
      failures.push(`${host} ${String((e as Error)?.message || e)}`);
    }
  }
  if (!bytes) throw new Error(`template ${name} unavailable (${failures.join("; ")})`);
  const contentHash = await sha256Hex(new Uint8Array(bytes));

  const key = TEMPLATE_KEYS[name];
  const { data: reg } = await admin.from("compliance_form_templates")
    .select("version, content_hash").eq("template_key", key).is("retired_at", null).maybeSingle();
  const registered = (reg || null) as { version: string; content_hash: string } | null;
  if (registered?.content_hash) {
    if (registered.content_hash !== contentHash) {
      throw new Error(
        `template drift: ${name} sha256 ${contentHash.slice(0, 12)}… does not match registered ${key}@${registered.version} (${registered.content_hash.slice(0, 12)}…)`,
      );
    }
    return { bytes, version: registered.version, contentHash, verified: true };
  }
  return { bytes, version: FALLBACK_TEMPLATE_VERSION, contentHash, verified: false };
}

// deno-lint-ignore no-explicit-any
function setText(form: any, name: string, value: string) {
  try { form.getTextField(name).setText(value || ""); } catch { /* field absent on this variant */ }
}
// deno-lint-ignore no-explicit-any
function selectRadio(form: any, name: string, option: string) {
  try { form.getRadioGroup(name).select(option); } catch { /* absent */ }
}

interface Vehicle { year: string; make: string; model: string; body: string; vin: string; mileage: string }
interface Dealer { name: string; address: string; city: string; state: string; zip: string; phone: string; email: string; principal: string; license: string }

// Standard covered-systems language (specific, per FTC guidance — never
// shorthand like "powertrain"). Matches the dealer-approved default copy.
const COVERED_SYSTEMS = [
  "Engine — All lubricated internal engine parts, water pump, fuel pump, manifolds, engine block, cylinder heads, rotary engine housings and flywheel.",
  "Transmission — All lubricated internal transmission parts, torque converter, drive shaft, universal joints, rear axle, and all internally lubricated parts.",
  "Steering — The steering gear housing and all internal parts, power steering pump, valve body, piston and rack.",
  "Brakes — Master cylinder, vacuum assist booster, wheel cylinders, hydraulic lines and fittings, and disc brake calipers.",
  "Electrical — Alternator, voltage regulator, starter, ignition switch, and electronic ignition.",
];

// Draft summaries of CT mechanical coverage; visually verify both languages
// against the separate written dealer warranty before release.
const CT_COVERAGE_EN = [
  "Parts and labor needed to keep the vehicle",
  "mechanically operational and sound.",
  "See the written Connecticut dealer warranty.",
];
const CT_COVERAGE_ES = [
  "Piezas y mano de obra necesarias para",
  "que el vehículo funcione correctamente.",
  "Consulte la garantía escrita de Connecticut.",
];

async function fillFtc(tpl: ArrayBuffer, box: string, pct: number, days: number, miles: number, v: Vehicle, d: Dealer, ctStatutory: boolean): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(tpl);
  const form = pdf.getForm();
  const implied = box === "implied";
  const sub = implied ? "topmostSubform[0].BG-Implied[0]" : "topmostSubform[0].BG-AsIs[0]";
  setText(form, `${sub}.VehicleMake[0]`, v.make);
  setText(form, `${sub}.Model[0]`, v.model);
  setText(form, `${sub}.Year[0]`, v.year);
  setText(form, `${sub}.VIN[0]`, v.vin);
  if (box === "warranty") {
    // Dealer warranty (CT/MA/NY/NJ statutory): check DEALER WARRANTY / Limited,
    // 100% parts + labor, the specific covered systems, and the term with both
    // time and mileage ("whichever occurs first").
    selectRadio(form, `${sub}.Warranty[0]`, "Dealer");
    selectRadio(form, `${sub}.DealerWarranty[0]`, "Limited");
    setText(form, `${sub}.Labor[0]`, String(pct || 100));
    setText(form, `${sub}.Parts[0]`, String(pct || 100));
    const term = days ? `${days} days${miles ? ` or ${miles.toLocaleString("en-US")} miles` : ""}, whichever occurs first` : "";
    setText(form, `${sub}.Duration1[0]`, term);
    (ctStatutory ? CT_COVERAGE_EN : COVERED_SYSTEMS).forEach((sysLine, i) => setText(form, `${sub}.SystemsCovered${i + 1}[0]`, sysLine));
  } else {
    // As-Is or Implied Warranties Only: the top front box (same field, whose
    // export value is 'As Is' on both the As-Is and Implied fronts).
    selectRadio(form, `${sub}.Warranty[0]`, "As Is");
  }
  // Back page (dealer identity + complaint contact) — always.
  setText(form, "topmostSubform[0].BG-Back[0].DealerName[0]", d.name);
  setText(form, "topmostSubform[0].BG-Back[0].DealerAddress[0]", [d.address, [d.city, d.state, d.zip].filter(Boolean).join(", ")].filter(Boolean).join(" · "));
  setText(form, "topmostSubform[0].BG-Back[0].DealerPhone[0]", d.phone);
  setText(form, "topmostSubform[0].BG-Back[0].DealerEmail[0]", d.email);
  setText(form, "topmostSubform[0].BG-Back[0].ComplaintContact[0]", [d.principal || d.name, d.phone].filter(Boolean).join(", "));
  // Keep only the correct front + the back. Pages: 0 As-Is, 1 Implied, 2 back.
  pdf.removePage(implied ? 0 : 1);
  form.flatten();
  return await pdf.save();
}

// The official Spanish Buyers Guide (16 CFR 455 App. B) is a FLAT PDF — no
// AcroForm — so it is filled by overlaying text onto the exact government
// artwork at measured coordinates (validated against the rendered form). Only
// the blanks are drawn; the form itself is never altered. Pages: 0 As-Is front,
// 1 Implied front, 2 back. Coordinates are PDF points, origin bottom-left.
async function fillFtcEs(tpl: ArrayBuffer, box: string, pct: number, days: number, miles: number, v: Vehicle, d: Dealer, ctStatutory: boolean): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(tpl);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0);
  const implied = box === "implied";
  const pages = pdf.getPages();
  const front = pages[implied ? 1 : 0];
  const back = pages[2];
  // deno-lint-ignore no-explicit-any
  const draw = (pg: any, s: string, x: number, y: number, size = 10, f = font) => {
    if (s) pg.drawText(String(s), { x, y, size, font: f, color: black });
  };
  // Header — value sits on the blank line above each label.
  draw(front, v.make, 84, 643);
  draw(front, v.model, 206, 643);
  draw(front, v.year, 296, 643);
  draw(front, v.vin, 386, 643);
  if (box === "warranty") {
    // Dealer warranty (statutory states, Spanish sale): mark GARANTÍA DEL
    // CONCESIONARIO + GARANTÍA LIMITADA, the labor/parts % inline blanks, the
    // covered systems, and the term.
    draw(front, "X", 93, 491, 15, bold);
    draw(front, "X", 97, 456, 10, bold);
    draw(front, String(pct || 100), 315, 458);
    draw(front, String(pct || 100), 449, 458);
    const term = days ? `${days} días${miles ? ` o ${miles.toLocaleString("en-US")} millas` : ""}, lo que ocurra primero` : "";
    draw(front, term, 315, 384, 8);
    (ctStatutory ? CT_COVERAGE_ES : ["Motor", "Transmisión", "Dirección", "Frenos", "Sistema eléctrico"]).forEach((sys, i) => draw(front, sys, 83, 384 - i * 11, 8));
  } else {
    // As-Is ("COMO ESTÁ") or Implied ("SOLO GARANTÍAS IMPLÍCITAS") top box.
    draw(front, "X", 93, 577, 15, bold);
  }
  // Back — dealer identity + complaint contact, on the blanks above each label.
  draw(back, d.name, 86, 218);
  draw(back, [d.address, [d.city, d.state, d.zip].filter(Boolean).join(", ")].filter(Boolean).join(" · "), 86, 193);
  draw(back, d.phone, 86, 168);
  draw(back, d.email, 312, 168);
  draw(back, [d.principal || d.name, d.phone].filter(Boolean).join(", "), 86, 143);
  // Keep only the correct front + the back.
  pdf.removePage(implied ? 0 : 1);
  return await pdf.save();
}

// Derive "JS"-style initials from a licensee name for the A/B/C initial line.
function initialsOf(name?: string | null): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

async function fillK208(tpl: ArrayBuffer, v: Vehicle, d: Dealer, opts?: { initial?: string; licenseeName?: string }): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(tpl);
  const form = pdf.getForm();
  setText(form, "FillText1", v.year);
  setText(form, "FillText6", v.make);
  setText(form, "FillText29", v.model);
  setText(form, "FillText2", v.body);
  setText(form, "FillText4", v.mileage);
  const vin = (v.vin || "").toUpperCase().slice(0, 17);
  for (let i = 0; i < K208_VIN_FIELDS.length; i++) setText(form, K208_VIN_FIELDS[i], vin[i] || "");
  setText(form, "Text1", d.name);
  setText(form, "Text2", d.phone);
  setText(form, "Text3", d.address);
  setText(form, "Text4", d.city);
  setText(form, "Text5", d.state);
  setText(form, "Text6", d.zip);
  setText(form, "Text9", d.principal);
  setText(form, "Text10", d.license);
  // The A/B/C statutory determination has NO AcroForm field, so mark the correct
  // initial line by coordinate (letter-size, origin bottom-left; the blank sits
  // left of each letter at x=177). A y=543, B y=501, C y=459 — render-validated.
  const initial = String(opts?.initial || "").toUpperCase();
  const initialY: Record<string, number> = { A: 543, B: 501, C: 459 };
  if (initialY[initial]) {
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const mark = initialsOf(opts?.licenseeName) || "X";
    pdf.getPages()[0].drawText(mark, { x: 136, y: initialY[initial], size: 11, font: bold, color: rgb(0, 0, 0) });
  }
  form.flatten();
  return await pdf.save();
}

interface DocumentAssetRow {
  tenant_id: string; vehicle_id: string; document_id: string;
  document_type: string; document_version: number; asset_type: "pdf";
  storage_bucket: string; storage_path: string; mime_type: string;
  checksum: string; byte_size: number; updated_at: string;
}

function buildPdfAssetRow(args: {
  tenantId: string; vehicleId: string; documentId: string; docType: string;
  version: number; bucket: string; path: string; checksum: string; byteSize: number;
}): DocumentAssetRow {
  return {
    tenant_id: args.tenantId, vehicle_id: args.vehicleId, document_id: args.documentId,
    document_type: args.docType, document_version: args.version || 1, asset_type: "pdf",
    storage_bucket: args.bucket, storage_path: args.path, mime_type: "application/pdf",
    checksum: args.checksum, byte_size: args.byteSize, updated_at: new Date().toISOString(),
  };
}

// The durable address of every filed compliance PDF. Signed URLs expire and
// generated_documents.pdf_url is only a cache, so without this row
// get_published_document_asset can never resolve the document — the K-208 and
// Buyers Guide stayed invisible on the passport even after they were published.
// Written on EVERY fill regardless of document_status: the row is the address,
// not the permission. Publishing stays a human/legal decision (the manager
// ladder in documentWorkflow.ts, or autopublish_k208_on_signoff once service
// signs), and the asset is already there the moment that decision lands.
// deno-lint-ignore no-explicit-any
async function recordPdfAsset(admin: any, row: DocumentAssetRow): Promise<void> {
  try {
    await admin.from("document_assets").upsert(row, { onConflict: "document_id,asset_type" });
  } catch (e) {
    // Asset bookkeeping must never fail a filed government form; the next
    // regeneration repairs it.
    console.error("document_assets upsert failed", String((e as Error)?.message || e));
  }
}

// deno-lint-ignore no-explicit-any
async function fileForm(admin: any, tenantId: string, vin: string, vehicleId: string | null, docType: string, bytes: Uint8Array, year: string, snapExtra?: Record<string, unknown>, draftsOnly = false): Promise<string> {
  // CT refreshes are draft-only; do not rotate or supersede an issued artifact.
  if (draftsOnly && vehicleId) {
    const { data, error } = await admin.from("generated_documents").select("id")
      .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).eq("document_type", docType)
      .not("document_status", "in", "(draft,pending_approval)").limit(1);
    if (error || data?.length) throw new Error("Existing Connecticut document requires manual review; no automatic replacement.");
  }
  const hash = await sha256Hex(bytes);
  const path = `${tenantId}/${docType}/${year || "na"}/${vin}-${hash.slice(0, 12)}.pdf`;
  // Never swallow a storage failure: a missing bucket or denied upload used to
  // fall through to an empty signed URL, which the caller happily filed as a
  // "success" with no openable PDF. Surface it so the fill genuinely fails.
  const { error: upErr } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (upErr) {
    console.error("form storage upload failed", BUCKET, path, upErr.message);
    throw new Error("storage upload failed");
  }
  const { data: signed, error: signErr } = await admin.storage.from(BUCKET).createSignedUrl(path, 60 * 60 * 24 * 7);
  if (signErr || !signed?.signedUrl) throw new Error(`signed url failed (${BUCKET}/${path}): ${signErr?.message || "no url returned"}`);
  const url = signed.signedUrl;
  try {
    // Idempotent: a byte-identical artifact for the same entity is the same
    // archive record (ux_signed_document_archive_unique_artifact).
    await admin.from("signed_document_archive").upsert({
      tenant_id: tenantId, doc_type: docType, entity_id: vehicleId || vin, vin,
      storage_path: path, storage_bucket: BUCKET, content_hash: hash, byte_size: bytes.length,
    }, { onConflict: "tenant_id,doc_type,entity_id,content_hash", ignoreDuplicates: true });
  } catch { /* archive best-effort */ }
  // Keyed upsert: ONE row per (tenant, vehicle, doc type) through the whole draft
  // phase — overwrite it in place on every re-fill instead of minting a new
  // version, so the K-208/FTC never pile up as v1/v2/v3 with dead duplicates.
  // Only once a row is LOCKED (approved/printed/published) do we mint a new
  // immutable version and supersede the old, preserving the signed history.
  if (vehicleId) {
    const snap = { source: "generate-vehicle-forms", storage_path: path, storage_bucket: BUCKET, content_hash: hash, ...(snapExtra || {}) };
    const { data: all } = await admin.from("generated_documents")
      .select("id, version, document_status, data_snapshot")
      .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).eq("document_type", docType)
      .order("version", { ascending: false });
    const rows = (all || []) as { id: string; version: number; document_status: string; data_snapshot: Record<string, unknown> | null }[];
    const RETIRED = new Set(["superseded", "archived", "rejected"]);
    const MUTABLE = new Set(["draft", "pending_approval"]);
    const liveRows = rows.filter((r) => !RETIRED.has(r.document_status));
    const current = liveRows[0];

    // Editable draft → overwrite in place (no new version), and fold any stray
    // extra live drafts (from a prior race) back into this single row.
    if (current && MUTABLE.has(current.document_status)) {
      await admin.from("generated_documents")
        .update({ online_url: url, pdf_url: url, data_snapshot: snap, updated_at: new Date().toISOString() })
        .eq("id", current.id).in("document_status", ["draft", "pending_approval"]);
      const extras = liveRows.slice(1).filter(r => !draftsOnly || MUTABLE.has(r.document_status)).map((r) => r.id);
      if (extras.length) {
        await admin.from("generated_documents")
          .update({ document_status: "superseded", superseded_by: current.id, updated_at: new Date().toISOString() })
          .in("id", extras);
      }
      // Overwriting in place still changes the bytes at rest, so the asset row
      // has to follow it — this branch is the common one (one keyed draft per
      // vehicle), and it used to return with no asset written at all.
      await recordPdfAsset(admin, buildPdfAssetRow({
        tenantId, vehicleId, documentId: current.id, docType, version: current.version,
        bucket: BUCKET, path, checksum: hash, byteSize: bytes.length,
      }));
      return url;
    }

    if (draftsOnly && current) throw new Error("Connecticut document changed during review; no automatic replacement.");
    // Locked + byte-identical → refresh the signed URL on the live row.
    if (current && (current.data_snapshot as { content_hash?: string } | null)?.content_hash === hash) {
      await admin.from("generated_documents").update({ online_url: url, pdf_url: url, updated_at: new Date().toISOString() }).eq("id", current.id);
      await recordPdfAsset(admin, buildPdfAssetRow({
        tenantId, vehicleId, documentId: current.id, docType, version: current.version,
        bucket: BUCKET, path, checksum: hash, byteSize: bytes.length,
      }));
      return url;
    }

    // Locked + changed (or none yet) → mint a new immutable version.
    const nextVersion = rows.reduce((m, r) => Math.max(m, r.version || 0), 0) + 1;
    // Status stays "draft" on purpose. A filled government form is an
    // unreviewed compliance draft: the Buyers Guide box still needs a human to
    // confirm it (create_draft_buyers_guide stamps needs_verification), and a
    // K-208 may only reach "published" once a signed inspection exists —
    // trg_k208_publish_requires_execution rejects it otherwise. Publishing here
    // would fake an approval, so instead the asset row below makes the document
    // servable the instant a human (or autopublish_k208_on_signoff) publishes it.
    const { data: inserted, error: insErr } = await admin.from("generated_documents").insert({
      tenant_id: tenantId, vehicle_id: vehicleId, template_id: TEMPLATE_ID_FOR[docType] || docType,
      document_type: docType, document_status: "draft", version: nextVersion, template_version: 1,
      online_url: url, pdf_url: url, data_snapshot: snap,
    }).select("id").maybeSingle();
    if (insErr) {
      // Race: a concurrent fill minted the live draft first
      // (ux_generated_documents_one_live_compliance_draft) — fold into it.
      if (insErr.code === "23505") {
        const { data: race } = await admin.from("generated_documents").select("id, version")
          .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId).eq("document_type", docType)
          .in("document_status", ["draft", "pending_approval"]).maybeSingle();
        const raceRow = race as { id?: string; version?: number } | null;
        if (raceRow?.id) {
          await admin.from("generated_documents")
            .update({ online_url: url, pdf_url: url, data_snapshot: snap, updated_at: new Date().toISOString() })
            .eq("id", raceRow.id);
          await recordPdfAsset(admin, buildPdfAssetRow({
            tenantId, vehicleId, documentId: raceRow.id, docType, version: raceRow.version || 1,
            bucket: BUCKET, path, checksum: hash, byteSize: bytes.length,
          }));
          return url;
        }
      }
      throw new Error(`generated_documents insert failed: ${insErr.message}`);
    }
    const newId = (inserted as { id?: string } | null)?.id;
    if (newId && liveRows.length) {
      await admin.from("generated_documents")
        .update({ document_status: "superseded", superseded_by: newId, updated_at: new Date().toISOString() })
        .in("id", liveRows.map((r) => r.id));
    }
    if (newId) {
      await recordPdfAsset(admin, buildPdfAssetRow({
        tenantId, vehicleId, documentId: newId, docType, version: nextVersion,
        bucket: BUCKET, path, checksum: hash, byteSize: bytes.length,
      }));
    }
  }
  return url;
}

// ── What this function publishes on its own, and what it never will ──
//
// fileForm above leaves EVERY document it files at `draft`. Two of the three
// then move themselves, under a policy that lives in a pure, tested module
// rather than in this file:
//
//   window        — the dealership's own used-vehicle equipment-and-price
//                   sheet. Per src/lib/documents/families.ts it carries no
//                   required verbatim wording and restates no warranty
//                   representation, so holding it for review protected nobody
//                   and simply meant it never existed.
//                   Policy: evaluateUsedStickerAutoPublish.
//   buyers_guide  — the federal form. It publishes only when its warranty box
//                   was DETERMINED rather than guessed: forced by the
//                   operating state's statute, selected by a named statute, or
//                   set by the dealership's own configured default. A draft
//                   that fell through to a bare "as-is" with nothing behind it
//                   holds, because an unconfigured As-Is understates coverage
//                   the dealership may actually be offering.
//                   Policy: evaluateBuyersGuideAutoPublish.
//
// The K-208 is not in that list and must not be. It is dealer-only until the
// service department signs the inspection, and
// enforce_k208_publish_requires_execution (20260726130000) fails closed on any
// attempt to publish one without a signed, non-failed inspection. That trigger
// is the mechanism; nothing here routes around it.
//
// Both publishes below are typed and status-conditioned: the update names its
// document_type and only ever moves a row out of `draft`, so it cannot reach
// another document, and it cannot re-publish over a manager's rejection.
// deno-lint-ignore no-explicit-any
async function publishFiledDocument(
  admin: any, tenantId: string, vehicleId: string, docType: "window" | "buyers_guide", holds: string[],
): Promise<string> {
  if (holds.length) return "held";
  // Reported, never thrown. The document is already filed and addressable by
  // this point; failing the whole request would also discard the sibling
  // documents this call filed, and the caller's retry would re-file all of
  // them. The status travels back in the response and into the log instead.
  try {
    const { data: rejected } = await admin.from("generated_documents")
      .select("id").eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
      .eq("document_type", docType).eq("document_status", "rejected").limit(1);
    if (Array.isArray(rejected) && rejected.length) return "human_decision";

    const { data: moved, error } = await admin.from("generated_documents")
      .update({ document_status: "published", published_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("tenant_id", tenantId).eq("vehicle_id", vehicleId)
      .eq("document_type", docType).eq("document_status", "draft")
      .select("id");
    if (error) throw new Error(error.message);
    return Array.isArray(moved) && moved.length ? "published" : "noop";
  } catch (e) {
    const detail = String((e as Error)?.message || e);
    console.error(`${docType} publish failed`, detail);
    return `error: ${detail}`;
  }
}

const SWEEP_LOCK_KEY = "compliance_forms_sweep";
const SWEEP_LOCK_TTL_SECONDS = 300;
const SWEEP_BUDGET_MS = 90_000;
const SWEEP_MAX_ROWS = 2000;
// Forms are filled one VIN at a time with a gap between them. Each fill loads
// two PDF templates and writes storage, and fanning those unpaced is what
// produced the throttle storm this whole repair exists to undo.
const SWEEP_GAP_MS = 300;

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runFormsSweep(
  req: Request, tenantId: string | null, limitRaw: number, appBase: string,
): Promise<Response> {
  const admin = adminClient();
  const limit = Math.min(Math.max(limitRaw, 1), SWEEP_MAX_ROWS);
  const work = await findVehiclesNeedingForms(admin, tenantId, limit);
  if (!work.length) return json(200, { success: true, total: 0, processed: 0, note: "Nothing to sweep." });

  // Single-runner. Two overlapping sweeps would re-fill and re-upload the same
  // PDFs. Taken only once the worklist is known, so a failed query cannot leak
  // the lock.
  const { data: acquired } = await admin.rpc("try_acquire_service_lock", {
    _key: SWEEP_LOCK_KEY, _ttl_seconds: SWEEP_LOCK_TTL_SECONDS, _holder: tenantId || "all_tenants",
  });
  if (acquired === false) return json(200, { success: true, skipped: "already_running", total: work.length });

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const selfUrl = `${Deno.env.get("SUPABASE_URL") || ""}/functions/v1/generate-vehicle-forms`;

  const worker = async () => {
    const deadline = Date.now() + SWEEP_BUDGET_MS;
    let processed = 0, filled = 0, failed = 0, throttled = 0;
    try {
      for (const item of work) {
        if (Date.now() >= deadline) break;
        processed++;
        // No `action` in this body — the per-VIN path, never the sweep, so it
        // cannot recurse into itself.
        const res = await invokeFunction(selfUrl, serviceKey, {
          body: { tenant_id: item.tenant_id, vin: item.vin, app_base: appBase },
          timeoutMs: 25_000, maxRetries: 1, maxWaitMs: 5_000,
          deadlineMs: Math.max(1_000, Math.min(30_000, deadline - Date.now())),
        });
        if (res.ok) filled++;
        else if (res.rateLimited) throttled++;
        else failed++;
        if (Date.now() + SWEEP_GAP_MS < deadline) await sleepMs(SWEEP_GAP_MS);
      }
    } finally {
      try { await admin.rpc("release_service_lock", { _key: SWEEP_LOCK_KEY }); }
      catch { /* the TTL expiry is the backstop */ }
    }
    console.log(`forms sweep: processed ${processed}, filled ${filled}, failed ${failed}, throttled ${throttled}`);
    return { processed, filled, failed, throttled };
  };

  if (req.headers.get("x-sweep-sync") === "1") {
    const r = await worker();
    return json(200, { success: true, total: work.length, ...r, remaining: Math.max(0, work.length - r.processed) });
  }
  // deno-lint-ignore no-explicit-any
  const er = (globalThis as any).EdgeRuntime;
  if (er && typeof er.waitUntil === "function") er.waitUntil(worker()); else worker();
  return json(200, {
    success: true, started: true, total: work.length,
    scope: tenantId || "all_tenants",
    note: "Sweep running in background; re-invoke to see remaining.",
  });
}

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return json(405, { error: "method not allowed" });

  const body = await req.json().catch(() => ({})) as {
    tenant_id?: string; vin?: string; kinds?: string[]; box?: string; lang?: string; app_base?: string;
    action?: string; limit?: number;
  };
  const appBase = resolveAppBase(req, body.app_base);
  const tenantId = body.tenant_id;
  const vin = (body.vin || "").toUpperCase().trim();

  // ── Nightly self-heal for the compliance forms ──────────────────────
  // ensureComplianceDrafts re-renders a file-less draft, but its only caller
  // with a render target is marketcheck-sync's update branch — so the repair
  // reached a vehicle only if it appeared in tonight's MarketCheck payload for
  // a tenant with a configured feed. Everything from autocurb-sync, the DMS
  // webhook, a CSV import or a manual add had no path back at all: the draft
  // row existed, so nothing thought work was outstanding, and the Buyers Guide
  // stayed unopenable. This is the missing sweep, and it asks the same question
  // ensureComplianceDrafts now asks — does the row point at a PDF, not does the
  // row exist.
  if (String(body.action || "") === "sweep") {
    if (!isServiceOrCron(req) && !(tenantId && await isManagerMember(adminClient(), req, tenantId))) {
      return json(401, { error: "unauthorized" });
    }
    return await runFormsSweep(req, tenantId || null, Number(body.limit) || 500, appBase);
  }

  if (!tenantId || !vin) return json(400, { error: "tenant_id and vin required" });
  const kinds = Array.isArray(body.kinds) && body.kinds.length ? body.kinds : ["buyers_guide", "k208", "window"];
  // Optional box override (as-is | implied | warranty) so a manual selection in
  // the Buyers Guide UI fills the matching official form variant.
  const boxOverride = ["as-is", "implied", "warranty"].includes(String(body.box)) ? String(body.box) : null;
  // Language of the Buyers Guide — English AcroForm or the Spanish overlay.
  // 16 CFR 455.5 requires the Spanish Guide when the sale is conducted in Spanish.
  const lang = String(body.lang) === "es" ? "es" : "en";

  const admin = adminClient();
  if (!isServiceOrCron(req) && !(await isManagerMember(admin, req, tenantId))) {
    return json(401, { error: "unauthorized" });
  }

  const { data: listing } = await admin.from("vehicle_listings")
    .select("id, ymm, trim, condition, mileage, price, slug, features, key_specs, mc_attributes")
    .eq("tenant_id", tenantId).eq("vin", vin).maybeSingle();
  if (!listing?.id) return json(404, { error: "vehicle not found" });
  const { data: vf } = await admin.from("vehicle_files").select("year, make, model, stock_number").eq("tenant_id", tenantId).eq("vin", vin).maybeSingle();
  // parseYmm, not a positional split. Taking token 1 as the make turns
  // "2024 Land Rover Defender 110" into make "Land" — printed onto a
  // federally required FTC Buyers Guide and onto the CT K-208.
  const parsedYmm = parseYmm(listing.ymm as string | null);
  const vehicle: Vehicle = {
    year: String(vf?.year || parsedYmm.year || ""),
    make: vf?.make || parsedYmm.make || "",
    model: vf?.model || parsedYmm.model || "",
    body: "",
    vin,
    mileage: listing.mileage != null ? Number(listing.mileage).toLocaleString("en-US") : "",
  };

  const { data: prof } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", tenantId).maybeSingle();
  const s = (prof?.settings || {}) as Record<string, string>;
  const { data: ten } = await admin.from("tenants").select("primary_email, name").eq("id", tenantId).maybeSingle();
  const dealer: Dealer = {
    name: s.dealer_name || (ten?.name as string) || "", address: s.dealer_address || "", city: s.dealer_city || "",
    state: s.dealer_state || "", zip: s.dealer_zip || "", phone: s.dealer_phone || "",
    email: (ten?.primary_email as string) || "", principal: s.dealer_principal || "", license: s.dealer_license_number || "",
  };

  const out: Record<string, string> = {};
  let windowPublish: string | null = null;
  let windowHolds: string[] = [];
  let buyersGuidePublish: string | null = null;
  let buyersGuideHolds: string[] = [];
  try {
    // Resolve the warranty box ONCE — it drives both the Buyers Guide variant and
    // the K-208 A/B/C statutory box, so the two forms can never disagree.
    const { data: bgRow } = await admin.from("generated_documents").select("data_snapshot")
      .eq("tenant_id", tenantId).eq("vehicle_id", listing.id).eq("document_type", "buyers_guide")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    const snap = (bgRow?.data_snapshot || {}) as {
      box?: string; min_pct?: number; min_duration_days?: number; min_miles?: number;
      forced?: boolean; citation?: string; default_ftc_warranty?: string; operating_state?: string;
    };
    // A CT record or current CT store setting is enough to require review.
    // Conflicting jurisdictions are not authority to print statutory terms.
    const states = [s.dealer_state, s.doc_fee_state, snap.operating_state]
      .map(value => String(value || "").trim().toUpperCase()).filter(Boolean);
    const ct = states.includes("CT");
    const ctStatutory = ct && states.every(state => state === "CT")
      && connecticutWarrantyDraft(vehicle.year) === "statutory";
    const effBox = ct ? (ctStatutory ? "warranty" : "implied") : boxOverride || snap.box || "as-is";
    const pct = ct ? (ctStatutory ? 100 : 0) : Number(snap.min_pct) || 0;
    const dd = ct ? (ctStatutory ? 60 : 0) : Number(snap.min_duration_days) || 0;
    const mi = ct ? (ctStatutory ? 3000 : 0) : Number(snap.min_miles) || 0;
    const guideSnapshot = ct ? {
      ...snap, operating_state: "CT", box: effBox, forced: ctStatutory,
      citation: "Conn. Gen. Stat. §42-221; PA 26-100",
      min_pct: pct, min_duration_days: dd, min_miles: mi,
    } : boxOverride ? { ...snap, box: effBox, forced: true } : { ...snap, box: effBox };

    // Condition-guarded, matching create_draft_buyers_guide. The FTC Used Car
    // Rule (16 CFR 455) governs USED vehicles; a Buyers Guide filed against new
    // inventory is a used-car disclosure attached to a car it does not apply
    // to. This branch was the one path with no condition test — the RPC that
    // drafts the row guards, the sweep that repairs it guards, but
    // intake-autoprovision fires this function for every new listing, so 16
    // new vehicles on the reference tenant carry a drafted Buyers Guide.
    if (kinds.includes("buyers_guide") && USED_CONDITIONS.includes(String(listing.condition || "used").toLowerCase())) {
      const tpl = await loadTemplate(admin, appBase, lang === "es" ? "ftc-buyers-guide-es.pdf" : "ftc-buyers-guide-en.pdf");
      const bytes = lang === "es"
        ? await fillFtcEs(tpl.bytes, effBox, pct, dd, mi, vehicle, dealer, ctStatutory)
        : await fillFtc(tpl.bytes, effBox, pct, dd, mi, vehicle, dealer, ctStatutory);
      // The box the FORM was filled with, judged against the drafted snapshot
      // it came from. A manual `box` override in the request body is a human
      // choosing the box on this car, which is itself a determination.
      const bgDecision = evaluateBuyersGuideAutoPublish(
        guideSnapshot,
        { condition: listing.condition as string | null },
      );
      out.buyers_guide = await fileForm(admin, tenantId, vin, listing.id as string, "buyers_guide", bytes, vehicle.year, {
        box: effBox, lang, template_version: tpl.version, template_content_hash: tpl.contentHash, template_verified: tpl.verified,
        // The warranty representation is re-snapshotted on every fill, so a
        // published Guide always records the statute or setting behind it.
        forced: guideSnapshot.forced ?? null, citation: guideSnapshot.citation ?? null,
        default_ftc_warranty: snap.default_ftc_warranty ?? null,
        operating_state: guideSnapshot.operating_state ?? null, ...(ct ? { needs_verification: true } : {}),
        min_pct: pct, min_duration_days: dd, min_miles: mi,
        box_basis: bgDecision.basis, auto_publish: bgDecision.publish,
        holds: bgDecision.holds, hold_reasons: bgDecision.reasons,
        policy_version: BUYERS_GUIDE_POLICY_VERSION,
      }, ct);
      buyersGuidePublish = await publishFiledDocument(admin, tenantId, listing.id as string, "buyers_guide", bgDecision.holds);
      buyersGuideHolds = bgDecision.reasons;
    }
    if (kinds.includes("k208") && USED_CONDITIONS.includes(String(listing.condition || "used").toLowerCase())) {
      // A/B/C: the licensee's certified result when present, else derive from the
      // same warranty box — warranty/implied → A (roadworthy, covered by a
      // warranty), as-is → B (roadworthy, sold As-Is under §42-224). Never
      // auto-select C (not-roadworthy needs a human + noted defects).
      const { data: si } = await admin.from("safety_inspections")
        .select("result_initial, licensee_name, ymm")
        .eq("tenant_id", tenantId).eq("vin", vin).eq("status", "signed")
        .order("signed_at", { ascending: false }).limit(1).maybeSingle();
      const certInitial = ["A", "B", "C"].includes(String(si?.result_initial)) ? String(si!.result_initial) : "";
      // K-208 is Connecticut-specific, regardless of a stale store address.
      // Never initial an As-Is box from a warranty default or a guessed year.
      const reportedYears = [si?.ymm, listing.ymm]
        .map(ymm => String(ymm ?? "").trim().split(/\s+/)[0])
        .filter(Boolean);
      const verifiedYear = String(vf?.year ?? "").trim();
      const canIssueAsIs = canMarkConnecticutK208AsIs(verifiedYear) && reportedYears.every(year => year === verifiedYear);
      const initial = certInitial === "A" || (certInitial && canIssueAsIs) ? certInitial : "";
      const tpl = await loadTemplate(admin, appBase, "k208-inspection.pdf");
      const bytes = await fillK208(tpl.bytes, vehicle, dealer, { initial, licenseeName: si?.licensee_name || "" });
      out.k208 = await fileForm(admin, tenantId, vin, listing.id as string, "k208", bytes, vehicle.year, {
        template_version: tpl.version, template_content_hash: tpl.contentHash, template_verified: tpl.verified, result_initial: initial,
      }, true);
    }
    if (kinds.includes("window") && USED_CONDITIONS.includes(String(listing.condition || "used").toLowerCase())) {
      const mc = (listing.mc_attributes || {}) as Record<string, unknown>;
      const ks = (listing.key_specs || {}) as Record<string, unknown>;
      const pick = (...keys: string[]): string | null => {
        for (const k of keys) {
          const v = ks[k] ?? mc[k];
          if (typeof v === "string" && v.trim()) return v.trim();
        }
        return null;
      };
      const num = (...keys: string[]): number | null => {
        for (const k of keys) {
          const v = ks[k] ?? mc[k];
          const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
          if (Number.isFinite(n)) return n;
        }
        return null;
      };
      const content = buildUsedVehicleWindowSticker({
        vehicle: {
          vin,
          condition: listing.condition as string | null,
          year: vehicle.year, make: vehicle.make, model: vehicle.model,
          trim: (listing.trim as string | null) || null,
          stockNumber: (vf?.stock_number as string | null) || null,
          mileage: listing.mileage as number | null,
          price: listing.price as number | null,
          exteriorColor: pick("exterior_color"),
          interiorColor: pick("interior_color"),
          engine: pick("engine"),
          transmission: pick("transmission"),
          drivetrain: pick("drivetrain"),
          fuelType: pick("fuel", "fuel_type"),
          cityMpg: num("city_mpg"),
          highwayMpg: num("highway_mpg"),
          equipment: extractUsedStickerEquipment(mc, listing.features),
        },
        dealer: {
          name: dealer.name, address: dealer.address, city: dealer.city,
          state: dealer.state, zip: dealer.zip, phone: dealer.phone,
          docFeeEnabled: String(s.doc_fee_enabled) === "true",
          docFeeAmount: Number(s.doc_fee_amount) || null,
          docFeeLabel: s.doc_fee_label || null,
        },
        passportUrl: listing.slug ? `${appBase}/v/${listing.slug}` : null,
      });
      const decision = evaluateUsedStickerAutoPublish(content);
      const bytes = await renderUsedCarStickerPdf(content);
      // render_attempts bounds the sweep's re-render of an equipment-less
      // sheet (see WINDOW_MAX_EMPTY_RENDERS): at ingest this function runs
      // before marketcheck-specs saves the build sheet, so the first sticker
      // is routinely empty and has to be revisited — but not forever.
      const { data: priorDoc } = await admin.from("generated_documents")
        .select("data_snapshot")
        .eq("tenant_id", tenantId).eq("vehicle_id", listing.id).eq("document_type", "window")
        .not("document_status", "in", '("superseded","archived","rejected")')
        .order("version", { ascending: false }).limit(1).maybeSingle();
      const priorAttempts = Number(
        ((priorDoc?.data_snapshot || {}) as { render_attempts?: unknown }).render_attempts,
      ) || 0;
      out.window = await fileForm(admin, tenantId, vin, listing.id as string, "window", bytes, vehicle.year, {
        content_version: USED_WINDOW_STICKER_CONTENT_VERSION,
        template_id: "used-car-sticker",
        auto_publish: decision.publish,
        holds: decision.holds,
        hold_reasons: decision.reasons,
        equipment_count: content.equipment.length,
        render_attempts: priorAttempts + 1,
        price: content.priceText,
        mileage: content.mileageText,
      });
      windowPublish = await publishFiledDocument(admin, tenantId, listing.id as string, "window", decision.holds);
      if (!decision.publish) windowHolds = decision.reasons;
    }
  } catch (e) {
    return json(500, { ok: false, error: String((e as Error)?.message || e) });
  }

  return json(200, {
    ok: true, forms: out,
    window_status: windowPublish, window_holds: windowHolds,
    buyers_guide_status: buyersGuidePublish, buyers_guide_holds: buyersGuideHolds,
  });
});
