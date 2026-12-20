import { afterEach, describe, expect, it, vi } from "vitest";

describe("maps browser key", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it("takes the runtime key when no build-time key exists", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_BROWSER_KEY", "");
    const m = await import("./googleMaps");
    expect(m.mapsConfigured()).toBe(false);
    m.setMapsBrowserKey(undefined);
    m.setMapsBrowserKey("bad key with spaces");
    expect(m.mapsConfigured()).toBe(false);
    m.setMapsBrowserKey("AIzaSyA-runtime_key_0123456789abcd");
    expect(m.mapsConfigured()).toBe(true);
  });

  it("keeps a build-time key over the runtime one", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_BROWSER_KEY", "AIzaSyB-build_key_0123456789abcdef");
    const m = await import("./googleMaps");
    m.setMapsBrowserKey("AIzaSyA-runtime_key_0123456789abcd");
    expect(m.mapsConfigured()).toBe(true);
  });
});
