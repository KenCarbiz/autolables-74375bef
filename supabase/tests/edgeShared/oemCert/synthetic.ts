// SYNTHETIC decode, EPA and NHTSA records for the OEM template certification.
// Every VIN, price, option and rating is invented; none is a provider response
// or a factory document. The records are written in the provider's shape so
// they travel the same path a real Instant VIN decode would.
import { composeInstantVin, type EpaInput, type NhtsaInput } from "../../../functions/instant-vin/contract.ts";
import { NHTSA_SAFETY_VERSION } from "../../../functions/_shared/nhtsaSafety.ts";
import { vinVerdict } from "../../../functions/instant-vin/contract.ts";

export type Fuel = "gasoline" | "diesel" | "hybrid" | "phev" | "ev";

export interface SyntheticSpec {
  make: string;
  model: string;
  trim: string;
  year: number;
  body: string;
  drivetrain: string;
  fuel: Fuel;
}

const NEOVIN_FUEL: Record<Fuel, string> = {
  gasoline: "Premium Unleaded", diesel: "Diesel", hybrid: "Regular Unleaded", phev: "Premium Unleaded / Electric", ev: "Electric",
};
const POWERTRAIN: Record<Fuel, string> = { gasoline: "Combustion", diesel: "Combustion", hybrid: "HEV", phev: "PHEV", ev: "BEV" };
// fueleconomy.gov's own fuelType / atvType wording for each powertrain.
const EPA_FUEL: Record<Fuel, { fuelType: string; atvType: string | null }> = {
  gasoline: { fuelType: "Premium Gasoline", atvType: null },
  diesel: { fuelType: "Diesel", atvType: "Diesel" },
  hybrid: { fuelType: "Regular Gasoline", atvType: "Hybrid" },
  phev: { fuelType: "Premium Gas or Electricity", atvType: "Plug-in Hybrid" },
  ev: { fuelType: "Electricity", atvType: "EV" },
};

/** A syntactically valid VIN (North American check digit computed) derived from a seed. */
export function syntheticVin(seed: number): string {
  const serial = String(100000 + seed).slice(-6);
  for (const c of "0123456789X") {
    const vin = `1SYNTH9V${c}TC${serial}`.replace(/[IOQ]/g, "Z");
    if (vin.length === 17 && vinVerdict(vin).ok) return vin;
  }
  throw new Error(`no synthetic VIN for ${seed}`);
}

export const PRICES = { base: 52000, destination: 1495, options: [["Synthetic Technology Package", "P01", 2400], ["Synthetic Premium Paint", "O02", 695]] as Array<[string, string, number]> };
export const OPTIONS_TOTAL = PRICES.options.reduce((s, o) => s + o[2], 0);
export const TOTAL = PRICES.base + OPTIONS_TOTAL + PRICES.destination;

export interface PayloadOptions {
  standardCount?: number;
  optionCount?: number;
  /** Added to the provider's combined MSRP so it no longer reconciles. */
  totalDelta?: number;
  omit?: string[];
}

