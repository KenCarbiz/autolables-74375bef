import type { AutospyScope } from "./contracts";
import { runtimeOem } from "./oemRuntime";
import { decodeLiveChevroletDashboard } from "./liveChevroletDashboardContract";
import type { MorningReportMetadataV2, MorningReportReadV2, MorningReportsListV2, MorningReportStatusV2 } from "./morningReportsV2";
export type { MorningReportMetadataV2, MorningReportReadV2, MorningReportsListV2 } from "./morningReportsV2";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const statuses = new Set(["ready", "expired", "superseded", "unavailable"]);
const reportStatus = (value: unknown): value is MorningReportStatusV2 => typeof value === "string" && statuses.has(value);
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const keysAre = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
const stamp = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN;
function timezone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 100) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0); return true; } catch { return false; }
}
function current(value: Record<string, unknown>, scope: AutospyScope, at: number): boolean {
  const s = object(value.scope), start = stamp(value.asOf), end = stamp(value.validUntil);
  return !!s && keysAre(s, ["tenantId", "rooftopId", "oem"]) && UUID.test(scope.tenantId) && UUID.test(scope.rooftopId) &&
    runtimeOem(scope.oem) !== null && s.tenantId === scope.tenantId && s.rooftopId === scope.rooftopId && s.oem === scope.oem &&
    [at, start, end].every(Number.isFinite) && start <= at && end > at && end > start && end - start <= 15_000;
}
function metadata(value: unknown, at: number): MorningReportMetadataV2 | null {
  const m = object(value);
  if (!m || !keysAre(m, ["reportId", "publishedAt", "reportAsOf", "expiresAt", "localDate", "timezone",
      "deliveryRequestedLocalTime", "notificationState", "status"]) || typeof m.reportId !== "string" || !UUID.test(m.reportId) ||
      !reportStatus(m.status) || m.notificationState !== "held" ||
      typeof m.publishedAt !== "string" || typeof m.reportAsOf !== "string" || typeof m.expiresAt !== "string" ||
      typeof m.localDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(m.localDate) ||
      !timezone(m.timezone) ||
      typeof m.deliveryRequestedLocalTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(m.deliveryRequestedLocalTime)) return null;
  const start = stamp(m.reportAsOf), published = stamp(m.publishedAt), end = stamp(m.expiresAt);
  if (![start, published, end].every(Number.isFinite) || start > published || published > at || end <= published ||
      (m.status === "ready" && end <= at)) return null;
  return { reportId: m.reportId, publishedAt: m.publishedAt, reportAsOf: m.reportAsOf, expiresAt: m.expiresAt,
    localDate: m.localDate, timezone: m.timezone, deliveryRequestedLocalTime: m.deliveryRequestedLocalTime,
    notificationState: "held", status: m.status };
}

export function decodeMorningReportsListV2(raw: unknown, scope: AutospyScope, at: number): MorningReportsListV2 | null {
  const value = object(raw);
  if (!value || value.schema !== "autospy-morning-reports/2" ||
      !keysAre(value, ["schema", "scope", "asOf", "validUntil", "reports"]) || !current(value, scope, at) ||
      !Array.isArray(value.reports) || value.reports.length > 50) return null;
  const reports: MorningReportMetadataV2[] = [];
  for (const rawMetadata of value.reports) {
    const row = metadata(rawMetadata, at);
    if (!row || reports.some(existing => existing.reportId === row.reportId) ||
        (row.status === "ready" && stamp(value.validUntil) > stamp(row.expiresAt))) return null;
    reports.push(row);
  }
  return { schema: "autospy-morning-reports/2", scope: { ...scope }, asOf: value.asOf as string,
    validUntil: value.validUntil as string, reports };
}

export function decodeMorningReportReadV2(raw: unknown, scope: AutospyScope, at: number, expectedReportId: string): MorningReportReadV2 | null {
  const value = object(raw);
  if (!value || value.schema !== "autospy-morning-report/2" ||
      !keysAre(value, ["schema", "scope", "asOf", "validUntil", "metadata", "data"]) || !current(value, scope, at)) return null;
  const info = metadata(value.metadata, at), data = decodeLiveChevroletDashboard(value.data, scope, at);
  if (!info || info.status !== "ready" || info.reportId !== expectedReportId || !data ||
      value.asOf !== data.asOf || value.validUntil !== data.validUntil || stamp(value.validUntil) > stamp(info.expiresAt)) return null;
  return { schema: "autospy-morning-report/2", scope: { ...scope }, asOf: data.asOf, validUntil: data.validUntil,
    metadata: { ...info, status: "ready" }, data };
}
