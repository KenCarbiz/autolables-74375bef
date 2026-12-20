// Shared rules for every QR AutoLabels renders: what may be encoded, how big
// the symbol gets, and whether it can still be scanned once printed.

export type QrLevel = "L" | "M" | "Q" | "H";

export const QR_QUIET_ZONE_MODULES = 4;
export const QR_MIN_PRINT_INCHES = 1;
// Smallest module a phone camera reads reliably through glass (about 13 mil).
export const QR_MIN_MODULE_MM = 0.33;
export const QR_MAX_PAYLOAD_BYTES = 300;

// Byte-mode data capacity per version (1-40), ISO/IEC 18004 table 7.
const CAPACITY: Record<QrLevel, number[]> = {
  L: [17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792, 858,
      929, 1003, 1091, 1171, 1273, 1367, 1465, 1528, 1628, 1732, 1840, 1952, 2068, 2188, 2303, 2431, 2563, 2699, 2809, 2953],
  M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666,
      711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331],
  Q: [11, 20, 32, 46, 60, 74, 86, 108, 130, 151, 177, 203, 241, 258, 292, 322, 364, 394, 442, 482,
      509, 565, 611, 661, 715, 751, 805, 868, 908, 982, 1030, 1112, 1168, 1228, 1283, 1351, 1423, 1499, 1579, 1663],
  H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119, 137, 155, 177, 194, 220, 250, 280, 310, 338, 382,
      403, 439, 461, 511, 535, 593, 625, 658, 698, 742, 790, 842, 898, 958, 983, 1051, 1093, 1139, 1219, 1273],
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** The URL to encode, or null when there is nothing real to point at. */
export function normalizeQrUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.toString();
  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return url.toString();
  return null;
}

export function qrVersionFor(bytes: number, level: QrLevel = "M"): number | null {
  const caps = CAPACITY[level];
  for (let v = 1; v <= caps.length; v++) if (bytes <= caps[v - 1]) return v;
  return null;
}

export interface QrCheck {
  ok: boolean;
  url: string | null;
  bytes: number;
  version: number | null;
  /** Modules across, quiet zone included. */
  modules: number | null;
  moduleMm: number | null;
  reasons: Array<"no_url" | "payload_too_long" | "print_too_small" | "modules_too_small">;
}

export function checkQr(raw: string | null | undefined, opts: { level?: QrLevel; printInches?: number } = {}): QrCheck {
  const level = opts.level ?? "M";
  const url = normalizeQrUrl(raw);
  if (!url) return { ok: false, url: null, bytes: 0, version: null, modules: null, moduleMm: null, reasons: ["no_url"] };
  const bytes = utf8Bytes(url);
  const version = bytes <= QR_MAX_PAYLOAD_BYTES ? qrVersionFor(bytes, level) : null;
  if (!version) return { ok: false, url, bytes, version: null, modules: null, moduleMm: null, reasons: ["payload_too_long"] };
  const modules = 17 + 4 * version + 2 * QR_QUIET_ZONE_MODULES;
  const reasons: QrCheck["reasons"] = [];
  let moduleMm: number | null = null;
  if (opts.printInches !== undefined) {
    moduleMm = (opts.printInches * 25.4) / modules;
    if (opts.printInches < QR_MIN_PRINT_INCHES) reasons.push("print_too_small");
    if (moduleMm < QR_MIN_MODULE_MM) reasons.push("modules_too_small");
  }
  return { ok: reasons.length === 0, url, bytes, version, modules, moduleMm, reasons };
}

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Dark modules must read as dark on white: at least 7:1 contrast. */
export function scannableInk(color: string | undefined): string {
  const hex = (color ?? "").trim().replace(/^#/, "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return "#000000";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  const lum = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  return 1.05 / (lum + 0.05) >= 7 ? `#${full}` : "#000000";
}
