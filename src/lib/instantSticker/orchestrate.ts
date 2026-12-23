import { CHECK_DIGIT_MESSAGE, normalizeScannedVin, vinCheckDigit, type VinScanSource } from "@/lib/vinScan";
import {
  base64ToBytes, drawable, lookupRequest, parseInstantVinAnswer, renderRequest,
  type InstantVinAnswer, type InstantVinRequest,
} from "@/lib/instantVin";
import type {
  FlowPhase, InstantStickerAccess, InstantStickerOutcome, InstantStickerRun, InstantStickerTrace,
  InstantVinPort, InventoryPort, InventoryResult, ScanIdentity, StickerAnswer,
} from "./contract";
import { reuseExpiry, type ReuseRecord, type ReuseStore } from "./sessionReuse";

/** Where the characters came from. OCR text reaches here only after a person confirmed it. */
export type EntrySource = VinScanSource | "ocr";

// A stock number is 3 to 10 characters, starts with a letter or digit, and is never 17
// VIN characters; anything else that fails VIN validation is a bad VIN.
const STOCK_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,9}$/;

export type ParsedEntry =
  | { kind: "vin"; vin: string }
  | { kind: "stock"; stock: string }
  | { kind: "invalid"; message: string };

export function parseEntry(raw: string, source: EntrySource): ParsedEntry {
  const read = normalizeScannedVin(raw, source === "barcode" ? "barcode" : "typed");
  if (read.ok) {
    // The server refuses a failed check digit too; refusing it here spends no inventory read either.
    return vinCheckDigit(read.vin) === "failed" ? { kind: "invalid", message: CHECK_DIGIT_MESSAGE } : { kind: "vin", vin: read.vin };
  }
  const text = String(raw ?? "").trim().toUpperCase();
  if (source === "typed" && read.reason === "too_short" && STOCK_PATTERN.test(text)) {
    return { kind: "stock", stock: text };
  }
  return { kind: "invalid", message: read.message };
}

export interface RunInput {
  raw: string;
  source: EntrySource;
  access: InstantStickerAccess;
  /** Null when the signed-in person has no dealership. */
  identity: ScanIdentity | null;
  inventory: InventoryPort;
  instantVin: InstantVinPort;
  reuse: ReuseStore;
  signal: AbortSignal;
  /** False keeps every confirmed miss on this side: nothing is sent to instant-vin. */
  liveLookups?: boolean;
  /** Monotonic clock for timings. */
  now?: () => number;
  /** Wall clock for expiry. */
  clock?: () => number;
  /** Told which step is in flight, so the screen can say what it is waiting on. */
  onPhase?: (phase: FlowPhase, vin: string | null) => void;
}

const fromInventory = (r: InventoryResult): InstantStickerOutcome | null => {
  if (r.status === "in_stock") return { kind: "in_stock", vehicle: r.vehicle };
  if (r.status === "ambiguous") return { kind: "ambiguous_match", count: r.count };
  if (r.status === "failed") return { kind: "lookup_failed", where: "inventory" };
  if (r.status === "unauthorized") return { kind: "unauthorized", denial: "inventory" };
  return null;
};

export function outcomeOfAnswer(a: Exclude<InstantVinAnswer, { kind: "result" }>, vin: string, clock: () => number): InstantStickerOutcome {
  if (a.kind === "broken") return { kind: "service_error", vin, why: a.why === "no_answer" ? "network" : a.why };
  switch (a.refusal) {
    case "inventory_match": return { kind: "server_match", vin };
    case "inventory_ambiguous": return { kind: "ambiguous_match", count: null };
    case "inventory_unconfirmed": return { kind: "lookup_failed", where: "server" };
    case "unauthorized": return { kind: "unauthorized", denial: "server" };
    case "invalid_vin": return { kind: "invalid_vin", message: CHECK_DIGIT_MESSAGE };
    case "cancelled": return { kind: "cancelled" };
    default:
      return {
        kind: "refused", vin, refusal: a.refusal, reason: [a.reason, a.detail].filter(Boolean).join(" "),
        retryAfterSeconds: a.retryAfterSeconds,
        retryAt: a.retryAfterSeconds === null ? null : clock() + a.retryAfterSeconds * 1000,
      };
  }
}

const answerOf = (r: ReuseRecord): StickerAnswer => ({
  result: r.result, previewSvg: r.previewSvg, pages: r.pages, dataRevision: r.dataRevision,
  reusable: !!r.token, expiresAt: r.expiresAt, serverTimings: null,
});