export function syntheticPayload(spec: SyntheticSpec, vin: string, o: PayloadOptions = {}): Record<string, unknown> {
  const options: Array<[string, string, number]> = o.optionCount === undefined
    ? PRICES.options
    : Array.from({ length: o.optionCount }, (_, i) => [`Synthetic Factory Option Number ${i + 1}`, `X${String(i).padStart(2, "0")}`, 100]);
  const optionsTotal = options.reduce((s, x) => s + x[2], 0);
  const standard = o.standardCount === undefined
    ? [
      ["Safety", "Forward Emergency Braking"], ["Safety", "Blind Spot Warning"], ["Infotainment", "Synthetic 12 Inch Display"],
      ["Comfort & Convenience", "Dual Zone Climate Control"], ["Exterior", "LED Headlights"], ["Interior", "Heated Front Seats"],
    ]
    : Array.from({ length: o.standardCount }, (_, i) => [["Safety", "Exterior", "Interior", "Comfort & Convenience", "Infotainment"][i % 5], `Synthetic Standard Feature Number ${i + 1} With Descriptive Text`]);
  const payload: Record<string, unknown> = {
    vin, year: String(spec.year), make: spec.make, model: spec.model, trim: spec.trim, version: `${spec.trim} ${spec.drivetrain}`,
    body_type: spec.body, drivetrain: spec.drivetrain, fuel_type: NEOVIN_FUEL[spec.fuel], powertrain_type: POWERTRAIN[spec.fuel],
    engine: spec.fuel === "ev" ? "Electric Motor" : "2.0L I4", engine_size: spec.fuel === "ev" ? "" : "2.0", transmission: "Automatic",
    made_in: "USA", country: "USA", record_source: "build_specs", decode_version: "2", record_confidence: "98",
    msrp: String(PRICES.base), delivery_charges: String(PRICES.destination), installed_options_msrp: String(optionsTotal),
    combined_msrp: String(PRICES.base + optionsTotal + PRICES.destination + (o.totalDelta ?? 0)), msrp_label: "combined_msrp",
    options_packages: options.map((x) => x[1]).join(","),
    installed_options_details: options.map(([name, code, msrp]) => ({
      code, name, msrp: String(msrp), sale_price: String(msrp), type: "O", verified: true, confidence: "High",
    })),
    exterior_color: { code: "SYN", name: "Synthetic Graphite" },
    interior_color: { code: "K", name: "Synthetic Black" },
    features: { STANDARD: standard.map(([category, description]) => ({ category, description, feature_type: category })) },
  };
  for (const k of o.omit ?? []) delete payload[k];
  return payload;
}

export function syntheticEpa(spec: SyntheticSpec): EpaInput {
  const ev = spec.fuel === "ev", phev = spec.fuel === "phev";
  return {
    vehicleId: 90001, matchedOption: `${spec.year} ${spec.make} ${spec.model}`,
    city: ev ? 98 : 21, highway: ev ? 87 : 29, combined: ev ? 93 : 24, annualFuelCost: ev ? 750 : 2450,
    co2TailpipeGpm: ev ? 0 : 371, ghgScore: ev ? 10 : 5, rangeMiles: ev ? 312 : null, ...EPA_FUEL[spec.fuel],
    matchBasis: { matcher_version: "epa-match-v7", powertrain: spec.fuel === "gasoline" || spec.fuel === "diesel" ? "gas" : spec.fuel } as never,
    matcherVersion: "epa-match-v7", smogScore: 6, smogStatus: "verified", feScore: ev ? 10 : 5, fiveYearCostDifference: -1750,
    ...(ev ? { kwhPer100Miles: 36, chargeTimeHours: 9.5, electricRangeMiles: 312, totalRangeMiles: 312, combinedMpge: 93 } : {}),
    ...(phev ? { kwhPer100Miles: 41, chargeTimeHours: 3.5, electricRangeMiles: 33, combinedMpge: 58, gasCombinedMpg: 24 } : {}),
    source: "fueleconomy.gov", checkedAt: "2026-12-22T00:00:00.000Z",
  };
}

export const syntheticNhtsa = (spec: SyntheticSpec): NhtsaInput => ({
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: "2026-12-22T00:00:00.000Z", status: "verified",
  ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 3, rollover: 4 },
  safetyConcerns: [], vehicleIds: [1], vehicleDescriptions: [`${spec.year} ${spec.make} ${spec.model}`], matchEvidence: "single_variant",
});

export interface ComposeOptions extends PayloadOptions {
  epa?: EpaInput;
  nhtsa?: NhtsaInput;
  seed?: number;
}

export function composeSynthetic(spec: SyntheticSpec, o: ComposeOptions = {}) {
  const vin = syntheticVin(o.seed ?? 1);
  return composeInstantVin({
    vin, payload: syntheticPayload(spec, vin, o),
    epa: o.epa === undefined ? syntheticEpa(spec) : o.epa,
    nhtsa: o.nhtsa === undefined ? syntheticNhtsa(spec) : o.nhtsa,
    now: "2026-12-22T00:00:00.000Z", fixture: true,
  });
}

