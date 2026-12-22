import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { askInstantVin, centsToDollars, readInstantVin, resetInstantVinSwitch } from "./instantVin";

const dir = "data/instant-vin/v1/";
const fixture = (name: string) => JSON.parse(readFileSync(`${dir}response-${name}.json`, "utf8")) as { status: number; body: Record<string, unknown> };
const VIN = "5N1DL1FS7TC000017";
const ready = () => {
  const { body } = fixture("ready");
  (body.sticker as Record<string, unknown>).preview_svg = readFileSync(`${dir}sticker-preview-ready.svg`, "utf8");
  return body;
};

describe("readInstantVin", () => {
  it("reads the service's own ready answer", () => {
    const view = readInstantVin(ready(), VIN.toLowerCase());
    expect(view).not.toBeNull();
    expect(view?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(view?.priceRows.map((r) => r.value)).toEqual(["$58,650", "$1,595", "$1,395", "$61,640"]);
    expect(view?.pricingNote).toMatch(/^The total equals base MSRP/);
    expect(view?.epaLine).toBe("22 city / 28 highway / 24 combined MPG (EPA, fueleconomy.gov, current estimate)");
    expect(view?.safetyLine).toBe("NHTSA overall safety rating: 5 of 5 stars.");
    expect(view?.label).toBe("Reconstructed factory build report");
    expect(view?.disclosure).toMatch(/not the original manufacturer-issued Monroney label and is not an FTC Buyers Guide/);
    expect(view?.imageSrc?.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
  });

  it("shows nothing for another VIN, another contract or a state without a result", () => {
    expect(readInstantVin(ready(), "1HGCM82633A004352")).toBeNull();
    expect(readInstantVin({ ...ready(), contract: "instant-vin/2" }, VIN)).toBeNull();
    for (const name of ["match", "ambiguous-match", "lookup-failure", "unauthorized", "disabled", "invalid-vin", "provider-timeout", "budget-refused"]) {
      const { body } = fixture(name);
      const vin = isRecord(body.result) && typeof body.result.vin === "string" ? body.result.vin : VIN;
      expect(readInstantVin(body, vin), name).toBeNull();
    }
    expect(readInstantVin(null, VIN)).toBeNull();
  });

  it("leaves a missing figure out and never shows mileage for an ambiguous EPA record", () => {
    const { body } = fixture("partial-epa-ambiguous");
    const result = body.result as Record<string, unknown>;
    const view = readInstantVin(body, String(result.vin));
    expect(view?.completeness).toBe("partial");
    expect(view?.epaLine).toMatch(/more than one EPA record/);
    expect(view?.epaLine).not.toMatch(/\d+ city/);
    const noTotal = ready();
    ((noTotal.result as Record<string, unknown>).pricing as Record<string, unknown>).stated_total_cents = null;
    const bare = readInstantVin(noTotal, VIN);
    expect(bare?.priceRows.map((r) => r.key)).toEqual(["base", "options", "destination"]);
    expect(bare?.pricingNote).toBe("The decode did not include a total MSRP.");
    expect(centsToDollars(null)).toBeNull();
    expect(centsToDollars(0.5)).toBeNull();
  });

  it("draws nothing when the vehicle has no approved template", () => {
    const { body } = fixture("unsupported-no-build");
    const result = body.result as Record<string, unknown>;
    const view = readInstantVin({ ...body, sticker: { preview_svg: "<svg/>" } }, String(result.vin));
    expect(view?.imageSrc ?? null).toBeNull();
  });
});

describe("askInstantVin", () => {
  beforeEach(() => resetInstantVinSwitch());

  it("stops asking once the function says it is off or is not deployed", async () => {
    for (const refusal of [{ data: fixture("disabled").body, status: 403 }, { data: null, status: 404 }]) {
      resetInstantVinSwitch();
      const invoke = vi.fn().mockResolvedValue(refusal);
      expect(await askInstantVin(VIN, invoke)).toBeNull();
      expect(await askInstantVin(VIN, invoke)).toBeNull();
      expect(invoke).toHaveBeenCalledTimes(1);
    }
  });

  it("asks again after a failure, and asks for data only", async () => {
    const invoke = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue({ data: ready(), status: 200 });
    expect(await askInstantVin(VIN, invoke)).toBeNull();
    expect((await askInstantVin(VIN, invoke))?.title).toBe("2026 INFINITI QX60 Luxe");
    expect(invoke).toHaveBeenLastCalledWith({ vin: VIN, want: "data" });
  });
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
