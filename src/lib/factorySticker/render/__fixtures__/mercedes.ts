// Test inputs for the Mercedes-Benz Letter templates.
//
// mercedesListing(): the one saved Mercedes-Benz record with a decoded build
// sheet (read-only extract of vehicle_listings), a 2021 C 300 4MATIC sedan. It
// is used only as an off-year layout stress test, not a production candidate.
// eqsReferenceMatchData() / glaReferenceMatchData(): the values printed on the
// two samples the owner supplied on 2026-12-02, read from their rasters, for
// side-by-side visual comparison ONLY. Never use them as defaults or for any
// other vehicle.

import type { FactoryStickerRenderData } from "../contract.ts";
import { recordListing, recordRenderData, type CatalogListing } from "./catalogRecord.ts";

export type MercedesListing = CatalogListing;
export const mercedesListing = (): MercedesListing => recordListing("mercedesRecord.fixture.json");
export const mercedesRenderData = (listing: MercedesListing = mercedesListing()): FactoryStickerRenderData => recordRenderData(listing);

export const EQS_REFERENCE_VIN = "W1KCG2DB3NA001344";
export const GLA_REFERENCE_VIN = "WDCTG4EB4KJ624868";

const NOT_RATED = { overall: null, frontalDriver: null, frontalPassenger: null, sideFront: null, sideRear: null, rollover: null };

