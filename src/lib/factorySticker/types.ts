export type VehicleCondition = "NEW" | "USED" | "CPO" | "DEMO";

export interface StickerVehicle {
  vin: string;
  year: number;
  make: string;
  model: string;
  trim?: string;
  series?: string;
  bodyStyle?: string;
  stockNumber?: string;
  condition: VehicleCondition;
  exteriorColor?: string;
  exteriorColorCode?: string;
  interiorColor?: string;
  interiorColorCode?: string;
  engine?: string;
  transmission?: string;
  drivetrain?: string;
  fuelType?: string;
  /** Verified evidence of CARB medium-duty class (see FactoryStickerRenderData.carbMediumDutyEvidence). */
  carbMediumDutyEvidence?: string;
  /** Title year as a manufacturer label copy prints it ("2027.5"); only from a reviewed copy of this VIN. */
  titleYear?: string;
  /** The copy marks this build as a mid-year change. */
  midYearChange?: boolean;
  /** A full hybrid that EPA names by its gasoline grade. */
  hybrid?: boolean;
}

export type EquipmentCategory =
  | "EXTERIOR"
  | "INTERIOR"
  | "COMFORT_CONVENIENCE"
  | "FUNCTIONAL"
  | "POWERTRAIN"
  | "SAFETY_SECURITY"
  | "TECHNOLOGY"
  | "OTHER";

export type PriceStatus = "PRICED" | "INCLUDED" | "NO_CHARGE" | "UNAVAILABLE";

export interface StandardEquipmentGroup {
  category: EquipmentCategory;
  items: string[];
}

export interface StickerPackage {
  code?: string;
  name: string;
  description?: string;
  price?: number;
  priceStatus: PriceStatus;
  features: string[];
}

export interface StickerOption {
  code?: string;
  name: string;
  description?: string;
  price?: number;
  priceStatus: PriceStatus;
  features?: string[];
}

export interface StickerEquipment {
  standard: StandardEquipmentGroup[];
  packages: StickerPackage[];
  options: StickerOption[];
  /** Port-installed accessories: kept separate from factory-installed
   *  options and from dealer-installed accessories (which never appear
   *  on the factory document). */
  portInstalled?: StickerOption[];
}

export type ReconciliationStatus =
  | "MATCHED"
  | "MINOR_VARIATION"
  | "REVIEW_REQUIRED"
  | "INSUFFICIENT_DATA"
  /** A total calculated from components with no source total to check it against. */
  | "CALCULATED_UNVERIFIED";

export interface StickerPricing {
  currency: "USD";
  baseMsrp?: number;
  packagesTotal?: number;
  optionsTotal?: number;
  factoryInstalledTotal?: number;
  portOptionsTotal?: number;
  destinationCharge?: number;
  /** Federal gas-guzzler tax when applicable and source-backed. */
  gasGuzzlerTax?: number;
  /** Import costs the manufacturer prints as its own line (e.g. Aston Martin); only when the price record states it. */
  importCharge?: number;
  calculatedTotalMsrp?: number;
  sourceReportedTotalMsrp?: number;
  reconciliationDifference?: number;
  reconciliationStatus: ReconciliationStatus;
  /** MSRP audit reason codes (pricing.ts auditFactoryMsrp); absent when there are none. */
  reconciliationReasons?: string[];
}

export type EpaStatus = "VERIFIED" | "UNAVAILABLE" | "NOT_APPLICABLE";
export type NhtsaStatus = "VERIFIED" | "NOT_RATED" | "UNAVAILABLE";

