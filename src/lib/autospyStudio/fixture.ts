import type { BuildIdentity } from "@/lib/autospy/match.ts";
import type { StudioCompetitor, StudioDealer, StudioOffer, StudioVehicle } from "./types";

// SAMPLE DATA. Every name, distance, price, timestamp and VIN below is a
// fixture for the Demo Studio. Locations are approximate placeholders and
// distances are sample values; nothing here is observed market evidence.
export const FIXTURE_LABEL = "Sample data";
export const FIXTURE_AS_OF = "2026-12-11T11:40:00Z";

export const FIXTURE_DEALERS: StudioDealer[] = [
  {
    id: "dlr-scranton-norwich",
    name: "Scranton Chevrolet of Norwich",
    city: "Norwich",
    state: "CT",
    oem: "Chevrolet",
    lat: 41.5243,
    lng: -72.0759,
    rooftopConfirmed: true,
    oemConfirmed: true,
    contact: { name: "Sample Contact", title: "General Manager", email: "prospect@example.com", phone: "(555) 010-0100" },
  },
  {
    id: "dlr-sample-two-store",
    name: "Sample Chevrolet Buick GMC",
    city: "Sampleville",
    state: "CT",
    oem: "Chevrolet",
    lat: 41.6,
    lng: -72.2,
    rooftopConfirmed: false,
    oemConfirmed: false,
    contact: null,
  },
];

const c = (id: string, name: string, lat: number, lng: number, distanceMiles: number, feed: StudioCompetitor["feed"], newVehicleCount: number | null): StudioCompetitor => ({
  id, name, city: "", state: "CT", oem: "Chevrolet", lat, lng, distanceMiles, feed,
  lastObservedAt: feed === "no_feed" ? null : feed === "stale" ? "2026-12-07T09:15:00Z" : FIXTURE_AS_OF,
  newVehicleCount,
});

export const FIXTURE_COMPETITORS: StudioCompetitor[] = [
  c("rv-colonial", "Colonial Chevrolet", 41.43, -72.11, 8.6, "observed", 142),
  c("rv-bob-valenti", "Bob Valenti Chevrolet", 41.36, -71.97, 13.1, "observed", 188),
  c("rv-vachon", "Vachon Chevrolet", 41.71, -72.21, 15.4, "observed", 117),
  c("rv-grossman", "Grossman Chevrolet", 41.29, -72.37, 24.8, "observed", 96),
  c("rv-cargill", "Cargill Chevrolet", 41.91, -71.91, 27.2, "observed", 131),
  c("rv-sample-f", "Sample Chevrolet F", 41.56, -72.65, 31.9, "stale", 74),
  c("rv-sample-g", "Sample Chevrolet G", 41.38, -71.83, 18.3, "no_feed", null),
  c("rv-sample-h", "Sample Chevrolet H", 41.77, -71.69, 29.5, "observed", 63),
];

export const DEFAULT_COMPETITOR_IDS = ["rv-colonial", "rv-bob-valenti", "rv-vachon", "rv-grossman", "rv-cargill"];

const b = (model: string, trim: string, drivetrain: string, powertrain: string, body: string): BuildIdentity => ({
  year: 2026, make: "Chevrolet", model, trim, drivetrain, powertrain, body, options: null,
});

export const SILVERADO_VIN = "3GCUDDED4TG102187";

