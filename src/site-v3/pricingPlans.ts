export type PricingPlanKey = "essential" | "unlimited" | "pro";

export type PricingPlan = {
  key: PricingPlanKey;
  name: string;
  eyebrow: string;
  summary: string;
  features: readonly string[];
  featured: boolean;
};

export const pricingPlans: readonly PricingPlan[] = [
  {
    key: "essential",
    name: "Essential",
    eyebrow: "DOCUMENT WORKFLOW",
    summary: "Documents for your inventory.",
    features: ["Four core document types", "Branded vehicle labels and addendums", "Buyers Guide workflow", "Connected MarketPASS"],
    featured: false,
  },
  {
    key: "unlimited",
    name: "Unlimited",
    eyebrow: "GROWING INVENTORY",
    summary: "Scale the everyday workflow.",
    features: ["Everything in Essential", "Expanded inventory workflow", "Document rules and configuration", "Team onboarding"],
    featured: true,
  },
  {
    key: "pro",
    name: "Compliance Pro",
    eyebrow: "EVIDENCE & RECORDS",
    summary: "Connect choices and evidence.",
    features: ["Installation evidence workflow", "Advertised-price review", "Customer decisions and records", "Record packet and review tools"],
    featured: false,
  },
];

export const isPricingPlanKey = (value: string | null): value is PricingPlanKey =>
  value === "essential" || value === "unlimited" || value === "pro";

export const pricingPlanName = (key: PricingPlanKey): string =>
  pricingPlans.find((plan) => plan.key === key)?.name ?? key;