export interface StickerRegulatory {
  epaStatus: EpaStatus;
  cityMpg?: number;
  highwayMpg?: number;
  combinedMpg?: number;
  annualFuelCost?: number;
  gallonsPer100Miles?: number;
  /** Tailpipe CO2 grams per mile exactly as saved from the EPA row. */
  co2TailpipeGpm?: number;
  fiveYearCostDifference?: number;
  /** The cost sentence under the fuel economy box; names the basis of annualFuelCost and fiveYearCostDifference. */
  fuelCostNote?: string;
  greenhouseGasRating?: number;
  smogRating?: number;
  evRangeMiles?: number;
  /** Flexible-fuel driving range on gasoline, from the saved EPA row. */
  gasolineRangeMiles?: number;
  /** Flexible-fuel driving range on E85, from the saved EPA row. */
  e85RangeMiles?: number;
  gasolineCombinedMpg?: number;
  /** Electricity + gasoline combined MPGe of a plug-in hybrid, exactly as saved from the EPA row. */
  combinedMpge?: number;
  kwhPer100Miles?: number;
  /** Hours on a 240V charger, exactly as saved from the EPA row. */
  chargeTimeHours?: number;
  /** Plug-in hybrid all-electric range; evRangeMiles carries the single range of the EPA row. */
  electricRangeMiles?: number;
  /** Total (electricity + gasoline) range of a plug-in hybrid. */
  totalRangeMiles?: number;
  epaClassNote?: string;
  /** The saved EPA row states a flexible-fuel (E85) vehicle. */
  flexFuel?: true;
  epaSourceReference?: string;
  /** ISO time the saved fueleconomy.gov row (and its cost figures) was retrieved. */
  epaRetrievedAt?: string;
  nhtsaStatus: NhtsaStatus;
  overallRating?: number;
  frontalDriverRating?: number;
  frontalPassengerRating?: number;
  sideFrontRating?: number;
  sideRearRating?: number;
  rolloverRating?: number;
  /** Combined category values, for sources that give one frontal and one side rating. */
  frontalRating?: number;
  sideRating?: number;
  /** The ratings come from NHTSA rows in the NeoVIN decode; a category the decode lacks is Not Available. */
  nhtsaDecodeOnly?: boolean;
  nhtsaSourceReference?: string;
}

export interface PartsContentEntry {
  label: string;
  value: string;
  sourceVerified: boolean;
}

export interface StickerFactory {
  assemblyPlant?: string;
  assemblyCountry?: string;
  finalAssemblyPoint?: string;
  transportMethod?: string;
  orderNumber?: string;
  sequenceNumber?: string;
  dealerCode?: string;
  emissionsCode?: string;
  locationCode?: string;
  /** Label model line ("84617-346379 XKJ-P") and option-code string, from a reviewed label copy only. */
  modelLine?: string;
  optionCodes?: string;
  partsContent?: PartsContentEntry[];
}

export interface StickerWarranty {
  basic?: string;
  powertrain?: string;
  corrosion?: string;
  roadside?: string;
  emissions?: string;
  sourceVerified: boolean;
}

export interface StickerDealer {
  tenantId: string;
  name: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  phone?: string;
  website?: string;
  authorizedLogoUrl?: string;
}

export type SourceProvider = "NEOVIN" | "OEM_PDF" | "DEALER_UPLOAD" | "MANUAL_REVIEW";

export type SourceClassification =
  | "ORIGINAL_OEM_DOCUMENT"
  | "OEM_BUILD_DATA"
  | "OEM_INVENTORY_MATCH"
  | "CONFIGURATION_MATCH"
  | "DEALER_VERIFIED";

export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

export type VerificationStatus =
  | "AUTO_VERIFIED"
  | "DEALER_VERIFIED"
  | "REVIEW_REQUIRED"
  | "UNPUBLISHED";

export interface StickerDocument {
  vehicleId: string;
  documentId: string;
  sourceProvider: SourceProvider;
  sourceClassification: SourceClassification;
  confidence: ConfidenceLevel;
  verificationStatus: VerificationStatus;
  generatedAt: string;
  passportUrl: string;
  templateVersion: string;
  rendererVersion: string;
  dataVersion: string;
}

export interface FactoryStickerData {
  vehicle: StickerVehicle;
  equipment: StickerEquipment;
  pricing: StickerPricing;
  regulatory: StickerRegulatory;
  factory: StickerFactory;
  warranty?: StickerWarranty;
  dealer: StickerDealer;
  document: StickerDocument;
}
