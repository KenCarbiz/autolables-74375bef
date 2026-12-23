import { vinCheckDigit } from "@/lib/vinScan";

// What a VIN proves on its own, with no lookup: the model year (position 10,
// with position 7 choosing the 30-year cycle as 49 CFR 565.15 sets it), the
// manufacturer its World Manufacturer Identifier (positions 1-3) is assigned
// to, and whether the check digit holds. Shown the moment a VIN is accepted,
// before inventory or instant-vin answer. A WMI this table does not list is
// shown as its code alone; nothing is guessed.

const YEAR_CODES = "ABCDEFGHJKLMNPRSTVWXY123456789";

/** The manufacturer each WMI is assigned to, and the brands it is used for where they share one. */
const WMI: Record<string, string> = {
  // Nissan; INFINITI shares 5N1, JN1 and JN8 with Nissan.
  "1N4": "Nissan", "1N6": "Nissan", "3N1": "Nissan", "3N6": "Nissan", "5N1": "Nissan", "JN1": "Nissan", "JN6": "Nissan", "JN8": "Nissan",
  JNK: "Nissan (INFINITI)", JNR: "Nissan (INFINITI)",
  "1HG": "Honda", "2HG": "Honda", "2HK": "Honda", "5FN": "Honda", "5J6": "Honda", "7FA": "Honda", "19X": "Honda", JHM: "Honda", JHL: "Honda",
  "19U": "Honda (Acura)", "5J8": "Honda (Acura)", JH4: "Honda (Acura)",
  "4T1": "Toyota", "4T3": "Toyota", "5TD": "Toyota", "5TF": "Toyota", "2T1": "Toyota", "2T3": "Toyota", "5YF": "Toyota",
  JTD: "Toyota", JTE: "Toyota", JTM: "Toyota", JTN: "Toyota",
  JTH: "Toyota (Lexus)", JTJ: "Toyota (Lexus)", "2T2": "Toyota (Lexus)", "58A": "Toyota (Lexus)",
  "1FA": "Ford", "1FM": "Ford", "1FT": "Ford", "1FD": "Ford", "3FA": "Ford", "3FM": "Ford", NM0: "Ford",
  "1LN": "Ford (Lincoln)", "2LM": "Ford (Lincoln)", "3LN": "Ford (Lincoln)", "5LM": "Ford (Lincoln)",
  "1G1": "General Motors (Chevrolet)", "2G1": "General Motors (Chevrolet)", "1GC": "General Motors (Chevrolet)", "3GC": "General Motors (Chevrolet)",
  "1GN": "General Motors (Chevrolet)", "3GN": "General Motors (Chevrolet)", KL7: "General Motors (Chevrolet)",
  "1GT": "General Motors (GMC)", "3GT": "General Motors (GMC)", "1GK": "General Motors (GMC)",
  "1GY": "General Motors (Cadillac)", "1G6": "General Motors (Cadillac)",
  "1G4": "General Motors (Buick)", KL4: "General Motors (Buick)",
  // FCA US builds Chrysler, Dodge, Jeep and Ram under the same WMIs.
  "1C3": "Stellantis (FCA US)", "1C4": "Stellantis (FCA US)", "1C6": "Stellantis (FCA US)", "2C3": "Stellantis (FCA US)", "2C4": "Stellantis (FCA US)",
  "3C4": "Stellantis (FCA US)", "3C6": "Stellantis (FCA US)", "1J4": "Stellantis (FCA US)", ZAC: "Stellantis (FCA US)",
  ZAR: "Alfa Romeo", ZAM: "Maserati", ZHW: "Lamborghini", ZFF: "Ferrari",
  KMH: "Hyundai", KM8: "Hyundai", "5NM": "Hyundai", "5NP": "Hyundai",
  KNA: "Kia", KND: "Kia", "5XX": "Kia", "5XY": "Kia", "3KP": "Kia",
  JF1: "Subaru", JF2: "Subaru", "4S3": "Subaru", "4S4": "Subaru",
  JA3: "Mitsubishi", JA4: "Mitsubishi",
  JM1: "Mazda", JM3: "Mazda",
  WDB: "Mercedes-Benz", WDC: "Mercedes-Benz", WDD: "Mercedes-Benz", W1K: "Mercedes-Benz", W1N: "Mercedes-Benz", "4JG": "Mercedes-Benz", "55S": "Mercedes-Benz",
  WBA: "BMW", WBS: "BMW", WBX: "BMW", "5UX": "BMW", "5YM": "BMW",
  WVW: "Volkswagen", WVG: "Volkswagen", "3VW": "Volkswagen", "1VW": "Volkswagen",
  WAU: "Audi", WA1: "Audi", WP0: "Porsche", WP1: "Porsche",
  YV1: "Volvo", YV4: "Volvo", "7JR": "Volvo",
  "5YJ": "Tesla", "7SA": "Tesla",
  SCB: "Bentley", SCF: "Aston Martin", SCA: "Rolls-Royce", SAJ: "Jaguar", SAL: "Land Rover",
};

