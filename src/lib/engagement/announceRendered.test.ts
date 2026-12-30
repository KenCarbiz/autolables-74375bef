import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announcePassportRendered } from "./announceRendered";

const realParent = window.parent;
const frameIn = (parent: unknown) => Object.defineProperty(window, "parent", { value: parent, configurable: true });
afterEach(() => frameIn(realParent));

describe("announcePassportRendered", () => {
  it("tells the framing page the version and nothing about the shopper or vehicle", () => {
    const postMessage = vi.fn();
    frameIn({ postMessage });
    announcePassportRendered("passport_v3");
    expect(postMessage.mock.calls).toEqual([[{ type: "vehicle-page:rendered", version: "passport_v3" }, "*"]]);
  });

  it("says nothing when the page is not framed", () => {
    const post = vi.spyOn(window, "postMessage");
    announcePassportRendered("marketpass");
    expect(post).not.toHaveBeenCalled();
    post.mockRestore();
  });

  it("is sent by the governed passport only after the error returns' conditions, and by MarketPASS only from its rendered open", () => {
    const governed = readFileSync("src/pages/VehiclePassportGoverned.tsx", "utf8");
    expect(governed).toContain('if (loading || rateLimited || notFound || !listing || !d || isPreview) return;\n    announcePassportRendered("passport_v3");');
    const next = readFileSync("src/pages/VehiclePassportNext.tsx", "utf8");
    expect(next).toContain('if (kind === "marketpass_open") announcePassportRendered("marketpass");');
    expect(next).toContain("onTrack={countsAsShopper ? announceOpen : undefined}");
  });
});
