// Ten INFINITI informational window-sticker copies (QX60, QX65, QX80; model
// years 2026, 2027 and 2027.5) that Ken supplied on 13 Dec 2026, transcribed
// by eye from the rendered PDFs (the text layer holds only the watermark).
// Every copy is INFINITI-issued, watermarked "Unofficial Copy" and footed
// "Not actual Monroney Label": they are reference evidence for these exact
// VINs, never defaults for any other vehicle. The PDFs themselves are not in
// the repository; sourceSha256 names each one.
//
// neovin.json.gz holds the MarketCheck NeoVIN decode of each VIN (the
// `data` object of the response, one call per VIN on 13 Dec 2026), keyed by VIN.

export interface ReferenceOption {
  name: string;
  /** Printed price; null where the copy prints no amount on the line. */
  price: number | null;
  contents: string[];
}

/** NHTSA star value as printed; null = "Not Rated". */
export type Stars = number | null;

export interface InfinitiQxReference {
  vin: string;
  sourceSha256: string;
  /** Year as printed in the title (2027.5 is a mid-year revision). */
  titleYear: string;
  model: "QX60" | "QX65" | "QX80";
  titleTrim: string;
  /** Column 1 opens with "MID-YEAR CHANGE" on the copy. */
  midYearChange: boolean;
  baseMsrp: number;
  options: ReferenceOption[];
  destination: number;
  total: number;
  epa: {
    combined: number; city: number; highway: number; gallonsPer100: number;
    annualFuelCost: number; fiveYearSpend: number; ghg: number; smog: number; co2: number;
    averageMpg: number; averageFiveYearCost: number; pricePerGallon: number;
  };
  nhtsa: { overall: Stars; frontalDriver: Stars; frontalPassenger: Stars; sideFront: Stars; sideRear: Stars; rollover: Stars };
  /** QX60/QX65 print the parts-content box; QX80 prints a DELIVERY box instead. */
  partsContent: { usCanadian: string; majorSources: string } | null;
  finalAssembly: string;
  engineOrigin: string | null;
  transmissionOrigin: string | null;
  dealer: { name: string; address: string; cityStateZip: string };
  exterior: string;
  interior: string;
  emissions: string;
  modelLine: string;
  optionCodes: string;
  transportMethod: string;
}

const QX60_EPA = { combined: 24, city: 21, highway: 27, gallonsPer100: 4.2, annualFuelCost: 2450, fiveYearSpend: 4250, ghg: 5, smog: 5, co2: 378, averageMpg: 29, averageFiveYearCost: 8000, pricePerGallon: 3.95 };
const QX65_EPA = { combined: 22, city: 20, highway: 26, gallonsPer100: 4.5, annualFuelCost: 2700, fiveYearSpend: 5500, ghg: 4, smog: 5, co2: 404, averageMpg: 29, averageFiveYearCost: 8000, pricePerGallon: 3.95 };
const QX80_2027_EPA = { combined: 17, city: 16, highway: 19, gallonsPer100: 5.9, annualFuelCost: 3500, fiveYearSpend: 9500, ghg: 3, smog: 5, co2: 621, averageMpg: 29, averageFiveYearCost: 8000, pricePerGallon: 3.95 };
const QX80_2026_EPA = { combined: 17, city: 16, highway: 19, gallonsPer100: 5.9, annualFuelCost: 3650, fiveYearSpend: 9750, ghg: 3, smog: 5, co2: 622, averageMpg: 29, averageFiveYearCost: 8500, pricePerGallon: 4.15 };

const NOT_RATED = { overall: null, frontalDriver: null, frontalPassenger: null, sideFront: null, sideRear: null, rollover: null };
const FOUR_STAR_FRONTAL = { overall: null, frontalDriver: 4, frontalPassenger: 4, sideFront: null, sideRear: null, rollover: 4 };

const QX60_PARTS = { usCanadian: "40%", majorSources: "MEXICO: 20%" };
const QX65_PARTS = { usCanadian: "45%", majorSources: "MEXICO: 15%" };
const SMYRNA = "SMYRNA, TN., USA";
const HARTE = { name: "HARTE INFINITI, INC.", address: "150 WESTON STREET", cityStateZip: "HARTFORD, CT 06120" };

