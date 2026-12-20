import { studioRouteEnabled } from "./adminTransport";

export const MANUAL_ARTWORK_LIMIT = 2 * 1024 * 1024;
const TICKET = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const PROFILES = ["inventory-oem-classic-3x2", "inventory-oem-signature-3x2"];
export const manualArtworkIntakeEnabled = () => studioRouteEnabled() && import.meta.env.VITE_MARKETPASS_MANUAL_ARTWORK_INTAKE === "on";
export const validManualArtwork = (ticket: string, file: Blob | null): file is Blob =>
  TICKET.test(ticket) && file !== null && file.type === "image/png" && file.size > 0 && file.size <= MANUAL_ARTWORK_LIMIT;

export interface ManualArtworkReceipt {
  receiptVersion: 1;
  state: "pending-review";
  ticketId: string;
  candidateId: string;
  sha256: string;
  profile: string;
  width: 1920;
  height: 1280;
  replayed: boolean;
}

export function parseManualArtworkReceipt(raw: unknown, ticketId: string, status: number): ManualArtworkReceipt | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || (status !== 200 && status !== 201)) return null;
  const r = raw as Record<string, unknown>;
  const keys = ["candidateId", "height", "profile", "receiptVersion", "replayed", "sha256", "state", "ticketId", "width"];
  if (Object.keys(r).sort().join("|") !== keys.join("|")) return null;
  return TICKET.test(ticketId) && r.ticketId === ticketId && r.receiptVersion === 1 && r.state === "pending-review"
    && typeof r.candidateId === "string" && TICKET.test(r.candidateId) && typeof r.sha256 === "string" && SHA.test(r.sha256)
    && typeof r.profile === "string" && PROFILES.includes(r.profile) && r.width === 1920 && r.height === 1280
    && r.replayed === (status === 200) ? r as unknown as ManualArtworkReceipt : null;
}

export async function submitManualArtwork(ticket: string, file: Blob, getAccessToken: () => Promise<string | null>): Promise<ManualArtworkReceipt> {
  if (!manualArtworkIntakeEnabled() || !validManualArtwork(ticket, file)) throw new Error("Private intake is not available for this file or build.");
  const token = await getAccessToken();
  if (!token || !/^[A-Za-z0-9._-]{20,4096}$/.test(token)) throw new Error("Sign in again before submitting an intake ticket.");
  // Fixed same-origin path and raw file. No browser-supplied storage URL,
  // tenant, review state, rights metadata or backend credentials.
  const response = await fetch("/api/marketpass/admin/manual-intake/" + ticket, {
    method: "POST", headers: { "content-type": "image/png", authorization: "Bearer " + token, accept: "application/json" },
    body: file, credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
  }).catch(() => null);
  const status = response?.status;
  if (status === 404) throw new Error("The staging route or current intake ticket is unavailable.");
  if (status === 409) throw new Error("Intake authority changed. Verify the ticket and audit before retrying.");
  if (status === 422) throw new Error("The PNG failed validation or did not match the file pinned to this ticket.");
  if (!response || response.redirected || !/^application\/json\b/.test(response.headers.get("content-type") ?? "")
    || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get("cache-control") ?? "")) {
    throw new Error("Intake could not be confirmed. Have the reviewer check the intake record before retrying.");
  }
  const receipt = parseManualArtworkReceipt(await response.json().catch(() => null), ticket, response.status);
  if (!receipt) throw new Error("No matching pending-review receipt was confirmed. Have the reviewer check before retrying.");
  return receipt;
}
