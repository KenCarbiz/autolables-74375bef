// Standalone contract for the MarketPass page view. No imports, so AutoFilm can
// copy this file verbatim. Every value is already formatted where the locked
// customer Passport formats it; a consumer renders these fields and never
// derives a price, a status or a count from anything else.

export const MARKETPASS_PAGE_CONTRACT_VERSION = "marketpass-page-1.0.0" as const;

export interface PvMoney {
  amount: number;
  display: string;
}

export type PvTone = "positive" | "caution" | "neutral";

export interface PvHeader {
  brand: "AutoLabels";
  dealerName: string;
  dealerLogoUrl: string | null;
  dealerAddress: string | null;
  actions: ("save" | "share")[];
}

export interface PvVerifiedTile {
  status: string;
  label: string;
  count: number;
}

export interface PvVerifiedAttention {
  key: string;
  label: string;
  line: string;
  tone: "red" | "amber" | "gray";
  actionLabel: "Review" | "Details";
}

export interface PvVerifiedPassed {
  key: string;
  label: string;
  dealerAttested: boolean;
}

export interface PvVerifiedCard {
  title: string;
  scopeLine: string;
  badge: string | null;
  allVerified: boolean;
  tiles: PvVerifiedTile[];
  attention: PvVerifiedAttention[];
  passed: PvVerifiedPassed[];
  reportLinkLabel: string;
}

export interface PvHero {
  gallery: {
    /** Optional published artwork for this exact VIN. */
    cutoutUrl?: string | null;
    images: string[];
    count: number;
    hasVideo: boolean;
    archivedPhotoNote: string | null;
  };
  identity: {
    conditionLabel: "New" | "Used" | "Certified Pre-Owned";
    title: string;
    vin: string | null;
    mileage: number | null;
    mileageDisplay: string | null;
    stockNumber: string | null;
    trustBadgesDesktop: string[];
    trustBadgesMobile: string[];
  };
  verifiedCard: PvVerifiedCard | null;
}

export interface PvPriceLine {
  key: string;
  role: "anchor" | "discount";
  label: string;
  mobileLabel: string;
  amount: number;
  display: string;
}

export type PvPrice =
  | {
    mode: "breakdown";
    heading: "Today's Sale Price";
    mobileHeading: "Current Price";
    total: PvMoney;
    lines: PvPriceLine[];
    vehicleSellingPrice: PvMoney;
    fee: { label: string; amount: number; display: string } | null;
    totalAdvertisedPrice: PvMoney;
    youSave: PvMoney | null;
    reconciles: boolean;
    /** Additive. What the savings are measured against and whether the dealer fee is inside them. */
    savings?: PvSavingsBasis | null;
  }
  | { mode: "headline"; heading: "Today's Sale Price"; mobileHeading: "Current Price"; total: PvMoney | null }
  | { mode: "last_advertised"; label: string; amount: PvMoney | null; note: string };

export interface PvSavingsBasis {
  anchor: "msrp" | "market_value";
  /** verified_factory_build: the NeoVIN-verified MSRP of this exact build equals the anchor. listing_record: the anchor is the listing's own figure, not verified for this build. */
  anchorSource: "verified_factory_build" | "listing_record";
  anchorAmount: PvMoney;
  /** anchor - Vehicle Selling Price (fee excluded). */
  beforeFees: PvMoney;
  /** anchor - Total Advertised Price (fee included); equals youSave when shown. */
  afterFees: PvMoney;
  feeIncluded: boolean;
  line: string;
}

export interface PvPayment {
  state: "off" | "unavailable" | "available";
  unavailableMessage: string | null;
  monthly: PvMoney | null;
  assumptions: string | null;
  chargesSummary: string | null;
  disclaimer: string | null;
  isCustomized: false;
}

export interface PvAction {
  key: "test_drive" | "reserve" | "value_trade" | "build_payment" | "ask_question" | "documents" | "save" | "share" | "watch_price";
  label: string;
  group: "primary" | "secondary" | "tool" | "utility";
}

export interface PvActionCenter {
  heading: "Customer Action Center";
  price: PvPrice;
  payment: PvPayment;
  taxNote: string | null;
  actions: PvAction[];
  watchPrice: { offered: boolean; formEnabled: boolean };
  dealerCard: { name: string; address: string | null; phone: string | null; availabilityNote: string; meetLabel: string } | null;
  privacyNote: string;
  nextSteps: { key: "reserve" | "test_drive" | "contact" | "print"; label: string }[];
}

export interface PvVerification {
  heading: "Verified Vehicle Data";
  allVerified: boolean;
  totalChecks: number;
  verifiedChecks: number;
  summaryLine: string;
  checks: {
    key: string; name: string; status: string; statusLabel: string;
    /** Additive in 1.0.0; absent from older producers. */
    sourceLabel?: string | null;
    checkedDisplay?: string | null;
    /** Additive in 1.0.0: the check's own evidence sentence, and what the shopper can do next. */
    finding?: string | null;
    nextStep?: string | null;
  }[];
  footnote: string;
}

