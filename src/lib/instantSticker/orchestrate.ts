import { normalizeScannedVin, type VinScanSource } from "@/lib/vinScan";
import type {
  InstantStickerAccess, InstantStickerOutcome, InstantStickerRun, InstantStickerTrace,
  InventoryPort, InventoryResult, VinIntelligencePort,
} from "./contract";

// A stock number is 3 to 10 characters, starts with a letter or digit, and is never 17
// VIN characters; anything else that fails VIN validation is a bad VIN.
const STOCK_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,9}$/;

export type ParsedEntry =
  | { kind: "vin"; vin: string }
  | { kind: "stock"; stock: string }
  | { kind: "invalid"; message: string };

export function parseEntry(raw: string, source: VinScanSource): ParsedEntry {
  const read = normalizeScannedVin(raw, source);
  if (read.ok) return { kind: "vin", vin: read.vin };
  const text = String(raw ?? "").trim().toUpperCase();
  if (source === "typed" && read.reason === "too_short" && STOCK_PATTERN.test(text)) {
    return { kind: "stock", stock: text };
  }
  return { kind: "invalid", message: read.message };
}

export interface RunInput {
  raw: string;
  source: VinScanSource;
  access: InstantStickerAccess;
  inventory: InventoryPort;
  intelligence: VinIntelligencePort;
  signal: AbortSignal;
  now?: () => number;
  /** Told which step is in flight, so the screen can say what it is waiting on. */
  onPhase?: (phase: "inventory" | "provider") => void;
}

const fromInventory = (r: InventoryResult): InstantStickerOutcome | null => {
  if (r.status === "in_stock") return { kind: "in_stock", vehicle: r.vehicle };
  if (r.status === "ambiguous") return { kind: "ambiguous_match", count: r.count };
  if (r.status === "failed") return { kind: "lookup_failed" };
  if (r.status === "unauthorized") return { kind: "unauthorized", denial: "inventory" };
  return null;
};

/**
 * One scan or entry, start to finish. The shared VIN Intelligence service is
 * reached on exactly one path: an allowed caller, a valid VIN, and an
 * inventory lookup that succeeded and found nothing. Every other path returns
 * before the provider port is touched.
 */
export async function runInstantSticker(input: RunInput): Promise<InstantStickerRun> {
  const now = input.now ?? (() => performance.now());
  const trace: InstantStickerTrace = { inventoryCalls: 0, providerCalls: 0, inventoryMs: null, providerMs: null };
  const done = (outcome: InstantStickerOutcome): InstantStickerRun => ({ outcome, trace });
  const cancelled = () => input.signal.aborted;

  if (input.access.denial) return done({ kind: "unauthorized", denial: input.access.denial });

  const entry = parseEntry(input.raw, input.source);
  if (entry.kind === "invalid") return done({ kind: "invalid_vin", message: entry.message });
  if (cancelled()) return done({ kind: "cancelled" });

  const lookupInventory = async (call: () => Promise<InventoryResult>): Promise<InventoryResult> => {
    const started = now();
    trace.inventoryCalls += 1;
    input.onPhase?.("inventory");
    try {
      return await call();
    } catch {
      return { status: "failed" };
    } finally {
      trace.inventoryMs = now() - started;
    }
  };

  if (entry.kind === "stock") {
    if (!input.inventory.byStockNumber) return done({ kind: "stock_miss", stock: entry.stock, lookupConnected: false });
    const byStock = input.inventory.byStockNumber.bind(input.inventory);
    const found = await lookupInventory(() => byStock(entry.stock, { signal: input.signal }));
    if (cancelled()) return done({ kind: "cancelled" });
    return done(fromInventory(found) ?? { kind: "stock_miss", stock: entry.stock, lookupConnected: true });
  }

  const found = await lookupInventory(() => input.inventory.byVin(entry.vin, { signal: input.signal }));
  if (cancelled()) return done({ kind: "cancelled" });
  const settled = fromInventory(found);
  if (settled) return done(settled);

  const started = now();
  trace.providerCalls += 1;
  input.onPhase?.("provider");
  let result;
  try {
    result = await input.intelligence.lookup(entry.vin, { signal: input.signal });
  } catch {
    trace.providerMs = now() - started;
    if (cancelled()) return done({ kind: "cancelled" });
    return done({ kind: "provider_failed", vin: entry.vin, retryable: true, reason: "error" });
  }
  trace.providerMs = now() - started;
  if (cancelled()) return done({ kind: "cancelled" });

  switch (result.status) {
    case "ok":
      return done({ kind: "report", vin: entry.vin, report: result.report });
    case "ambiguous_variant":
      return done({ kind: "ambiguous_variant", vin: entry.vin, candidates: result.candidates });
    case "not_found":
      return done({ kind: "not_found", vin: entry.vin });
    case "unauthorized":
      return done({ kind: "unauthorized", denial: "provider" });
    case "budget_exhausted":
      return done({ kind: "provider_failed", vin: entry.vin, retryable: false, reason: "budget" });
    case "unavailable":
      return done({ kind: "provider_failed", vin: entry.vin, retryable: false, reason: "unavailable" });
    default:
      return done({ kind: "provider_failed", vin: entry.vin, retryable: result.retryable, reason: "error" });
  }
}
