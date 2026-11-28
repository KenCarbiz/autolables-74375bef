export const SITE_V3_BASE = "/site-v3";

export const siteV3Routes = {
  home: SITE_V3_BASE,
  documents: `${SITE_V3_BASE}/documents`,
  installation: `${SITE_V3_BASE}/installation`,
  choices: `${SITE_V3_BASE}/choices`,
  records: `${SITE_V3_BASE}/records`,
  marketpass: `${SITE_V3_BASE}/marketpass`,
  recon: `${SITE_V3_BASE}/used-inventory`,
  pricing: `${SITE_V3_BASE}/pricing`,
  inquiry: `${SITE_V3_BASE}/dealer-inquiry`,
} as const;

export type SiteV3RouteKey = keyof typeof siteV3Routes;

export const siteV3Titles: Record<SiteV3RouteKey, string> = {
  home: "Home",
  documents: "Documents & Stickers",
  installation: "Installation Verification",
  choices: "Customer Choices & Pricing",
  records: "Records & FTC Alignment",
  marketpass: "MarketPASS",
  recon: "Used Inventory & Reconditioning",
  pricing: "Pricing",
  inquiry: "Dealer Inquiry",
};

export const siteV3Assets = {
  icon: (name: string) => `/site-v3/icons/${name}.svg`,
  sampleVehicle: "/site-v3/sample-vehicle.webp",
  buyersGuideFront: "/site-v3/ftc-buyers-guide-front.png",
  buyersGuidePdf: "/site-v3/ftc-buyers-guide-english.pdf",
  phones: {
    home: "/site-v3/phones/home-iphone-transparent.png",
    choices: "/site-v3/phones/choices-iphone-transparent.png",
    records: "/site-v3/phones/records-iphone-transparent.png",
  },
} as const;
