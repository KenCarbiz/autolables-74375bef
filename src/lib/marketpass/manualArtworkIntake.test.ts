import { expect, it, vi } from "vitest";
import { MANUAL_ARTWORK_LIMIT, parseManualArtworkReceipt, submitManualArtwork, validManualArtwork } from "./manualArtworkIntake";

const ticketId = "10000000-0000-4000-8000-000000000001", candidateId = "10000000-0000-4000-8000-000000000002";
const proof = { receiptVersion: 1, state: "pending-review", ticketId, candidateId, sha256: "a".repeat(64),
  profile: "inventory-oem-classic-3x2", width: 1920, height: 1280, replayed: false };
const file = new Blob(["fixture"], { type: "image/png" });
const response = (value: unknown) => new Response(JSON.stringify(value), { status: 201, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });

it("rejects non-PNG, oversized selections and wrong ticket IDs without a request", () => {
  expect(validManualArtwork(ticketId, file)).toBe(true);
  expect(validManualArtwork(ticketId, new Blob(["fixture"], { type: "image/jpeg" }))).toBe(false);
  expect(validManualArtwork(ticketId, new Blob([new Uint8Array(MANUAL_ARTWORK_LIMIT + 1)], { type: "image/png" }))).toBe(false);
  expect(validManualArtwork("bad", file)).toBe(false);
});

it("only accepts the exact pending-review receipt for that ticket", () => {
  expect(parseManualArtworkReceipt(proof, ticketId, 201)).toEqual(proof);
  expect(parseManualArtworkReceipt(proof, candidateId, 201)).toBeNull();
  expect(parseManualArtworkReceipt({ ...proof, width: 1536 }, ticketId, 201)).toBeNull();
  expect(parseManualArtworkReceipt({ ...proof, state: "approved" }, ticketId, 201)).toBeNull();
  expect(parseManualArtworkReceipt({ ...proof, storageKey: "do-not-disclose" }, ticketId, 201)).toBeNull();
  expect(parseManualArtworkReceipt(proof, ticketId, 200)).toBeNull();
});

it("defaults closed, and sends the unchanged PNG only to the authenticated same-origin staging route", async () => {
  const get = async () => "eyJhbGciOiJIUzI1NiJ9.session.signature";
  const fetcher = vi.fn(async () => response(proof));
  vi.stubGlobal("fetch", fetcher);
  vi.stubEnv("VITE_MARKETPASS_IMAGE_STUDIO_ROUTE", "on");
  vi.stubEnv("VITE_MARKETPASS_MANUAL_ARTWORK_INTAKE", "off");
  try {
    await expect(submitManualArtwork(ticketId, file, get)).rejects.toThrow("not available");
    expect(fetcher).not.toHaveBeenCalled();
    vi.stubEnv("VITE_MARKETPASS_MANUAL_ARTWORK_INTAKE", "on");
    await expect(submitManualArtwork(ticketId, file, get)).resolves.toEqual(proof);
    expect(fetcher).toHaveBeenCalledWith("/api/marketpass/admin/manual-intake/" + ticketId,
      expect.objectContaining({ method: "POST", body: file, mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error" }));
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});