export function eqsReferenceMatchData(base: FactoryStickerRenderData): FactoryStickerRenderData {
  return {
    ...base,
    vin: EQS_REFERENCE_VIN,
    barcodePayload: EQS_REFERENCE_VIN,
    neovin: { ratingMetadata: [], madeIn: null },
    passportUrl: "",
    title: "Reference match (side-by-side comparison only)",
    condition: "new",
    identity: { year: "2022", make: "Mercedes-Benz", model: "EQS", trim: null },
    bodyClass: "Sedan",
    mechanical: { engine: "Permanently Synchronous Electric Motor", transmission: "Direct Drive", drivetrain: "RWD" },
    pricing: { baseMsrp: 104400, destinationCharge: 1050, optionsTotal: 12125, totalMsrp: 117575 },
    packages: [],
    options: [
      { name: "Engine: Permanently Synchronous Electric Motor", code: null, msrp: null, included: true },
      { name: "Transmission: Direct Drive", code: null, msrp: null, included: true },
      { name: "Monotone Paint Application", code: null, msrp: null, included: true },
      { name: "Heated & Ventilated Power Front Seats", code: null, msrp: null, included: true },
      { name: "Leather Seat Trim", code: null, msrp: null, included: true },
      { name: "Radio: Burmester 710W Sound System", code: null, msrp: null, included: true },
      { name: "AMG Line Interior", code: null, msrp: 2100 },
      { name: "Executive Rear Seat Package Plus", code: null, msrp: 1690 },
      { name: "Wheels: 21\" x 8.5\" 10-Spoke w/Energy Blue Metallic", code: null, msrp: 1100 },
      { name: "Tires: 265/40R21", code: null, msrp: null, included: true },
      { name: "AMG Line Exterior", code: null, msrp: 2200 },
      { name: "Laminated Safety Glass", code: null, msrp: 1010 },
      { name: "AIR-BALANCE Package", code: null, msrp: 350 },
      { name: "Black Headliner", code: null, msrp: null, included: true },
      { name: "Backlit Mercedes-Benz Star Pattern Dashboard Trim", code: null, msrp: null, included: true },
      { name: "Dashcam", code: null, msrp: 200 },
      { name: "Exclusive Trim Package", code: null, msrp: 3475 },
    ],
    standardEquipment: {
      Exterior: [
        "Tire Mobility Kit", "Range-Optimized Summer Tires", "Clearcoat Paint", "Body-Colored Front Bumper w/Chrome Bumper Insert",
        "Body-Colored Rear Bumper w/Gray Rub Strip/Fascia Accent and Chrome Bumper Insert", "Chrome Bodyside Insert",
        "Chrome Side Windows Trim and Black Front Windshield Trim", "Chrome Door Handles",
        "Body-Colored Power Heated Side Mirrors w/Driver Auto Dimming, Power Folding and Turn Signal Indicator",
        "Fixed Rear Window w/Defroster", "Light Tinted Glass", "Speed Sensitive Rain Detecting Variable Intermittent Wipers w/Heated Reservoir",
        "Aluminum Panels", "Black Grille", "Power Liftgate Rear Cargo Access",
        "Programmable Projector Beam Led Low/High Beam Auto-Leveling Directionally Adaptive Auto High-Beam Daytime Running Lights Preference Setting Headlamps w/Delay-Off",
        "Cornering Lights", "Perimeter/Approach Lights", "LED Brakelights",
      ],
      Interior: [
        "Power Tilt/Telescoping Steering Column", "Mobile Hotspot Internet Access", "Front Cupholder", "Rear Cupholder", "Compass",
        "Valet Function", "Remote Releases -Inc: Proximity Cargo Access", "HomeLink Garage Door Transmitter",
        "Cruise Control w/Steering Wheel Controls", "Adaptive w/Traffic Stop-Go",
        "HVAC -inc: Underseat Ducts, Headliner/Pillar Ducts and Console Ducts", "Illuminated Locking Glove Box", "Driver Foot Rest",
        "Interior Trim -inc: Piano Black Console Insert, Piano Black/Metal-Look Interior Accents and Piano Black Overhead Console Insert",
        "Full Cloth Headliner", "Leather Door Trim Insert", "Urethane Gear Shifter Material", "Day-Night Auto-Dimming Rearview Mirror",
        "Driver And Passenger Visor Vanity Mirrors w/Driver And Passenger Illumination, Driver And Passenger Auxiliary Mirror",
        "Full Floor Console w/Covered Storage, Mini Overhead Console and 1 12V DC Power Outlet", "Front And Rear Map Lights",
        "Fade-To-Off Interior Lighting", "Carpet Floor Trim", "Trunk/Hatch Auto-Latch", "Cargo Area Concealed Storage", "Roll-Up Cargo Cover",
        "Cargo Features -inc: TIREFIT Tire Mobility Kit", "Cargo Space Lights", "Tracker System", "Driver / Passenger And Rear Door Bins",
      ],
      "Mechanical Feature": [
        "Engine: Permanently Synchronous Electric Motor", "Transmission: Direct Drive", "Transmission w/Driver Selectable Mode and Oil Cooler",
        "Rear-Wheel Drive", "Battery w/Run Down Protection", "4-Corner Auto-Leveling Suspension", "E-ACTIVE BODY CONTROL Front And Rear Anti-Roll Bars",
        "Automatic Height Adjustable Automatic w/Driver Control Ride Control Adaptive Suspension", "Electric Power-Assist Speed-Sensing Steering",
        "Regenerative 4-Wheel Disc Brakes w/4-Wheel ABS, Front And Rear Vented Discs, Brake Assist, Hill Hold Control and Electric Parking Brake",
        "Brake Actuated Limited Slip Differential",
        "Lithium Ion (li-Ion) Traction Battery w/9.6 kW Onboard Charger, 12.5 Hrs Charge Time @ 220/240V and 107.8 kWh Capacity",
      ],
      "Safety/Security": [
        "Active Steering and Active Lane Change Assist", "Side Impact Beams", "Active Parking Assist Front And Rear Parking Sensors",
        "Active Blind Spot Assist Blind Spot", "Active Brake Assist Front Cross Traffic Mitigation", "Aerial View Camera System",
        "Collision Mitigation-Front", "Driver Monitoring-Alert", "Evasion Assist", "Collision Mitigation-Rear",
        "Tire Specific Low Tire Pressure Warning", "Dual Stage Driver And Passenger Front Airbags", "Curtain 1st And 2nd Row Airbags",
        "Airbag Occupancy Sensor", "Driver Knee Airbag", "Rear Child Safety Locks",
        "Outboard Front Lap And Shoulder Safety Belts -inc: Rear Center 3 Point, Height Adjusters and Pretensioners",
        "Back-Up Camera", "Front Camera", "Left Side Camera", "Right Side Camera",
      ],
    },
    keyFeatures: {},
    colors: { exterior: { name: null, code: null }, interior: { name: null, code: null } },
    assembly: { plant: null, city: null, country: null },
    transportMethod: null,
    factoryCodes: { dealer: null, emissions: null },
    epa: {
      city: 97, highway: 97, combined: 97, annualFuelCost: 700, ghgScore: 10, smogScore: 10, rangeMiles: 350, fuelType: "Electricity",
      co2TailpipeGpm: 0, fiveYearCostDifference: -6000, kwhPer100Miles: 35, chargeTimeHours: 12.5,
    },
    safety: NOT_RATED,
    nhtsaNotRated: true,
    dealerRole: null,
    dealer: { name: "Reference Dealer", address: null, city: null, state: null, zip: null, phone: null },
    warranty: {
      basic: "Basic warranty: 48 months/50,000 miles", powertrain: "Powertrain warranty: 48 months/50,000 miles",
      corrosion: "Corrosion perforation warranty: 48 months/50,000 miles", roadside: "Roadside assistance coverage: 48 months/50,000 miles",
      emissions: null,
    },
    partsContent: [],
    generic: false,
    disclaimers: [],
  };
}

