export interface StudioOnboardingQueueItem {
  requestId: string;
  submittedAt: string;
  dealerName: string;
  contactName: string;
  email: string;
  role: string;
  sample: boolean;
  state: "verification_pending";
}

/** Validate before server serialization as well as before an administrator render. */
export function parseStudioOnboardingQueue(input: unknown): StudioOnboardingQueueItem[] | null {
  if (!Array.isArray(input) || input.length > 50) return null;
  const keys = ["requestId", "submittedAt", "dealerName", "contactName", "email", "role", "sample", "state"];
  for (const row of input) {
    if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).length !== keys.length || keys.some(k => !(k in row))) return null;
    if (typeof row.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.requestId)) return null;
    if (typeof row.submittedAt !== "string" || !Number.isFinite(Date.parse(row.submittedAt))) return null;
    if (typeof row.sample !== "boolean" || row.state !== "verification_pending") return null;
    for (const k of ["dealerName", "contactName", "email", "role"]) if (typeof row[k] !== "string" || !row[k].trim() || row[k].length > 254 || /[\u0000-\u001f\u007f]/.test(row[k])) return null;
  }
  return input as StudioOnboardingQueueItem[];
}
