import type { ConsoleFixture } from "@/lib/platformConsole/dataSource";
import { OVERVIEW_FIXTURE, OVERVIEW_PHONE_FIXTURE } from "./overview";
// builder B
import { INCIDENT_FIXTURE, INCIDENT_PHONE_FIXTURE } from "./incident";
import { USAGE_FIXTURE, USAGE_PHONE_FIXTURE } from "./usage";
import { BILLING_FIXTURE } from "./billing";
import { ACCESS_FIXTURE } from "./access";
import { TEMPLATES_FIXTURE } from "./templates";
import { AUDIT_FIXTURE } from "./audit";
import { MONITORING_FIXTURE, MONITORING_UNINSTRUMENTED_FIXTURE, RELIABILITY_FIXTURE } from "./reliability";
// end builder B
import { STORES_FIXTURE, STORE_FIXTURE } from "./stores";
import { FEEDS_FIXTURE, IMPORT_FIXTURE, LINEAGE_FIXTURE, QUALITY_FIXTURE, RATINGS_FIXTURE } from "./data";
import { createCommandCenterFixtureTransport } from "./marketpassCommandCenter";
import { ACTION_FIXTURE, ACTION_PHONE_FIXTURE, CONNECTIONS_FIXTURE, FILESCOM_FIXTURE, MAPPING_FIXTURE } from "./connections";

// Reference screen id -> the console path it renders and the synthetic data it
// needs. Development-only: imported solely by ConsoleDesignFixture.

export interface ConsoleFixtureEntry {
  /** Console path rendered for this reference. */
  path: string;
  fixture: ConsoleFixture;
  /** Viewport family; phone and tablet render without the desktop rail. */
  frame: "desktop" | "tablet" | "phone";
}

const NOW = Date.parse("2026-10-31T09:30:00Z");
const base = (id: string, views: Record<string, unknown>, extra: Partial<ConsoleFixture> = {}): ConsoleFixture => ({ id, views, now: NOW, environment: "PRODUCTION", ...extra });