const CARGO_QX65 = ["Reversible Cargo Area Protector", "Cargo Net", "Clear Rear Bumper Protector", "Medic Kit"];
const CARGO_QX60 = ["Reversible Cargo Area Protector", "Cargo Net", "Underfloor Storage Dividers", "Medic Kit", "Clear Rear Bumper Protector"];
const CARGO_QX60_DARK = ["Reversible Cargo Area Protector", "Cargo Net", "Underfloor Storage Dividers", "Medic Kit", "Black Rear Bumper Protector"];

export const INFINITI_QX_REFERENCES: readonly InfinitiQxReference[] = [
  {
    vin: "5N1AC0EX8VC610764", sourceSha256: "13d15f63a79f1c4675edc92e1fdea871cb88d1a4e26c0f8f4ca7241f2be0fefd",
    titleYear: "2027", model: "QX65", titleTrim: "LUXE AWD", midYearChange: true,
    baseMsrp: 53990,
    options: [
      { name: "CARGO PACKAGE", price: 365, contents: CARGO_QX65 },
      { name: "SPLASH GUARDS", price: 220, contents: [] },
    ],
    destination: 1575, total: 56150, epa: QX65_EPA, nhtsa: FOUR_STAR_FRONTAL,
    partsContent: QX65_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: HARTE, exterior: "BLACK OBSIDIAN", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "85017-610764 KH3-G", optionCodes: "C-C03M92B10G01L11S55", transportMethod: "TRUCK",
  },
  {
    vin: "5N1AC0FX8VC613601", sourceSha256: "bb413df3184235e42f9984dbe540c74d189b1ef886b2bde86caa9777e2680a2e",
    titleYear: "2027", model: "QX65", titleTrim: "SPORT AWD", midYearChange: true,
    baseMsrp: 55690,
    options: [
      { name: "PREMIUM PACKAGE", price: 1800, contents: ["Smart Rear View Mirror+", "Head Up Display (HUD)", "Motion Activated Liftgate+", "Tow Hitch Member, Pre-Harness & Trailer Harness Plug", "Trailer Sway Control"] },
      { name: "BLACK ROOF RAIL CROSSBARS", price: 490, contents: [] },
      { name: "CARGO PACKAGE", price: 365, contents: CARGO_QX65 },
      { name: "SPLASH GUARDS", price: 220, contents: [] },
      { name: "PREMIUM PAINT", price: 695, contents: [] },
    ],
    destination: 1575, total: 60835, epa: QX65_EPA, nhtsa: FOUR_STAR_FRONTAL,
    partsContent: QX65_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: { name: "RAMSEY INFINITI, INC.", address: "145 N. RAMAPO VALLEY RD", cityStateZip: "MAHWAH, NJ 07430" },
    exterior: "HARBOR GRAY", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "85117-613601 KBY-G", optionCodes: "D-C03P01B92M92B10E10G01L11S55", transportMethod: "TRUCK",
  },
  {
    vin: "5N1AC0JY4VC613899", sourceSha256: "eaadcad57e367c232100fe1dcbf2cf3e7fc057976d122e9a940e4a5483f357fe",
    titleYear: "2027", model: "QX65", titleTrim: "AUTOGRAPH AWD", midYearChange: true,
    baseMsrp: 62590,
    options: [
      { name: "TECHNOLOGY PACKAGE", price: 3700, contents: ["ProPILOT Assist 2.1+/++/+++ w/ 3-Year Trial", "3D Around View® Monitor w/ Spin Capability+", "Tow Hitch Member, Pre-Harness & Trailer Harness Plug", "Trailer Sway Control"] },
      { name: "BLACK ROOF RAIL CROSSBARS", price: 490, contents: [] },
      { name: "CARGO PACKAGE", price: 365, contents: CARGO_QX65 },
      { name: "SPLASH GUARDS", price: 220, contents: [] },
      { name: "PREMIUM PAINT", price: 1695, contents: [] },
    ],
    destination: 1575, total: 70635, epa: QX65_EPA, nhtsa: FOUR_STAR_FRONTAL,
    partsContent: QX65_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: HARTE, exterior: "2T DEEP EMRD", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "85217-613899 YCF-G", optionCodes: "D-C03F01B92M92B10E08G01K11L11S55", transportMethod: "TRUCK",
  },
  {
    vin: "5N1AL1F86VC331178", sourceSha256: "42a7a16523eb77c5c44dd82ce5898e07d42584ed254e870c2fbd4b0a12a40b83",
    titleYear: "2027", model: "QX60", titleTrim: "LUXE AWD", midYearChange: false,
    baseMsrp: 59390,
    options: [
      { name: "CARGO PACKAGE", price: 455, contents: CARGO_QX60 },
      { name: "SPLASH GUARDS", price: 250, contents: [] },
      { name: "PREMIUM PAINT", price: 695, contents: [] },
    ],
    destination: 1545, total: 62335, epa: QX60_EPA, nhtsa: NOT_RATED,
    partsContent: QX60_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: HARTE, exterior: "MOONBOW BLUE", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "84217-331178 KCG-G", optionCodes: "B-C03M92B10E10L11S55", transportMethod: "TRUCK",
  },
  {
    vin: "5N1AL1F99VC350574", sourceSha256: "95b83556909075743026658149ce429aaffcfe1a90900baa07e1afe8272ea4e2",
    titleYear: "2027", model: "QX60", titleTrim: "SPORT AWD", midYearChange: false,
    baseMsrp: 62390,
    options: [
      { name: "INFINITI RADIANT® DARK ILLUMINATED KICK PLATES w/ PASS-THRU LIGHTING", price: 630, contents: [] },
      { name: "BLACK ROOF RAIL CROSSBARS", price: 505, contents: [] },
      { name: "CARGO PACKAGE - Dark", price: 455, contents: CARGO_QX60_DARK },
      { name: "SPLASH GUARDS", price: 250, contents: [] },
    ],
    destination: 1575, total: 65805, epa: QX60_EPA, nhtsa: FOUR_STAR_FRONTAL,
    partsContent: QX60_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: HARTE, exterior: "GRAPHITE SHADOW", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "84417-350574 KAD-G", optionCodes: "D-C03N94B94M93B10L12S55", transportMethod: "TRUCK",
  },
  {
    vin: "5N1AL1HZ6VC346379", sourceSha256: "1bbcf39785c975bb0b73e6687bc4d63736e2e044f1231eb0e4bf621638a1cf27",
    titleYear: "2027", model: "QX60", titleTrim: "AUTOGRAPH AWD", midYearChange: false,
    baseMsrp: 66890,
    options: [
      { name: "TECHNOLOGY PACKAGE", price: 3150, contents: ["ProPILOT Assist 2.1+/++/+++ w/ 3-Year Trial", "3D Around View® Monitor w/ Spin Capability+", "Fixed 2nd Row Center Console+"] },
      { name: "BLACK ROOF RAIL CROSSBARS", price: 505, contents: [] },
      { name: "INFINITI RADIANT® DARK ILLUMINATED CARGO SCUFF PLATES", price: 470, contents: [] },
      { name: "CARGO PACKAGE - Dark", price: 455, contents: CARGO_QX60_DARK },
      { name: "SPLASH GUARDS", price: 250, contents: [] },
      { name: "PREMIUM PAINT", price: 1900, contents: [] },
    ],
    destination: 1575, total: 75195, epa: QX60_EPA, nhtsa: NOT_RATED,
    partsContent: QX60_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: HARTE, exterior: "2T RAD WHT", interior: "SADDLE BROWN", emissions: "50 STATE EMISSIONS",
    modelLine: "84617-346379 XKJ-P", optionCodes: "C-F01C03B94N96M93B10E07K11L12S55", transportMethod: "TRUCK",
  },
  {
    vin: "5N1AL1HZ8VC350739", sourceSha256: "f873a58b34938db13b18d5c436a0ad60fbddfbb5521c5d4139097153ab6d867e",
    titleYear: "2027", model: "QX60", titleTrim: "AUTOGRAPH AWD", midYearChange: false,
    baseMsrp: 66890,
    options: [
      { name: "BLACK ROOF RAIL CROSSBARS", price: 505, contents: [] },
      { name: "INFINITI RADIANT® DARK ILLUMINATED CARGO SCUFF PLATES", price: 470, contents: [] },
      { name: "CARGO PACKAGE - Dark", price: 455, contents: CARGO_QX60_DARK },
      { name: "SPLASH GUARDS", price: 250, contents: [] },
      { name: "PREMIUM PAINT", price: 1900, contents: [] },
    ],
    destination: 1575, total: 72045, epa: QX60_EPA, nhtsa: FOUR_STAR_FRONTAL,
    partsContent: QX60_PARTS, finalAssembly: SMYRNA, engineOrigin: "JAPAN", transmissionOrigin: "US",
    dealer: { name: "INFINITI OF WHITE PLAINS", address: "235 TARRYTOWN RD", cityStateZip: "WHITE PLAINS, NY 10607" },
    exterior: "2T RAD WHT", interior: "SADDLE BROWN", emissions: "50 STATE EMISSIONS",
    modelLine: "84617-350739 XKJ-P", optionCodes: "D-C03B94N96M93B10E07K11L12S55", transportMethod: "TRUCK",
  },
  {
    vin: "JN8AZ3BE9V9730002", sourceSha256: "101390ddf9d080c9a6687505d2cfce1dc9d88dbc79f35f3e71e40e4fc720a9c3",
    titleYear: "2027", model: "QX80", titleTrim: "LUXE 4WD", midYearChange: false,
    baseMsrp: 94590,
    options: [
      { name: "ProPILOT ASSIST 2.1 w/ 3-YEAR TRIAL++/+++", price: 3300, contents: ["ProPILOT Assist 2.1 with Information Support Lighting+", "Personalized Ambient Lighting (64 Colors)+"] },
      { name: "SPLIT BENCH SEAT PACKAGE", price: null, contents: ["2nd-Row 40/20/40-Split Folding Bench Seat with Manual Slide & Recline+", "Center Armrest with 2 Cupholders+"] },
      { name: "INFINITI RADIANT® SILVER ILLUMINATED KICK PLATES+", price: 580, contents: [] },
      { name: "USB CHARGING CABLE SET", price: 95, contents: [] },
      { name: "PREMIUM PAINT", price: 900, contents: [] },
    ],
    destination: 2245, total: 101710, epa: QX80_2027_EPA, nhtsa: NOT_RATED,
    partsContent: null, finalAssembly: "ELIZABETH", engineOrigin: null, transmissionOrigin: null,
    dealer: HARTE, exterior: "RADIANT WHITE", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "83217-730002 QBE-G", optionCodes: "C-P01X01N10H92E09B11C03S55", transportMethod: "TRUCK",
  },
  {
    vin: "JN8AZ3CC5T9624253", sourceSha256: "880a77fc7eca936442b3dd5a51fb3e8fdf5acd3825694b92852314ea6feb41e5",
    titleYear: "2026", model: "QX80", titleTrim: "AUTOGRAPH 4WD", midYearChange: false,
    baseMsrp: 111500,
    options: [
      { name: "PREMIUM CARGO PACKAGE", price: 845, contents: ["Carpeted Cargo Area Protector", "Cargo Blocks/Stabilizers", "Console Net", "Soft Sided Cargo Cooler", "Cargo Shelf/Barrier"] },
      { name: "SPLASH GUARDS", price: 425, contents: [] },
      { name: "PREMIUM TWO-TONE PAINT", price: 1900, contents: [] },
    ],
    destination: 2190, total: 116860, epa: QX80_2026_EPA, nhtsa: NOT_RATED,
    partsContent: null, finalAssembly: "ELIZABETH", engineOrigin: null, transmissionOrigin: null,
    dealer: HARTE, exterior: "2T RADIANT WHIT", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "83616-624253 XKJ-G", optionCodes: "E-M93B92E07B11C03S55", transportMethod: "TRUCK",
  },
  {
    vin: "JN8AZ3DB4V9470496", sourceSha256: "d2074fb90f48c7bcd838e7fd237f340e07f0f45c089b8c8152a901cd71ea9ca4",
    titleYear: "2027.5", model: "QX80", titleTrim: "SPORT 4WD", midYearChange: false,
    baseMsrp: 102590,
    options: [
      { name: "DARK EXTERIOR PACKAGE", price: 1085, contents: ["Dark Rear Bumper Protector", "Black Roof Rail Crossbars"] },
      { name: "PREMIUM CARGO PACKAGE", price: 870, contents: ["Carpeted Cargo Area Protector", "Console Net", "Soft Sided Cargo Cooler", "Cargo Shelf/Barrier"] },
      { name: "SPLASH GUARDS", price: 430, contents: [] },
      { name: "PREMIUM TWO-TONE PAINT", price: 1695, contents: [] },
    ],
    destination: 2275, total: 108945, epa: QX80_2027_EPA, nhtsa: NOT_RATED,
    partsContent: null, finalAssembly: "ELIZABETH", engineOrigin: null, transmissionOrigin: null,
    dealer: HARTE, exterior: "2T DYNAMIC META", interior: "GRAPHITE", emissions: "50 STATE EMISSIONS",
    modelLine: "86417-470496 XLF-G", optionCodes: "D-B97M93B92E08B11C03S55", transportMethod: "TRUCK",
  },
];
