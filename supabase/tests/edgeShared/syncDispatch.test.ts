import { describe, expect, it } from "vitest";
import { scheduledTenantBody, shouldFanOutScheduledSync } from "../../functions/_shared/syncDispatch";

describe("scheduled inventory dispatch", () => {
  it("fans out only an untargeted scheduled batch", () => {
    expect(shouldFanOutScheduledSync({}, true)).toBe(true);
    expect(shouldFanOutScheduledSync({ tenant_id: "dealer-1" }, true)).toBe(false);
    expect(shouldFanOutScheduledSync({ tenant_id: "dealer-1", force: true }, true)).toBe(false);
    expect(shouldFanOutScheduledSync({}, false)).toBe(false);
  });

  it("gives each scheduled dealer an independent ingestion-only run", () => {
    expect(scheduledTenantBody("dealer-1")).toEqual({ tenant_id: "dealer-1", enrich: false });
  });
});
