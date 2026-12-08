import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fetchGeoloc } from "@/lib/esign";

const pages = ["src/pages/CustomerReview.tsx", "src/pages/MobileSigning.tsx"];

describe("customer signing pages fail closed", () => {
  for (const page of pages) {
    it(`${page} signs only through record_customer_signing`, () => {
      const src = readFileSync(page, "utf8");
      expect(src).toContain('rpc("record_customer_signing"');
      expect(src).not.toMatch(/from\(\s*["']addendums["']\s*\)\s*\.update\(/);
      expect(src).not.toMatch(/best-effort co-buyer/);
    });
  }
});

describe("signing location is opt-in", () => {
  it("does not ask the browser for location unless the signer opted in", async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: 41.7, longitude: -72.7, accuracy: 10 } } as GeolocationPosition));
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    try {
      expect(await fetchGeoloc(false)).toBeNull();
      expect(getCurrentPosition).not.toHaveBeenCalled();
      expect(await fetchGeoloc(true)).toEqual({ lat: 41.7, lon: -72.7, accuracy: 10 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  for (const page of pages) {
    it(`${page} passes the opt-in to fetchGeoloc`, () => {
      expect(readFileSync(page, "utf8")).toContain("fetchGeoloc(shareLocation)");
    });
  }
});