/** Keeps a result for this tab and returns what the viewer shows. */
export function remember(
  reuse: ReuseStore, identity: ScanIdentity, vin: string, a: Extract<InstantVinAnswer, { kind: "result" }>, clock: () => number,
  prior: ReuseRecord | null = null,
): StickerAnswer {
  const token = a.reuse?.token ?? prior?.token ?? null;
  // A presented session keeps the expiry it was given; a new one is timed from here (COR-09).
  const expiresAt = a.reuse
    ? (prior?.token && prior.token === a.reuse.token ? prior.expiresAt : reuseExpiry(token, a.reuse.expiresAt, clock(), a.result.generated_at))
    : prior?.expiresAt ?? reuseExpiry(null, null, clock());
  const previewSvg = drawable(a) ? a.sticker!.previewSvg : prior?.previewSvg ?? null;
  const record: ReuseRecord = {
    v: 1, userId: identity.userId, tenantId: identity.tenantId, vin, token, expiresAt, storedAt: clock(),
    dataRevision: a.dataRevision ?? prior?.dataRevision ?? null, result: a.result, previewSvg,
    pages: a.sticker?.pages ?? prior?.pages ?? null,
  };
  reuse.put(record);
  return { ...answerOf(record), serverTimings: a.timings };
}

const canRedraw = (r: ReuseRecord): boolean =>
  !!r.token && !r.previewSvg && (r.result.state === "complete" || r.result.state === "partial");

/**
 * One scan or entry, start to finish. instant-vin is reached only for an
 * allowed caller with a dealership, a valid VIN, and an inventory read that
 * succeeded and found nothing. A VIN this tab already looked up is shown from
 * the session copy (or redrawn by presenting its decode session) without a new lookup.
 */
export async function runInstantSticker(input: RunInput): Promise<InstantStickerRun> {
  const now = input.now ?? (() => performance.now());
  const clock = input.clock ?? (() => Date.now());
  const trace: InstantStickerTrace = { inventoryCalls: 0, lookupCalls: 0, renderCalls: 0, inventoryMs: null, lookupMs: null, renderMs: null };
  const done = (outcome: InstantStickerOutcome): InstantStickerRun => ({ outcome, trace });
  const cancelled = () => input.signal.aborted;

  if (input.access.denial) return done({ kind: "unauthorized", denial: input.access.denial });

  const entry = parseEntry(input.raw, input.source);
  if (entry.kind === "invalid") return done({ kind: "invalid_vin", message: entry.message });
  if (!input.identity) return done({ kind: "unauthorized", denial: "no_tenant" });
  const identity = input.identity;
  if (cancelled()) return done({ kind: "cancelled" });

  const lookupInventory = async (call: () => Promise<InventoryResult>, vin: string | null): Promise<InventoryResult> => {
    const started = now();
    trace.inventoryCalls += 1;
    input.onPhase?.("inventory", vin);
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
    const found = await lookupInventory(() => byStock(entry.stock, { signal: input.signal }), null);
    if (cancelled()) return done({ kind: "cancelled" });
    return done(fromInventory(found) ?? { kind: "stock_miss", stock: entry.stock, lookupConnected: true });
  }

  const vin = entry.vin;
  const found = await lookupInventory(() => input.inventory.byVin(vin, { signal: input.signal }), vin);
  if (cancelled()) return done({ kind: "cancelled" });
  const settled = fromInventory(found);
  if (settled) return done(settled);

  // A lookup is never aborted with the screen: the server may already be buying the decode, so
  // its answer is kept for the next scan of the VIN even when this one was cancelled (COR-03).
  const call = async (body: InstantVinRequest, mode: "lookup" | "render"): Promise<InstantVinAnswer | "thrown"> => {
    const started = now();
    if (mode === "lookup") trace.lookupCalls += 1; else trace.renderCalls += 1;
    input.onPhase?.(mode, vin);
    try {
      return parseInstantVinAnswer(await input.instantVin.call(body, mode === "lookup" ? {} : { signal: input.signal }), { mode, vin: mode === "lookup" ? vin : undefined, now: clock() });
    } catch {
      return "thrown";
    } finally {
      const ms = now() - started;
      if (mode === "lookup") trace.lookupMs = ms; else trace.renderMs = ms;
    }
  };

  const key = { userId: identity.userId, tenantId: identity.tenantId, vin };
  input.onPhase?.("reuse", vin);
  const held = input.reuse.get(key);
  if (held && !canRedraw(held)) return done({ kind: "result", vin, answer: answerOf(held), via: "session" });
  if (held && held.token) {
    const redrawn = await call(renderRequest(identity.tenantId, vin, held.token, "svg"), "render");
    if (cancelled()) return done({ kind: "cancelled" });
    if (redrawn !== "thrown" && redrawn.kind === "result" && redrawn.result.vin.toUpperCase() === vin) {
      return done({ kind: "result", vin, answer: remember(input.reuse, identity, vin, redrawn, clock, held), via: "render" });
    }
    // Only a token the server refused falls back to a lookup; a dropped request or any other
    // answer keeps the copy and its token, so one flaky request never buys the decode again (COR-02).
    if (redrawn === "thrown") return done({ kind: "service_error", vin, why: "network" });
    if (redrawn.kind === "result") return done({ kind: "service_error", vin, why: "vin_mismatch" });
    if (redrawn.kind === "broken" || !redrawn.refusal.startsWith("reuse_")) return done(outcomeOfAnswer(redrawn, vin, clock));
    input.reuse.drop(key);
  }

  if (input.liveLookups === false) return done({ kind: "service_error", vin, why: "live_off" });
  const pending = call(lookupRequest(vin, identity.tenantId, "data"), "lookup");
  void pending.then((a) => {
    if (cancelled() && a !== "thrown" && a.kind === "result") remember(input.reuse, identity, vin, a, clock);
  });
  const answer = await Promise.race([
    pending,
    new Promise<"aborted">((resolve) => {
      if (input.signal.aborted) resolve("aborted");
      input.signal.addEventListener("abort", () => resolve("aborted"), { once: true });
    }),
  ]);
  if (answer === "aborted" || cancelled()) return done({ kind: "cancelled" });
  if (answer === "thrown") return done({ kind: "service_error", vin, why: "network" });
  if (answer.kind !== "result") return done(outcomeOfAnswer(answer, vin, clock));
  return done({ kind: "result", vin, answer: remember(input.reuse, identity, vin, answer, clock), via: "lookup" });
}

