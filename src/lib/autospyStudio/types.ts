import type { BuildIdentity } from "@/lib/autospy/match.ts";
import type { MatchTier } from "@/lib/autospy/contracts.ts";

export type Cents = number;

export interface ProspectContact {
  name: string;
  title: string;
  email: string;
  phone: string;
}

export interface StudioDealer {
  id: string;
  name: string;
  city: string;
  state: string;
  oem: string;
  lat: number;
  lng: number;
  rooftopConfirmed: boolean;
  oemConfirmed: boolean;
  /** Internal to the Studio. Never part of a snapshot. */
  contact: ProspectContact | null;
}

export type FeedState = "observed" | "stale" | "no_feed";

export interface StudioCompetitor {
  id: string;
  name: string;
  city: string;
  state: string;
  oem: string;
  lat: number;
  lng: number;
  /** Sample distances exist only in fixture data. */
  distanceMiles: number;
  feed: FeedState;
  lastObservedAt: string | null;
  newVehicleCount: number | null;
}

export interface StudioVehicle {
  vin: string;
  stock: string;
  build: BuildIdentity;
  label: string;
  exterior: string;
  priceCents: Cents;
  imageUrl: string | null;
}

export interface PriceChangeObservation {
  fromCents: Cents;
  toCents: Cents;
  at: string;
}

export interface StudioOffer {
  evidenceId: string;
  rooftopId: string;
  vin: string;
  build: BuildIdentity;
  advertisedCents: Cents;
  observedAt: string;
  lastChange: PriceChangeObservation | null;
  source: string;
  terms: string;
}

export interface ComparisonRow {
  rooftopId: string;
  name: string;
  isSubject: boolean;
  distanceMiles: number | null;
  cents: Cents | null;
  /** Row price minus the subject's price; negative means below the subject. */
  gapCents: Cents | null;
  rank: number | null;
  matched: boolean;
  matchTier: MatchTier | null;
  matchReasons: string[];
  noMatchReason: string | null;
  evidence: StudioOffer | null;
}

export interface VinComparison {
  vin: string;
  label: string;
  subjectCents: Cents;
  rank: number | null;
  denominator: number;
  watchedRivals: number;
  matchedRivals: number;
  lowestRivalCents: Cents | null;
  lowestRivalName: string | null;
  gapToLowestCents: Cents | null;
  basis: "advertised_headline" | "verified_comparable_total";
  state: string;
  /** Ranked rows (subject included) sorted by price, then unranked rows. */
  rows: ComparisonRow[];
  headlineChange: { rivalName: string; change: PriceChangeObservation; belowSubjectCents: Cents } | null;
}

export type CoverageCell = "matched" | "no_match" | "not_observed";

export interface CoverageMatrix {
  rivals: { id: string; name: string }[];
  rows: { vin: string; label: string; cells: CoverageCell[] }[];
}

export interface OutputChoice {
  png: { executive: boolean; vin: boolean; morning: boolean };
  site: boolean;
}

export interface StudioSnapshot {
  schema: "autospy-studio/1";
  id: string;
  fingerprint: string;
  createdAt: string;
  sample: boolean;
  dealer: Omit<StudioDealer, "contact" | "rooftopConfirmed" | "oemConfirmed">;
  competitors: StudioCompetitor[];
  vehicles: StudioVehicle[];
  comparisons: VinComparison[];
  coverage: CoverageMatrix;
  outputs: OutputChoice;
  morning: { date: string; drops: { rivalName: string; label: string; change: PriceChangeObservation }[]; coverageNote: string };
}

export interface StudioDraft {
  demoId: string;
  dealer: StudioDealer;
  competitorIds: string[];
  vins: string[];
  outputs: OutputChoice;
}