export interface PvMarketIntelligence {
  unavailable: boolean;
  unavailableMessage: string | null;
  pricePosition: { fraction: number; percent: number; label: string; lowLabel: string; highLabel: string } | null;
  sample: { label: string; count: number | null; caption: string } | null;
  vsMarket: { display: string; caption: string; tone: PvTone } | null;
  estimatedMarketValue: { display: string; caption: string } | null;
  range: { low: PvMoney; average: PvMoney | null; high: PvMoney } | null;
  retrievedLabel: string | null;
  daysListed: { value: number | null; caption: string } | null;
  comparableDaysListed?: { value: number; caption: string } | null;
  /** Additive. current: retrieved inside the TTL; stale: on record but too old to show; unknown: no retrieval date. */
  freshness?: { state: "current" | "stale" | "unknown"; retrievedAt: string | null; retrievedDisplay: string | null; ttlDays: number } | null;
  /** Additive. What range.average is; it is a provider estimate for this VIN, never an arithmetic average. */
  averageLabel?: string | null;
  rangeLabel?: string | null;
  /** Additive. Market days supply from the same retrieval, shown beside days listed. */
  marketDaysSupply?: { value: number; caption: string } | null;
}

export interface PvWarrantyBar {
  key: "bumper_to_bumper" | "powertrain";
  label: string;
  percent: number;
  text: string | null;
}

export interface PvWarranty {
  card: { title: "Warranty"; head: string; sub: string };
  heading: string;
  expired: boolean;
  summary: string | null;
  bars: PvWarrantyBar[];
  coverageRows: { key: string; label: string; sub: string; term: string }[];
  dealerCoverage: {
    title: string; coverage: string; termYears: number | null; termMiles: number | null;
    lifetime: boolean; mode: "included" | "available"; offer: string; disclosure: string;
  }[];
}

export interface PvEquipment {
  card: { title: "Features & Equipment"; head: string; sub: string };
  items: string[];
  count: number;
  availableAccessories: string[];
}

export interface PvHistory {
  card: { title: "History & Ownership"; head: string; sub: string };
  ownerCount: number | null;
  timeline: { when: string; title: string; detail: string }[];
  facts: { key: "owners" | "accidents" | "title"; label: string; sub: string; verified: boolean }[];
}

export interface PvSpecs {
  card: { title: "Specifications"; head: string; sub: string };
  rows: { label: string; value: string }[];
}

export interface PvStrengths {
  heading: "Vehicle Strengths";
  mobileHeading: "Why This Vehicle Checks Out";
  items: string[];
  reportLinkLabel: "Open Full Buying Report";
}

export interface PvSeriesPoint {
  at: string;
  value: number;
}

export interface PvMarketComparison {
  mode: "trend" | "static" | "unavailable";
  unavailableMessage: string | null;
  thisVehicle: PvMoney | null;
  marketValueLabel: string | null;
  marketValue: PvMoney | null;
  diffText: string | null;
  diffTone: PvTone | null;
  diffPercent: number | null;
  listingSeries: PvSeriesPoint[];
  marketSeries: PvSeriesPoint[];
  hasMarketSeries: boolean;
  periodLabel: string | null;
  chartSummary: string | null;
  staticPosition: { fraction: number; percent: number; label: string } | null;
  staticPositionNote: string | null;
  sampleLine: string | null;
  retrievedLine: string | null;
  limitation: string | null;
  /** Additive. Which dated observations the listing line is drawn from; one channel per line. */
  seriesSource?: "feed" | "website" | "listing_history" | null;
  seriesSourceLabel?: string | null;
}

export interface PvSimilarVehicle {
  ref: string;
  title: string;
  trim: string | null;
  miles: number | null;
  distanceMiles: number | null;
  detailLine: string;
  price: PvMoney | null;
  /** Internal destination for approved, published store inventory only. */
  href?: string;
  priceDelta: number;
  priceDeltaLabel: string;
  matchLabel: string;
  image: string | null;
}

export interface PvSimilarVehicles {
  scope?: "store_inventory";
  count: number;
  items: PvSimilarVehicle[];
  emptyHeadline: string | null;
  emptyBody: string | null;
}

export interface PvFuelEconomy {
  heading: string;
  available: boolean;
  note: string;
  source: string | null;
  checkedAt: string | null;
  annualFuelCost: { label: string; amount: PvMoney } | null;
  combinedMpg: number | null;
  cityMpg: number | null;
  highwayMpg: number | null;
  rangeMiles: number | null;
  fuelType: string | null;
}