export const CONSOLE_FIXTURES: Record<string, ConsoleFixtureEntry> = {
  // Link previews loads through its own function; the harness stubs that request.
  "D-link-previews": { path: "/platform-console/brand/link-previews", frame: "desktop", fixture: base("D-link-previews", {}) },
  "M-link-previews": { path: "/platform-console/brand/link-previews", frame: "phone", fixture: base("M-link-previews", {}) },
  "D01-overview": { path: "/platform-console", frame: "desktop", fixture: base("D01-overview", { overview: OVERVIEW_FIXTURE }) },
  "T01-overview": { path: "/platform-console", frame: "tablet", fixture: base("T01-overview", { overview: OVERVIEW_FIXTURE }) },
  "M01-overview": { path: "/platform-console", frame: "phone", fixture: base("M01-overview", { overview: OVERVIEW_PHONE_FIXTURE }) },
  // builder B
  "D16-incident": { path: "/platform-console/incidents/INC-028", frame: "desktop", fixture: base("D16-incident", { incident: INCIDENT_FIXTURE }) },
  "M04-incident": { path: "/platform-console/incidents/INC-028", frame: "phone", fixture: base("M04-incident", { incident: INCIDENT_PHONE_FIXTURE }) },
  "D11-usage": { path: "/platform-console/usage", frame: "desktop", fixture: base("D11-usage", { usage: USAGE_FIXTURE }) },
  "M05-usage": { path: "/platform-console/usage", frame: "phone", fixture: base("M05-usage", { usage: USAGE_PHONE_FIXTURE }) },
  "D19-billing": { path: "/platform-console/usage/billing", frame: "desktop", fixture: base("D19-billing", { billing: BILLING_FIXTURE }) },
  "D12-access": { path: "/platform-console/access", frame: "desktop", fixture: base("D12-access", { access: ACCESS_FIXTURE }) },
  "D13-templates": { path: "/platform-console/templates", frame: "desktop", fixture: base("D13-templates", { templates: TEMPLATES_FIXTURE }) },
  "D14-audit": { path: "/platform-console/audit", frame: "desktop", fixture: base("D14-audit", { audit: AUDIT_FIXTURE }) },
  "D15-reliability": { path: "/platform-console/reliability", frame: "desktop", fixture: base("D15-reliability", { reliability: RELIABILITY_FIXTURE }) },
  "D20-monitoring": { path: "/platform-console/reliability/monitoring", frame: "desktop", fixture: base("D20-monitoring", { monitoring: MONITORING_FIXTURE }) },
  "S02-uninstrumented": { path: "/platform-console/reliability/monitoring", frame: "desktop", fixture: base("S02-uninstrumented", { monitoring: MONITORING_UNINSTRUMENTED_FIXTURE }) },
  "S01-disconnected": { path: "/platform-console/reliability/monitoring", frame: "desktop", fixture: base("S01-disconnected", { monitoring: MONITORING_FIXTURE }, { connection: "disconnected" }) },
  // end builder B
  // builder A
  "D02-stores": { path: "/platform-console/stores", frame: "desktop", fixture: base("D02-stores", { stores: STORES_FIXTURE }) },
  "D03-store": { path: "/platform-console/stores/store-a", frame: "desktop", fixture: base("D03-store", { store: STORE_FIXTURE }) },
  "D04-connections": { path: "/platform-console/connections", frame: "desktop", fixture: base("D04-connections", { connections: CONNECTIONS_FIXTURE }) },
  "D05-files": { path: "/platform-console/connections/files-com", frame: "desktop", fixture: base("D05-files", { "files-com": FILESCOM_FIXTURE }) },
  "D18-mapping": { path: "/platform-console/connections/mapping", frame: "desktop", fixture: base("D18-mapping", { mapping: MAPPING_FIXTURE }) },
  "D17-action": { path: "/platform-console/actions/replay-import.IMP-1042", frame: "desktop", fixture: base("D17-action", { action: ACTION_FIXTURE }) },
  "T02-files": { path: "/platform-console/connections/files-com", frame: "tablet", fixture: base("T02-files", { "files-com": FILESCOM_FIXTURE }) },
  "M02-files": { path: "/platform-console/connections/files-com", frame: "phone", fixture: base("M02-files", { "files-com": FILESCOM_FIXTURE }) },
  "M06-action": { path: "/platform-console/actions/replay-import.IMP-1042", frame: "phone", fixture: base("M06-action", { action: ACTION_PHONE_FIXTURE }) },
  "D06-feeds": { path: "/platform-console/data", frame: "desktop", fixture: base("D06-feeds", { feeds: FEEDS_FIXTURE }) },
  "D07-import": { path: "/platform-console/data/imports/IMP-1042", frame: "desktop", fixture: base("D07-import", { import: IMPORT_FIXTURE }) },
  "D08-quality": { path: "/platform-console/data/quality", frame: "desktop", fixture: base("D08-quality", { quality: QUALITY_FIXTURE }) },
  "D09-lineage": { path: "/platform-console/data/vehicles/EX-001", frame: "desktop", fixture: base("D09-lineage", { lineage: LINEAGE_FIXTURE }) },
  "D10-ratings": { path: "/platform-console/data/ratings", frame: "desktop", fixture: base("D10-ratings", { ratings: RATINGS_FIXTURE }) },
  "M03-import": { path: "/platform-console/data/imports/IMP-1042", frame: "phone", fixture: base("M03-import", { import: IMPORT_FIXTURE }) },
  // end builder A
  ...Object.fromEntries((["platform", "rooftops", "artwork", "compositions", "diagnostics"] as const).flatMap((section) => (["desktop", "tablet", "phone"] as const).map((frame) => {
    const id = `${frame === "phone" ? "M" : frame === "tablet" ? "T" : "D"}-mp-command-${section}`;
    return [id, { path: "/platform-console/brand/marketpass-intelligence", frame, fixture: base(id, { "marketpass-command-center": { transport: createCommandCenterFixtureTransport(), section } }) }];
  }))),
};
