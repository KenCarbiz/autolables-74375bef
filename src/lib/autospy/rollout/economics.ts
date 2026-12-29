import { projectSyndicationRequests } from "../intelligenceV2.ts";
import type { Microusd } from "./types.ts";

// Planning projection for one subscription. These are estimates from planning
// rates, not invoices or spending authorization; fixed account fees are
// reported separately from marginal API charges.

export interface EconomicsInput {
  ownVehicles: number;
  competitorVehicles: number[];
  includeOwnInSyndication: boolean;
  monthlyNewVins: number;
  pageMicrousd: Microusd;
  vinMicrousd: Microusd;
  runsPerMonth: number;
  fixedMonthlyAccountMicrousd?: Microusd;
}

export function subscriptionEconomics(i: EconomicsInput) {
  const rooftops = i.includeOwnInSyndication ? [i.ownVehicles, ...i.competitorVehicles] : i.competitorVehicles;
  const perRun = projectSyndicationRequests(rooftops, { microusdPerRequest: i.pageMicrousd });
  const population = i.ownVehicles + i.competitorVehicles.reduce((a, b) => a + b, 0);
  const coldStartEnrichment = population * i.vinMicrousd;
  const initialSyndication = perRun.microusdPerRun;
  const monthlySyndication = perRun.microusdPerRun * i.runsPerMonth;
  const replacementEnrichment = i.monthlyNewVins * i.vinMicrousd;
  return {
    population,
    pagesPerRun: perRun.requestsPerRun,
    coldStart: { enrichmentMicrousd: coldStartEnrichment, syndicationMicrousd: initialSyndication, totalMicrousd: coldStartEnrichment + initialSyndication },
    recurringMonth: { syndicationMicrousd: monthlySyndication, enrichmentMicrousd: replacementEnrichment, totalMicrousd: monthlySyndication + replacementEnrichment },
    // The first run's page is one of the month's runs: it is counted once.
    firstThirtyDays: { totalMicrousd: coldStartEnrichment + monthlySyndication + replacementEnrichment },
    fixedMonthlyAccountMicrousd: i.fixedMonthlyAccountMicrousd ?? null,
  };
}

export const STANDARD_FIXTURE: EconomicsInput = {
  ownVehicles: 125,
  competitorVehicles: [125, 125, 125, 125, 125],
  includeOwnInSyndication: true,
  monthlyNewVins: 300,
  pageMicrousd: 1_000_000,
  vinMicrousd: 80_000,
  runsPerMonth: 30,
};