export interface PvWhyBuy {
  heading: string;
  dealerName: string;
  servingSinceYear: number | null;
  yearsInBusiness: number | null;
  storefrontImageUrl: string | null;
  benefits: string[];
  benefitsDesktop: string[];
  reviewRating: number | null;
  reviewCount: number | null;
  certifications: { name: string; caption: string }[];
  ctaLabel: string;
  ctaLabelDesktop: string;
}

export interface PvConfirmBeforePurchase {
  rows: { title: string; detail: string }[];
  historyReport: { url: string; label: string; providedBy: string | null } | null;
}

export interface PvAbout {
  highlights: { key: string; label: string; sub: string | null }[];
}

export interface PvOverview {
  text: string;
  fullText: string;
  truncated: boolean;
}

export interface PvPhotos {
  heading: "Photos";
  images: string[];
  total: number;
}

export interface PvDocumentLink {
  key: string;
  title: string;
  source: string;
  scope: "VIN-specific" | "Model-level";
  availability: "Available now" | "External source" | "Not yet available";
  url: string;
  external: boolean;
  why: string;
}

export interface PvDocuments {
  windowSticker: {
    title: string;
    description: string;
    verifiedLabel: string;
    format: "PDF";
    updatedAt: string | null;
    updatedDisplay: string | null;
    pdfUrl: string;
    thumbnailUrl: string | null;
    ctaLabel: "View Window Sticker";
  } | null;
  links: PvDocumentLink[];
}

export interface PvAvailability {
  disposition: string;
  purchasable: boolean;
  label: string;
  message: string;
  priceLabel: string;
  asOf: string | null;
  asOfDisplay: string | null;
}

export interface PvStickyRail {
  mobileOnly: true;
  items: { key: string; label: string; primary: boolean }[];
}

export interface PvFooter {
  helpLine: string | null;
  dealerPhone: string | null;
  offeredBy: string | null;
  links: { label: string; path: string }[];
}

/**
 * Where the advertised price came from. Additive in 1.0.0; absent from older
 * producers. "verified" only for a dated check that matched; "conflict" means
 * the rooftop withholds a mismatched price and every price figure in this view
 * is already null; "hidden" means no publishable price.
 */
export interface PvPriceProof {
  state: "verified" | "unverified" | "conflict" | "hidden";
  sourceLabel: string | null;
  checkedAt: string | null;
  checkedDisplay: string | null;
  governmentChargesNote: string | null;
}

/** Public presentation only; both indicators are computed by AutoLabels, never by the consumer. */
export interface PvAssessment {
  rulesStatus: "approved" | "proposed";
  computedAt: string;
  priceFairness: PvAssessmentIndicator & { comparison?: PvPriceComparison | null };
  vehicleConfidence: PvAssessmentIndicator;
}

/**
 * Additive. The one price comparison a layout may print, only when Price
 * Fairness is assessed. Every figure reconciles: price - benchmark = signed
 * delta, and percent = |delta| / benchmark rounded to one decimal.
 */
export interface PvPriceComparison {
  price: PvMoney;
  priceLabel: string;
  benchmark: PvMoney;
  benchmarkLabel: string;
  benchmarkIsEstimate: boolean;
  difference: PvMoney;
  percent: number;
  percentDisplay: string;
  direction: "below" | "above" | "at";
  line: string;
}
export interface PvAssessmentIndicator {
  label: string;
  explanation: string;
  state: string;
  segmentIndex: number | null;
  segments: { index: number; label: string; color: string }[];
  ariaLabel: string;
}

export interface MarketPassPageView {
  contractVersion: typeof MARKETPASS_PAGE_CONTRACT_VERSION;
  audience: "public";
  vin: string;
  slug: string;
  generatedAt: string;
  sourceUpdatedAt: string | null;
  header: PvHeader | null;
  hero: PvHero | null;
  actionCenter: PvActionCenter | null;
  verification: PvVerification | null;
  marketIntelligence: PvMarketIntelligence | null;
  warranty: PvWarranty | null;
  equipment: PvEquipment | null;
  history: PvHistory | null;
  specs: PvSpecs | null;
  strengths: PvStrengths | null;
  marketComparison: PvMarketComparison | null;
  similarVehicles: PvSimilarVehicles | null;
  fuelEconomy: PvFuelEconomy | null;
  whyBuy: PvWhyBuy | null;
  confirmBeforePurchase: PvConfirmBeforePurchase | null;
  about: PvAbout | null;
  overview: PvOverview | null;
  photos: PvPhotos | null;
  documents: PvDocuments | null;
  availability: PvAvailability | null;
  priceProof?: PvPriceProof | null;
  assessment?: PvAssessment | null;
  stickyRail: PvStickyRail | null;
  footer: PvFooter | null;
}