export type PdfOutcome =
  | { ok: true; bytes: Uint8Array; via: "render" | "lookup" }
  | { ok: false; outcome: InstantStickerOutcome };

/**
 * The server's PDF for a sticker on screen. With a decode session it is a
 * lookup that presents the session, which buys nothing. Without one (no
 * session key on the server, or the session was refused) it is a lookup
 * asking for the PDF, which the claim ledger may refuse as recently decoded;
 * that refusal is returned as it came.
 */
export async function stickerPdf(input: {
  identity: ScanIdentity;
  vin: string;
  instantVin: InstantVinPort;
  reuse: ReuseStore;
  signal: AbortSignal;
  clock?: () => number;
}): Promise<PdfOutcome> {
  const clock = input.clock ?? (() => Date.now());
  const { identity } = input;
  const vin = input.vin.toUpperCase();
  const key = { userId: identity.userId, tenantId: identity.tenantId, vin };
  const fail = (outcome: InstantStickerOutcome): PdfOutcome => ({ ok: false, outcome });
  const ask = async (body: InstantVinRequest, mode: "lookup" | "render"): Promise<InstantVinAnswer | null> => {
    try {
      return parseInstantVinAnswer(await input.instantVin.call(body, { signal: input.signal }), { mode, vin: mode === "lookup" ? vin : undefined, now: clock() });
    } catch {
      return null;
    }
  };

  const held = input.reuse.get(key);
  if (held?.token) {
    const a = await ask(renderRequest(identity.tenantId, vin, held.token, "pdf"), "render");
    if (input.signal.aborted) return fail({ kind: "cancelled" });
    if (!a) return fail({ kind: "service_error", vin, why: "network" });
    if (a.kind === "result") {
      return a.sticker?.pdfBase64 && a.result.vin.toUpperCase() === vin
        ? { ok: true, bytes: base64ToBytes(a.sticker.pdfBase64), via: "render" }
        : fail({ kind: "refused", vin, refusal: "unsupported", reason: "no_pdf", retryAfterSeconds: null, retryAt: null });
    }
    // Only a refused token falls back to a lookup; any other refusal is the answer.
    if (a.kind === "refusal" && a.refusal.startsWith("reuse_")) input.reuse.forgetToken(key);
    else return fail(outcomeOfAnswer(a, vin, clock));
  }

  const a = await ask(lookupRequest(vin, identity.tenantId, "pdf"), "lookup");
  if (input.signal.aborted) return fail({ kind: "cancelled" });
  if (!a) return fail({ kind: "service_error", vin, why: "network" });
  if (a.kind !== "result") return fail(outcomeOfAnswer(a, vin, clock));
  remember(input.reuse, identity, vin, a, clock, input.reuse.get(key));
  if (!a.sticker?.pdfBase64) return fail({ kind: "refused", vin, refusal: "unsupported", reason: "no_pdf", retryAfterSeconds: null, retryAt: null });
  return { ok: true, bytes: base64ToBytes(a.sticker.pdfBase64), via: "lookup" };
}