export function glaReferenceMatchData(base: FactoryStickerRenderData): FactoryStickerRenderData {
  return {
    ...eqsReferenceMatchData(base),
    vin: GLA_REFERENCE_VIN,
    barcodePayload: GLA_REFERENCE_VIN,
    identity: { year: "2019", make: "Mercedes-Benz", model: "GLA", trim: "GLA 250" },
    bodyClass: "SUV",
    mechanical: { engine: "2.0L I-4 Turbo w/Direct Injection", transmission: "7-Speed DCT Dual-Clutch Automatic", drivetrain: "FWD" },
    pricing: { baseMsrp: 33950, destinationCharge: 995, optionsTotal: 5160, totalMsrp: 40105 },
    options: [
      { name: "Engine: 2.0L I-4 Turbo w/Direct Injection", code: null, msrp: null, included: true },
      { name: "Transmission: 7-Speed DCT Dual-Clutch Automatic", code: null, msrp: null, included: true },
      { name: "Wheels: 19\" 5-Twin-Spoke, Matte Black", code: null, msrp: 500 },
      { name: "Tires: 235/50R18 All-Season", code: null, msrp: null, included: true },
      { name: "Auto-Dimming Rearview & Driver-Side Mirrors", code: null, msrp: 150 },
      { name: "Panorama Sunroof", code: null, msrp: 1500 },
      { name: "Full LED Headlamps", code: null, msrp: 850 },
      { name: "Front Power Seats", code: null, msrp: null, included: true },
      { name: "Heated Front Seats", code: null, msrp: 580 },
      { name: "Ambient Lighting (12 colors)", code: null, msrp: 155 },
      { name: "KEYLESS GO", code: null, msrp: 550 },
      { name: "Compass", code: null, msrp: null, included: true },
      { name: "Beige Roof Liner", code: null, msrp: null, included: true },
      { name: "Blind Spot Assist", code: null, msrp: 550 },
      { name: "Satin Brown Poplar Wood Trim", code: null, msrp: 325 },
    ],
    standardEquipment: {
      Exterior: [
        "Body-Colored Power Heated Side Mirrors w/Manual Folding and Turn Signal Indicator", "Grille w/Chrome Bar", "Body-Colored Front Bumper",
        "Black Bodyside Cladding and Black Wheel Well Trim", "Black Grille w/Chrome Accents", "Roof Rack Rails Only", "Front Power Seats",
        "Fully Galvanized Steel Panels", "Rain Detecting Variable Intermittent Wipers w/Heated Jets",
        "Body-Colored Rear Bumper w/Black Rub Strip/Fascia Accent", "Power Liftgate Rear Cargo Access", "Perimeter/Approach Lights",
        "Lip Spoiler", "Deep Tinted Glass", "Wheels: 18\" 5-Spoke Aluminum",
      ],
      Interior: [
        "60-40 Folding Bench Front Facing Fold Forward Seatback Rear Seat", "Front Power Seats -Inc: driver seat 3-position memory",
        "Bucket Front Seats", "10-Way Driver Seat", "Power Driver Seat w/Memory", "10-Way Passenger Seat", "Power Passenger Seat w/Memory",
        "Manual Tilt/Telescoping Steering Column", "Leather/Metal-Look Steering Wheel", "8 Color Display Upgrade", "Outside Temp Gauge",
        "Cargo Area Concealed Storage", "2 Seatback Storage Pockets",
      ],
      "Mechanical Feature": [
        "Strut Front Suspension w/Coil Springs", "Front And Rear Anti-Roll Bars", "115 Amp Alternator", "Axle Ratio: 4.60",
        "14.8gal. Fuel Tank", "62-Amp/Hr Maintenance-Free Battery", "Permanent Locking Hubs", "Front-Wheel",
        "Electric Power-Assist Speed-Sensing Steering", "Multi-Link Rear Suspension w/Coil Springs",
        "Engine: 2.0L I-4 Turbo w/Direct Injection", "Transmission: 7-Speed DCT Dual-Clutch Automatic",
      ],
      "Safety/Security": [
        "Electronic Stability Control (ESC)", "ABS And Driveline Traction Control", "mbrace Emergency Sos", "Active Brake Assist",
        "Collision Prevention Assist Plus", "Tire Specific Low Tire Pressure Warning", "Dual Stage Driver And Passenger Front Airbags",
        "Curtain 1st And 2nd Row Airbags", "Airbag Occupancy Sensor", "Driver And Passenger Knee Airbag", "mbrace Connect", "Back-Up Camera",
      ],
    },
    colors: { exterior: { name: "Denim Blue Metallic", code: null }, interior: { name: "Sahara Beige w/MB-Tex Upholstery", code: null } },
    epa: {
      city: 24, highway: 33, combined: 29, annualFuelCost: 2193, ghgScore: null, smogScore: null, rangeMiles: null, fuelType: "Premium Gasoline",
      gallonsPer100Miles: 3.4, fiveYearCostDifference: 1465,
    },
    warranty: null,
  };
}