/** Page sizes (points) of the approved templates, by the manufacturer above; vinFacts.test.ts checks them against the template registry. */
export const LETTER_LANDSCAPE = { width: 792, height: 612 } as const;
export const TABLOID_LANDSCAPE = { width: 1224, height: 792 } as const;
const PAGE_BY_MANUFACTURER: Record<string, { width: number; height: number }> = {
  Nissan: LETTER_LANDSCAPE,
  "Nissan (INFINITI)": LETTER_LANDSCAPE,
  Honda: LETTER_LANDSCAPE,
  "Mercedes-Benz": LETTER_LANDSCAPE,
  Bentley: { width: 1159.29, height: 697.01 },
};

export interface VinFacts {
  vin: string;
  wmi: string;
  /** Null when this screen's table does not list the WMI. */
  manufacturer: string | null;
  /** The model year, or null when position 10 fits two cycles that both could be current. */
  modelYear: number | null;
  /** Every year position 10 can stand for, latest first. */
  yearCandidates: number[];
  /** "passed" for a North American WMI whose check digit holds; "not_applicable" elsewhere. */
  checkDigit: "passed" | "not_applicable";
  /** The page the sticker is likely drawn on, so its frame is sized before the drawing arrives. */
  page: { width: number; height: number };
}

export function modelYearOf(vin: string, now: Date = new Date()): { year: number | null; candidates: number[] } {
  const v = vin.toUpperCase();
  const i = YEAR_CODES.indexOf(v[9] ?? "");
  if (v.length !== 17 || i < 0) return { year: null, candidates: [] };
  const early = 1980 + i;
  const late = early + 30;
  const latest = now.getUTCFullYear() + 1;
  const candidates = [late, early].filter((y) => y <= latest);
  // From model year 2010 position 7 carries a letter; before it, a digit.
  const byCycle = /[A-Z]/.test(v[6]) ? late : early;
  return { year: candidates.includes(byCycle) ? byCycle : candidates.length === 1 ? candidates[0] : null, candidates };
}

/** The facts a 17-character VIN that passed validation proves by itself. */
export function vinFacts(vin: string, now: Date = new Date()): VinFacts {
  const v = vin.toUpperCase();
  const wmi = v.slice(0, 3);
  const manufacturer = WMI[wmi] ?? null;
  const { year, candidates } = modelYearOf(v, now);
  return {
    vin: v,
    wmi,
    manufacturer,
    modelYear: year,
    yearCandidates: candidates,
    checkDigit: vinCheckDigit(v) === "passed" ? "passed" : "not_applicable",
    page: (manufacturer && PAGE_BY_MANUFACTURER[manufacturer]) || TABLOID_LANDSCAPE,
  };
}

export const knownWmis = (): Readonly<Record<string, string>> => WMI;
export const pageByManufacturer = (): Readonly<Record<string, { width: number; height: number }>> => PAGE_BY_MANUFACTURER;