export const FIXTURE_VEHICLES: StudioVehicle[] = [
  { vin: SILVERADO_VIN, stock: "S2187", build: b("Silverado 1500", "LT", "4WD", "2.7L Turbo", "Crew Cab"), label: "2026 Silverado 1500 LT 4WD", exterior: "Summit White", priceCents: 4_999_500, imageUrl: null },
  { vin: "3GNAXUEG2TL104412", stock: "E4412", build: b("Equinox", "LT", "AWD", "1.5L Turbo", "SUV"), label: "2026 Equinox LT AWD", exterior: "Mosaic Black", priceCents: 3_299_000, imageUrl: null },
  { vin: "1GNEVHKW5TJ106630", stock: "T6630", build: b("Traverse", "LT", "AWD", "2.5L Turbo", "SUV"), label: "2026 Traverse LT AWD", exterior: "Sterling Gray", priceCents: 4_689_500, imageUrl: null },
  { vin: "1GNSKNKD8TR108854", stock: "H8854", build: b("Tahoe", "LT", "4WD", "5.3L V8", "SUV"), label: "2026 Tahoe LT 4WD", exterior: "Black", priceCents: 6_749_000, imageUrl: null },
  { vin: "1GCPTCEK3T1110973", stock: "C0973", build: b("Colorado", "LT", "4WD", "2.7L Turbo", "Crew Cab"), label: "2026 Colorado LT 4WD", exterior: "Radiant Red", priceCents: 4_199_500, imageUrl: null },
  { vin: "KL77LJE21TC112318", stock: "X2318", build: b("Trax", "LT", "FWD", "1.2L Turbo", "SUV"), label: "2026 Trax LT", exterior: "Cacti Green", priceCents: 2_449_500, imageUrl: null },
  { vin: "KL79MRSL7TB114205", stock: "B4205", build: b("Trailblazer", "LT", "AWD", "1.3L Turbo", "SUV"), label: "2026 Trailblazer LT AWD", exterior: "Nitro Yellow", priceCents: 2_879_000, imageUrl: null },
];

export const DEFAULT_VINS = FIXTURE_VEHICLES.slice(0, 5).map((v) => v.vin);

const TERMS = "Advertised price before tax, title and registration. Dealer documentation fee and conditional rebates not verified.";

let seq = 0;
const o = (rooftopId: string, subject: StudioVehicle, vinSuffix: string, cents: number, build: Partial<BuildIdentity> = {}, change: [number, number, string] | null = null, observedAt = FIXTURE_AS_OF): StudioOffer => ({
  evidenceId: `ev-${++seq}`,
  rooftopId,
  vin: subject.vin.slice(0, 11) + vinSuffix,
  build: { ...subject.build, ...build },
  advertisedCents: cents,
  observedAt,
  lastChange: change ? { fromCents: change[0], toCents: change[1], at: change[2] } : null,
  source: "Dealer website listing (sample)",
  terms: TERMS,
});

const [silverado, equinox, traverse, tahoe, colorado, trax, trailblazer] = FIXTURE_VEHICLES;

export const FIXTURE_OFFERS: StudioOffer[] = [
  o("rv-colonial", silverado, "903311", 4_890_000, {}, [5_040_000, 4_890_000, "2026-12-11T06:10:00Z"]),
  o("rv-bob-valenti", silverado, "905520", 4_950_000, {}, [4_999_500, 4_950_000, "2026-12-08T13:25:00Z"]),
  o("rv-vachon", silverado, "907714", 5_049_000),
  o("rv-grossman", silverado, "909002", 5_099_500, {}, [5_149_500, 5_099_500, "2026-12-06T10:05:00Z"]),
  o("rv-cargill", silverado, "911846", 4_780_000, { drivetrain: "2WD" }),
  o("rv-sample-h", silverado, "913377", 5_019_000),

  o("rv-colonial", equinox, "201144", 3_249_000, {}, [3_299_000, 3_249_000, "2026-12-10T07:50:00Z"]),
  o("rv-bob-valenti", equinox, "203381", 3_319_500),
  o("rv-vachon", equinox, "205610", 3_289_000),
  o("rv-grossman", equinox, "207722", 3_339_000),

  o("rv-colonial", traverse, "301906", 4_729_000),
  o("rv-bob-valenti", traverse, "303018", 4_649_500, {}, [4_729_500, 4_649_500, "2026-12-09T15:40:00Z"]),
  o("rv-cargill", traverse, "305577", 4_699_000),

  o("rv-vachon", tahoe, "401260", 6_799_000),
  o("rv-grossman", tahoe, "403318", 6_689_000, {}, [6_789_000, 6_689_000, "2026-12-11T05:30:00Z"]),
  o("rv-bob-valenti", tahoe, "405555", 6_829_500, { trim: "Z71" }),

  o("rv-colonial", colorado, "501702", 4_219_000),
  o("rv-cargill", colorado, "503944", 4_149_500),

  o("rv-bob-valenti", trax, "601188", 2_429_000),
  o("rv-vachon", trax, "603451", 2_469_500),

  o("rv-grossman", trailblazer, "701630", 2_899_000),
];
