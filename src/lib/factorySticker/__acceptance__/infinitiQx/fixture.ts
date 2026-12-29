// Production-shaped listings for the ten INFINITI QX label copies (see references.ts).

import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { structuredSheet } from "../../../../../supabase/functions/_shared/neovinSheet.ts";
import { liftedFromSheet } from "../../../../../supabase/functions/_shared/neovinRecovery.ts";
import { NHTSA_SAFETY_VERSION } from "../../../../../supabase/functions/_shared/nhtsaSafety.ts";
import type { Listing } from "../harness";
import type { InfinitiQxReference, Stars } from "./references";

const PAYLOADS = JSON.parse(gunzipSync(readFileSync(join(__dirname, "neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;

const seat = (s: Stars) => (s === null ? "not_rated" : s);

/** The reviewed transcription as mc_attributes.oem_label_copy carries it (oemLabelCopy.ts). */
export function labelCopyOf(ref: InfinitiQxReference): Record<string, unknown> {
  return {
    vin: ref.vin, source_sha256: ref.sourceSha256, reviewed_at: "2026-12-13T21:30:00Z",
    title_year: ref.titleYear, mid_year_change: ref.midYearChange, drivetrain: ref.titleTrim.split(" ").pop(),
    base_msrp: ref.baseMsrp, destination: ref.destination, total: ref.total,
    options: ref.options.map((o) => ({ name: o.name, price: o.price, contents: o.contents })),
    model_line: ref.modelLine, option_codes: ref.optionCodes, emissions: ref.emissions,
    transport_method: ref.transportMethod, final_assembly: ref.finalAssembly,
    exterior: ref.exterior, interior: ref.interior,
    ...(ref.partsContent ? { parts_content: { us_canadian: ref.partsContent.usCanadian, major_sources: ref.partsContent.majorSources } } : {}),
    ...(ref.engineOrigin ? { engine_origin: ref.engineOrigin } : {}),
    ...(ref.transmissionOrigin ? { transmission_origin: ref.transmissionOrigin } : {}),
  };
}

export function referenceListing(ref: InfinitiQxReference, withCopy = false): Listing {
  const payload = PAYLOADS[ref.vin];
  const built = structuredSheet(payload);
  if (!built) throw new Error(`no sheet for ${ref.vin}`);
  // As captureNeovinResponse records it: the saved response this sheet was read from.
  const sheet = {
    ...built,
    source_snapshot: {
      id: `snap-${ref.vin}`, payload_hash: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
      endpoint: "neovin", request_tier: null, fetched_at: "2026-12-13T21:20:00Z", capture_status: "stored",
    },
  };
  return {
    vin: ref.vin, slug: ref.vin.toLowerCase(), condition: "new",
    ymm: `${payload.year} INFINITI ${payload.model}`, trim: String(payload.trim),
    // The decode facts marketcheck-sync keeps on mc_attributes, plus the lifted sheet extras.
    mc_attributes: {
      specs_source: "neovin", make: "INFINITI", drivetrain: payload.drivetrain, engine: payload.engine,
      transmission: payload.transmission, fuel_type: payload.fuel_type, body_type: payload.body_type,
      powertrain_type: payload.powertrain_type,
      ...liftedFromSheet(sheet as Record<string, unknown>), build_sheet: sheet,
      ...(withCopy ? { oem_label_copy: labelCopyOf(ref) } : {}),
    },
    epa_economy: {
      vehicleId: 1, checkedAt: "2026-12-13T00:00:00Z",
      city: ref.epa.city, highway: ref.epa.highway, combined: ref.epa.combined,
      annualFuelCost: ref.epa.annualFuelCost, ghgScore: ref.epa.ghg, fuelType: "Premium",
      co2TailpipeGpm: ref.epa.co2, rangeMiles: null, smogScore: ref.epa.smog, smogStatus: "verified",
    },
    nhtsa_safety: {
      status: "verified", version: NHTSA_SAFETY_VERSION, source: "api.nhtsa.gov", checkedAt: "2026-12-13T00:00:00Z",
      ratings: {
        overall: seat(ref.nhtsa.overall), frontalDriver: seat(ref.nhtsa.frontalDriver), frontalPassenger: seat(ref.nhtsa.frontalPassenger),
        sideFront: seat(ref.nhtsa.sideFront), sideRear: seat(ref.nhtsa.sideRear), rollover: seat(ref.nhtsa.rollover),
      },
      safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [], matchEvidence: "single_variant",
    },
  };
}

export const dealerSettings = (ref: InfinitiQxReference) => {
  const [city, rest] = ref.dealer.cityStateZip.split(", ");
  const [state, zip] = rest.split(" ");
  return { dealer_name: ref.dealer.name, dealer_address: ref.dealer.address, dealer_city: city, dealer_state: state, dealer_zip: zip };
};

