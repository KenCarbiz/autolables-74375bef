// Synthetic VINs for the Instant Sticker fixture backend. READY_VIN is the
// shared instant-vin/1 ready fixture (data/instant-vin/v1); every other one
// is made up with a valid check digit so the flow reaches the server stub.
import { expectedCheckDigit } from "@/lib/vinScan";

const withCheckDigit = (stem: string): string => {
  const draft = stem.replace("_", "0");
  return stem.replace("_", expectedCheckDigit(draft) ?? "0");
};

export const READY_VIN = "5N1DL1FS7TC000017";
export const NO_BUILD_VIN = "JN1BJ1CW0LW000029";
export const PARTIAL_VIN = withCheckDigit("5N1DL1FS_TC000025");
/** EPA did not answer inside the first answer's budget: the preview says deferred and want="enrich" fills it in. */
export const DEFERRED_VIN = withCheckDigit("5N1DL1FS_TC000033");
/** The claim ledger's choreography: in flight on another scan, then decoded recently, then bought again on confirmation. */
export const LEDGER_VIN = withCheckDigit("5N1DL1FS_TC000041");

const serial = (n: number) => withCheckDigit(`5N1DL1FS_TC9${String(n).padStart(5, "0")}`);

export const SCENARIO_VINS = {
  inStock: serial(101),
  ambiguousStock: serial(102),
  inventoryDown: serial(103),
  disabled: serial(201),
  budget: serial(202),
  duplicate: serial(203),
  inFlight: serial(204),
  emergencyStop: serial(205),
  unsupported: serial(206),
  timeout: serial(207),
  rateLimited: serial(208),
  serverMatch: serial(209),
  serverAmbiguous: serial(210),
  serverInventoryDown: serial(211),
  unauthorized: serial(212),
  notDeployed: serial(213),
  contractMismatch: serial(214),
  network: serial(215),
  slow: serial(216),
  chargeUncertain: serial(217),
  claimDailyCap: serial(218),
  claimEmployeeCap: serial(219),
  claimRooftop: serial(220),
  liveMonthlyCap: serial(221),
  sisterApp: serial(222),
  notConfigured: serial(223),
  providerError: serial(224),
} as const;
