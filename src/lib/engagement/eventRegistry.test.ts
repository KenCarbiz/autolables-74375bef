import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import registry from "./event-registry.json";

const clientTypes = () => {
  const src = readFileSync("src/lib/engagement/customerEngagement.ts", "utf8");
  const start = src.indexOf("export type CustomerEngagementEventType");
  const block = src.slice(start, src.indexOf("export type CustomerEngagementPayload"));
  return [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
};
const serverTypes = () => {
  const src = readFileSync("supabase/functions/record-engagement/index.ts", "utf8");
  const start = src.indexOf("const EVENT_TYPES");
  return [...src.slice(start, src.indexOf("const SOURCES")).matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
};

describe("engagement event registry", () => {
  const listed = Object.keys(registry.events);
  it("lists every event the tracker can emit, and nothing stale", () => {
    expect(clientTypes().length).toBeGreaterThan(20);
    expect([...listed].sort()).toEqual([...new Set(clientTypes())].sort());
  });
  it("states truthfully which events the server stores", () => {
    const stored = new Set(serverTypes());
    for (const [name, e] of Object.entries(registry.events)) {
      expect(e.stored_by_server, name).toBe(stored.has(name));
    }
  });
  it("never lets the server accept a type the registry does not know", () => {
    for (const t of serverTypes()) expect(listed, t).toContain(t);
  });
  it("keeps the table CHECK in step with what the server will insert", () => {
    const sql = readFileSync("supabase/migrations/20261229140000_engagement_verification_event_types.sql", "utf8");
    const checked = new Set([...sql.slice(sql.indexOf("CHECK")).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    for (const t of serverTypes()) expect(checked.has(t), t).toBe(true);
  });
});
