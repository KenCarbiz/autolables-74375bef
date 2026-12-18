import { describe, it, expect } from "vitest";
import { currentEpisodeOnly } from "./DeliverySignoffs";

const rows = [
  { id: "old", vehicle_instance_id: "ep-1" },
  { id: "new", vehicle_instance_id: "ep-2" },
  { id: "quarantined", vehicle_instance_id: null },
  { id: "pre-migration" },
];

describe("currentEpisodeOnly", () => {
  it("keeps every row while isolation is not enforced", () => {
    expect(currentEpisodeOnly(rows, { enforced: false, instanceId: null })).toHaveLength(4);
  });
  it("keeps only the active episode's rows once enforced", () => {
    expect(currentEpisodeOnly(rows, { enforced: true, instanceId: "ep-2" }).map((r) => r.id)).toEqual(["new"]);
  });
  it("shows nothing as complete when enforced but no episode is active", () => {
    expect(currentEpisodeOnly(rows, { enforced: true, instanceId: null })).toEqual([]);
  });
  it("treats a null result as no rows", () => {
    expect(currentEpisodeOnly(null, { enforced: false, instanceId: null })).toEqual([]);
  });
});