/** One synthetic vehicle per catalog template, keyed by template id. */
export const CATALOG_SPECS: Record<string, SyntheticSpec> = {
  "alfa_romeo_2026_giulia_veloce": { make: "Alfa Romeo", model: "Giulia", trim: "Veloce", year: 2026, body: "Sedan", drivetrain: "AWD", fuel: "gasoline" },
  "aston_martin_2026_vantage_roadster": { make: "Aston Martin", model: "Vantage", trim: "Roadster", year: 2026, body: "Convertible", drivetrain: "RWD", fuel: "gasoline" },
  "bentley_2026_continental_gt_azure": { make: "Bentley", model: "Continental GT", trim: "Azure", year: 2026, body: "Coupe", drivetrain: "AWD", fuel: "phev" },
  "buick_2026_envista_avenir": { make: "Buick", model: "Envista", trim: "Avenir", year: 2026, body: "SUV", drivetrain: "FWD", fuel: "gasoline" },
  "cadillac_2026_escalade_iql_premium_sport": { make: "Cadillac", model: "Escalade IQL", trim: "Premium Sport", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "ev" },
  "chevrolet_2026_silverado_2500_high_country": { make: "Chevrolet", model: "Silverado 2500HD", trim: "High Country", year: 2026, body: "Pickup", drivetrain: "4WD", fuel: "diesel" },
  "chrysler_2026_voyager_lx": { make: "Chrysler", model: "Voyager", trim: "LX", year: 2026, body: "Minivan", drivetrain: "FWD", fuel: "gasoline" },
  "dodge_2026_durango_gt_blacktop": { make: "Dodge", model: "Durango", trim: "GT", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "ford_2026_f250": { make: "Ford", model: "F-250 Super Duty", trim: "Lariat", year: 2026, body: "Pickup", drivetrain: "4WD", fuel: "diesel" },
  "gmc_2026_sierra_3500_denali_ultimate": { make: "GMC", model: "Sierra 3500HD", trim: "Denali Ultimate", year: 2026, body: "Pickup", drivetrain: "4WD", fuel: "diesel" },
  "genesis_2026_gv80_3.5t_prestige": { make: "Genesis", model: "GV80", trim: "3.5T Prestige", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "honda_2026_odyssey_touring": { make: "Honda", model: "Odyssey", trim: "Touring", year: 2026, body: "Minivan", drivetrain: "FWD", fuel: "gasoline" },
  "hyundai_2026_tucson_se_awd": { make: "Hyundai", model: "Tucson", trim: "SE", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "jeep_2026_wrangler_willys_392": { make: "Jeep", model: "Wrangler", trim: "Willys 392", year: 2026, body: "SUV", drivetrain: "4WD", fuel: "gasoline" },
  "kia_2026_sorento_lx": { make: "Kia", model: "Sorento", trim: "LX", year: 2026, body: "SUV", drivetrain: "FWD", fuel: "gasoline" },
  "lamborghini_2026_urus_se": { make: "Lamborghini", model: "Urus", trim: "SE", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "phev" },
  "lincoln_2026_nautilus_premiere": { make: "Lincoln", model: "Nautilus", trim: "Premiere", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "maserati_2026_granturismo_trofeo": { make: "Maserati", model: "GranTurismo", trim: "Trofeo", year: 2026, body: "Coupe", drivetrain: "AWD", fuel: "gasoline" },
  "mercedes_benz_2022_eqs": { make: "Mercedes-Benz", model: "EQS Sedan", trim: "450+", year: 2022, body: "Sedan", drivetrain: "RWD", fuel: "ev" },
  "mercedes_benz_2019_gla_250": { make: "Mercedes-Benz", model: "GLA", trim: "250", year: 2019, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "mitsubishi_2026_outlander_sport_s": { make: "Mitsubishi", model: "Outlander Sport", trim: "S", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "ram_2026_2500_limited": { make: "Ram", model: "2500", trim: "Limited", year: 2026, body: "Pickup", drivetrain: "4WD", fuel: "diesel" },
  "ram_2026_2500_gas": { make: "Ram", model: "2500", trim: "Big Horn", year: 2026, body: "Pickup", drivetrain: "4WD", fuel: "gasoline" },
  "rolls-royce_2026_spectre": { make: "Rolls-Royce", model: "Spectre", trim: "Base", year: 2026, body: "Coupe", drivetrain: "AWD", fuel: "ev" },
  "subaru_2026_forester_wilderness": { make: "Subaru", model: "Forester", trim: "Wilderness", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "infiniti_2026_qx60_sport": { make: "INFINITI", model: "QX60", trim: "Sport", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "lexus_2026_rx_350_awd": { make: "Lexus", model: "RX 350", trim: "Premium", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "nissan_2026_pathfinder_platinum": { make: "Nissan", model: "Pathfinder", trim: "Platinum", year: 2026, body: "SUV", drivetrain: "4WD", fuel: "gasoline" },
  "toyota_2026_4runner_trd_sport": { make: "Toyota", model: "4Runner", trim: "TRD Sport", year: 2026, body: "SUV", drivetrain: "4WD", fuel: "gasoline" },
  "fiat_2025_500e_giorgio_armani": { make: "FIAT", model: "500e", trim: "Giorgio Armani", year: 2025, body: "Hatchback", drivetrain: "FWD", fuel: "ev" },
  "volvo_2025_xc60_b5_awd_plus": { make: "Volvo", model: "XC60", trim: "B5 Plus", year: 2025, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
};

/** Reference-variant masters that are not catalog entries, and makes with no catalog template. */
export const OTHER_SPECS: Record<string, SyntheticSpec> = {
  "hyundai-santa-fe-hybrid": { make: "Hyundai", model: "Santa Fe Hybrid", trim: "SE", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "hybrid" },
  "jeep-grand-cherokee-4xe": { make: "Jeep", model: "Grand Cherokee 4xe", trim: "4xe", year: 2024, body: "SUV", drivetrain: "4WD", fuel: "phev" },
  "chrysler-pacifica-phev": { make: "Chrysler", model: "Pacifica Plug-In Hybrid", trim: "Select", year: 2024, body: "Minivan", drivetrain: "FWD", fuel: "phev" },
  "ford-transit": { make: "Ford", model: "Transit-250", trim: "Cargo", year: 2025, body: "Cargo Van", drivetrain: "RWD", fuel: "gasoline" },
  "mitsubishi-outlander": { make: "Mitsubishi", model: "Outlander", trim: "SE", year: 2025, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "acura-mdx": { make: "Acura", model: "MDX", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "bmw-x5": { make: "BMW", model: "X5", trim: "xDrive40i", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "audi-q5": { make: "Audi", model: "Q5", trim: "Premium", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "mazda-cx5": { make: "Mazda", model: "CX-5", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "vw-atlas": { make: "Volkswagen", model: "Atlas", trim: "SE", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "porsche-macan": { make: "Porsche", model: "Macan", trim: "Base", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "land-rover-defender": { make: "Land Rover", model: "Defender", trim: "S", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "tesla-model-y": { make: "Tesla", model: "Model Y", trim: "Long Range", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "ev" },
  "jaguar-f-pace": { make: "Jaguar", model: "F-Pace", trim: "S", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "gasoline" },
  "lucid-air": { make: "Lucid", model: "Air", trim: "Pure", year: 2026, body: "Sedan", drivetrain: "RWD", fuel: "ev" },
  "toyota-rav4-hybrid": { make: "Toyota", model: "RAV4 Hybrid", trim: "XLE", year: 2026, body: "SUV", drivetrain: "AWD", fuel: "hybrid" },
  "toyota-rav4-hybrid-unnamed": { make: "Toyota", model: "Sienna", trim: "XLE", year: 2026, body: "Minivan", drivetrain: "AWD", fuel: "hybrid" },
};
