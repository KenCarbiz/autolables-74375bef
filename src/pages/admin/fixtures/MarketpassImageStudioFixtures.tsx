import type { AdminScreenFixture } from "./index";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import type { StudioFixture } from "@/pages/admin/views/documents/marketpass/useImageStudio";
import { TEST_CARD_PNG_BASE64 } from "./marketpassImageStudioTestCard";

// Synthetic Image Studio screens for the parity harness. Example ids and VINs
// only. The preview transport answers with a neutral 16:9 test card, never a
// vehicle, so a screenshot cannot pass off substitute imagery as real artwork.

const NOW = Date.parse("2026-12-10T17:00:00Z");
const STORE = "a0000000-0000-4000-8000-0000000000a1";
const TENANT = "a0000000-0000-4000-8000-0000000000a0";
const v = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const testCardTransport: AdminTransport = async (_path, init) => {
  if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
  const bytes = Uint8Array.from(atob(TEST_CARD_PNG_BASE64), (c) => c.charCodeAt(0));
  return new Response(bytes, { status: 200, headers: { "content-type": "image/png", "content-length": String(bytes.length), "cache-control": "private, no-store" } });
};

const granted = {
  tenant: TENANT, role: "general_manager", memberRevision: "f".repeat(64),
  store: { id: STORE, active: true, subscribed: true },
  platform: { revision: "11", enabled: true, preparation: true, paidGeneration: false, delivery: true },
  rooftop: { revision: "7", enabled: true, preparation: true, geographic: true, seasonal: true, marketpass: true, customerRoom: true,
    websiteInventory: true, inventoryFeed: false, myDomainInventory: false, marketing: false, usedEnhancement: true, representativeUsed: false, cpo: true },
  preferences: { revision: "3", platformRevision: "11", rooftopRevision: "7", current: true, newMode: "factory", usedMode: "actual-enhanced",
    cpoMode: "original", seasonMode: "automatic", channels: ["marketpass", "customer-room"] },
  climate: { region: "northeast", label: "Northeast and inland New England", revision: "clim-2026-11", timeZone: "America/New_York", snowMonths: [1, 2, 12] },
  vinOverrides: [
    { stay: v(1), vin: "JN1TESTADMN000001", condition: "used", heads: [
      { channel: "marketpass", profile: "wide-16x9", revision: "2", versionId: v(11), action: "assign" },
      { channel: "customer-room", profile: "landscape-3x2", revision: "1", versionId: v(12), action: "suppress" },
    ] },
    { stay: v(2), vin: "JN1TESTADMN000002", condition: "new", heads: [] },
    { stay: v(3), vin: "JN1TESTADMN000003", condition: "cpo", heads: [{ channel: "marketpass", profile: "wide-16x9", revision: "1", versionId: v(13), action: "original" }] },
  ],
};

const restricted = {
  ...granted,
  role: "manager",
  store: { id: STORE, active: true, subscribed: false },
  platform: { revision: "12", enabled: true, preparation: false, paidGeneration: false, delivery: false },
  preferences: { ...granted.preferences, current: false },
  climate: null,
  vinOverrides: [{ stay: v(4), vin: "JN1TESTADMN000004", condition: "used", heads: [] }],
};

const screen = (label: string, data: StudioFixture): AdminScreenFixture => ({
  tabId: "marketpass-image-studio",
  fixture: { label, now: NOW, views: { "marketpass-image-studio": data, brand: { settings: { dealer_name: "Example INFINITI" } } } },
});

export const MARKETPASS_IMAGE_STUDIO_FIXTURES: Record<string, AdminScreenFixture> = {
  "mp-image-studio": screen("MarketPASS Image Studio", { storeId: STORE, storeName: "Example INFINITI", projection: granted, transport: testCardTransport }),
  "mp-image-studio-restricted": screen("MarketPASS Image Studio (restricted)", { storeId: STORE, storeName: "Example INFINITI", projection: restricted, transport: testCardTransport }),
  "mp-image-studio-invalid": screen("MarketPASS Image Studio (invalid answer)", { storeId: STORE, storeName: "Example INFINITI", projection: { ...granted, store: { id: v(99), active: true, subscribed: true } } }),
};
