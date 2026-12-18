import type { AutospyTransport } from "./provider.ts";
import { MC_DEALER_INVENTORY_PATH } from "./provider.ts";

// Staging stand-in for the competitor-inventory provider. No network, no
// spend. Three same-brand fixture dealers with a scripted week, so a staging
// run walks the real collection, diff, report and projection code:
//   run 0  every dealer sets a baseline (no events, no all-clear)
//   run 1  Fixture INFINITI A drops one QX60 by $800, the rest unchanged
//   run 2+ Fixture INFINITI C answers 429, so coverage is partial and no
//          all-clear can be issued; A and B unchanged
// Observations from this transport are labelled provider "fixture" by the
// collect job, so they can never be mistaken for provider data.

export const FIXTURE_PROVIDER = "fixture";
export const FIXTURE_DEALERS = [
  { providerDealerId: "fixture-infiniti-a", name: "Fixture INFINITI A" },
  { providerDealerId: "fixture-infiniti-b", name: "Fixture INFINITI B" },
  { providerDealerId: "fixture-infiniti-c", name: "Fixture INFINITI C" },
] as const;

const BUILD = { year: 2026, make: "INFINITI", model: "QX60", trim: "SPORT", drivetrain: "AWD", body_type: "SUV", fuel_type: "gas" };
const DAY_MS = 86_400_000;
const ANCHOR = Date.UTC(2026, 11, 1, 11, 0, 0);

function listing(vin: string, price: number, run: number) {
  return { id: `FX-${vin}`, vin, inventory_type: "new", price, msrp: price + 2_000, price_includes_fees: true, fees: 0, stock_no: vin.slice(-6), last_seen_at: new Date(ANCHOR + run * DAY_MS).toISOString(), vdp_url: `https://fixture.invalid/vdp/${vin}`, build: BUILD };
}

export function fixtureInventory(providerDealerId: string, run: number): { status: number; body: unknown } {
  if (providerDealerId === "fixture-infiniti-a") {
    return { status: 200, body: { num_found: 2, listings: [listing("5N1DL1FS1TC000101", run >= 1 ? 63_200 : 64_000, run), listing("5N1DL1FS1TC000102", 66_500, run)] } };
  }
  if (providerDealerId === "fixture-infiniti-b") {
    return { status: 200, body: { num_found: 1, listings: [listing("5N1DL1FS1TC000201", 64_900, run)] } };
  }
  if (providerDealerId === "fixture-infiniti-c") {
    if (run >= 2) return { status: 429, body: {} };
    return { status: 200, body: { num_found: 1, listings: [listing("5N1DL1FS1TC000301", 65_400, run)] } };
  }
  return { status: 404, body: {} };
}

/** `runOf` says which scripted run a dealer is on (the job counts its stored runs). */
export function fixtureTransport(runOf: (providerDealerId: string) => Promise<number> | number): AutospyTransport {
  return {
    async get(path, params) {
      if (path !== MC_DEALER_INVENTORY_PATH) return { status: 404, body: {} };
      const id = params.mc_rooftop_id ?? "";
      if (Number(params.start ?? "0") > 0) return { status: 200, body: { num_found: 0, listings: [] } };
      return fixtureInventory(id, await runOf(id));
    },
  };
}
