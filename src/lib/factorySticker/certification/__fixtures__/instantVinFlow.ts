// Which template fields the instant-vin composer actually fills from a real
// NeoVIN decode. A template can only print what reaches its render data, so a
// field every template prints but the composer never fills is a data-flow gap.

import { composeInstantVin, INSTANT_VIN_DISCLOSURE } from "../../../../../supabase/functions/instant-vin/contract.ts";
import { normalizeForSticker } from "../../../../../supabase/functions/instant-vin/normalize.ts";
import { structuredSheet } from "../../../../../supabase/functions/_shared/neovinSheet.ts";
import { decodedFactsFrom } from "../../../../../supabase/functions/_shared/neovinRecovery.ts";
import type { FactoryStickerRenderData } from "../../render/contract";
import { INFINITI_QX_REFERENCES } from "../../__acceptance__/infinitiQx/references";
import { referenceEpa, referenceNhtsa, PAYLOADS } from "./contentFidelity";

const NOW = "2026-12-22T00:00:00.000Z";

const FLOW_FIELDS: Array<[string, (d: FactoryStickerRenderData) => boolean]> = [
  ["identity", (d) => !!(d.identity.year && d.identity.make && d.identity.model && d.identity.trim)],
  ["exterior_color", (d) => !!d.colors.exterior.name],
  ["interior_color", (d) => !!d.colors.interior.name],
  ["options_and_packages", (d) => d.options.length + d.packages.length > 0],
  ["base_msrp", (d) => d.pricing.baseMsrp !== null],
  ["destination_charge", (d) => d.pricing.destinationCharge !== null],
  ["total_msrp", (d) => d.pricing.totalMsrp !== null],
  ["standard_equipment", (d) => Object.values(d.standardEquipment).some((l) => l.length > 0)],
  ["epa_fuel_economy", (d) => !!d.epa && d.epa.combined !== null],
  ["co2_g_per_mile", (d) => d.epa?.co2TailpipeGpm != null],
  ["greenhouse_gas_rating", (d) => d.epa?.ghgScore != null],
  ["smog_rating", (d) => d.epa?.smogScore != null],
  ["nhtsa", (d) => !!d.safety || d.nhtsaNotRated === true],
  ["warranty", (d) => !!d.warranty],
  ["parts_content", (d) => (d.partsContent?.length ?? 0) > 0],
  ["assembly_point", (d) => !!(d.assembly.city || d.assembly.country)],
  ["instant_vin_disclosure", (d) => d.disclaimers.includes(INSTANT_VIN_DISCLOSURE)],
];

export interface InstantVinFlow {
  method: string;
  vins: number;
  /** Per field: decodes whose composed render data carries it. */
  filled: Record<string, number>;
  /** The hybrid guard: a decode stating a full-hybrid powertrain marks the record hybrid for catalog matching. */
  hybridPowertrain: { composerMarksHybrid: boolean; normalizerMarksHybridWhenGiven: boolean };
}

export function measureInstantVinFlow(): InstantVinFlow {
  const filled: Record<string, number> = Object.fromEntries(FLOW_FIELDS.map(([k]) => [k, 0]));
  for (const ref of INFINITI_QX_REFERENCES) {
    const c = composeInstantVin({ vin: ref.vin, payload: PAYLOADS[ref.vin], epa: referenceEpa(ref), nhtsa: referenceNhtsa(ref), now: NOW });
    const d = c.render?.data;
    if (!d) continue;
    for (const [k, has] of FLOW_FIELDS) if (has(d)) filled[k]++;
  }
  // The same decode as a full hybrid of a make with catalog templates.
  const hev = { ...PAYLOADS[INFINITI_QX_REFERENCES[0].vin], make: "TOYOTA", model: "Camry", trim: "LE", powertrain_type: "HEV", vin: "JTDACACU0T3000016" };
  const composed = composeInstantVin({ vin: hev.vin, payload: hev, epa: null, nhtsa: null, now: NOW });
  const sheet = structuredSheet(hev);
  const listing = {
    vin: hev.vin, ymm: "2027 TOYOTA Camry", trim: "LE", condition: "new",
    mc_attributes: {
      specs_source: "neovin", make: "TOYOTA", powertrain_type: "HEV",
      decoded_facts: decodedFactsFrom(hev, { snapshotId: null, decodedAt: NOW }), build_sheet: sheet,
    },
  };
  return {
    method: "the ten INFINITI decodes (neovin.json.gz) through composeInstantVin with each copy's printed EPA and NHTSA values; a field is filled when the composed render data carries it",
    vins: INFINITI_QX_REFERENCES.length,
    filled,
    hybridPowertrain: {
      composerMarksHybrid: composed.normalized?.data.neovin?.hybridDecode === true,
      normalizerMarksHybridWhenGiven: normalizeForSticker(listing, {}, "", "t").data.neovin?.hybridDecode === true,
    },
  };
}
