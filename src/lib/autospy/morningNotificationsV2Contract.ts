import type { AutospyScope } from "./contracts";
import { runtimeOem } from "./oemRuntime";
import type { MorningNotificationItemV2, MorningNotificationsV2, MorningNotificationSeenV2 } from "./morningNotificationsV2";
export type { MorningNotificationItemV2, MorningNotificationsV2, MorningNotificationSeenV2 } from "./morningNotificationsV2";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const ITEM_KEYS = ["reportId", "itemVersion", "reportDate", "timezone", "publishedAt", "dueAt", "expiresAt", "seenAt"];
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const keysAre = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
const uuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
function date(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value;
}
function stamp(value: unknown): number {
  return typeof value === "string" && ISO.test(value) && date(value.slice(0, 10)) ? Date.parse(value) : NaN;
}
function timezone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 100 || !/^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)*$/.test(value)) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0); return true; } catch { return false; }
}
function current(value: Record<string, unknown>, scope: AutospyScope, at: number): boolean {
  const s = object(value.scope), start = stamp(value.asOf), end = stamp(value.validUntil);
  return !!s && keysAre(s, ["tenantId", "rooftopId", "oem"]) && uuid(scope.tenantId) && uuid(scope.rooftopId) &&
    runtimeOem(scope.oem) !== null && s.tenantId === scope.tenantId && s.rooftopId === scope.rooftopId && s.oem === scope.oem &&
    [at, start, end].every(Number.isFinite) && start <= at && end > at && end > start && end - start <= 15_000;
}
function item(value: unknown, asOf: number): MorningNotificationItemV2 | null {
  const row = object(value);
  if (!row || !keysAre(row, ITEM_KEYS) || !uuid(row.reportId) || typeof row.itemVersion !== "string" || !SHA256.test(row.itemVersion) ||
      !date(row.reportDate) || !timezone(row.timezone) || typeof row.publishedAt !== "string" ||
      typeof row.dueAt !== "string" || typeof row.expiresAt !== "string" ||
      (row.seenAt !== null && typeof row.seenAt !== "string")) return null;
  const published = stamp(row.publishedAt), due = stamp(row.dueAt), end = stamp(row.expiresAt), seen = stamp(row.seenAt);
  if (![published, due, end].every(Number.isFinite) || published > asOf || due > asOf || end <= asOf ||
      end <= published || end <= due ||
      (row.seenAt !== null && (!Number.isFinite(seen) || seen < published || seen < due || seen > asOf))) return null;
  return { reportId: row.reportId, itemVersion: row.itemVersion, reportDate: row.reportDate, timezone: row.timezone,
    publishedAt: row.publishedAt, dueAt: row.dueAt, expiresAt: row.expiresAt, seenAt: row.seenAt };
}

// Reject the entire envelope on a contract error. Do not repair counts, drop
// unfamiliar fields or keep a partially decoded protected inbox visible.
export function decodeMorningNotificationsV2(raw: unknown, scope: AutospyScope, at: number): MorningNotificationsV2 | null {
  try {
    const value = object(raw);
    if (!value || value.schema !== "autospy-morning-notifications/2" ||
        !keysAre(value, ["schema", "scope", "asOf", "validUntil", "items", "unseenCount"]) || !current(value, scope, at) ||
        !Array.isArray(value.items) || value.items.length > 50 || typeof value.unseenCount !== "number" ||
        !Number.isSafeInteger(value.unseenCount) || value.unseenCount < 0) return null;
    const items: MorningNotificationItemV2[] = [], ids = new Set<string>();
    const start = stamp(value.asOf), end = stamp(value.validUntil);
    for (const rawItem of value.items) {
      const row = item(rawItem, start);
      if (!row || ids.has(row.reportId.toLowerCase()) || end > stamp(row.expiresAt)) return null;
      ids.add(row.reportId.toLowerCase());
      items.push(row);
    }
    if (value.unseenCount !== items.filter(row => row.seenAt === null).length ||
        new TextEncoder().encode(JSON.stringify(value)).byteLength > 256_000) return null;
    return { schema: "autospy-morning-notifications/2",
      scope: { tenantId: scope.tenantId, rooftopId: scope.rooftopId, oem: scope.oem },
      asOf: value.asOf as string, validUntil: value.validUntil as string, items, unseenCount: value.unseenCount };
  } catch {
    return null;
  }
}

export function decodeMorningNotificationSeenV2(
  raw: unknown, scope: AutospyScope, at: number, expectedReportId: string, expectedCommandId: string,
): MorningNotificationSeenV2 | null {
  try {
    const value = object(raw);
    if (!value || value.schema !== "autospy-morning-notification-seen/2" ||
        !keysAre(value, ["schema", "scope", "asOf", "validUntil", "reportId", "seenAt", "commandId", "replayed"]) ||
        !current(value, scope, at) || !uuid(expectedReportId) || !uuid(expectedCommandId) ||
        value.reportId !== expectedReportId || value.commandId !== expectedCommandId ||
        typeof value.seenAt !== "string" || !Number.isFinite(stamp(value.seenAt)) || stamp(value.seenAt) > stamp(value.asOf) ||
        typeof value.replayed !== "boolean" || new TextEncoder().encode(JSON.stringify(value)).byteLength > 256_000) return null;
    return { schema: "autospy-morning-notification-seen/2",
      scope: { tenantId: scope.tenantId, rooftopId: scope.rooftopId, oem: scope.oem },
      asOf: value.asOf as string, validUntil: value.validUntil as string, reportId: expectedReportId,
      seenAt: value.seenAt, commandId: expectedCommandId, replayed: value.replayed };
  } catch {
    return null;
  }
}
