import { LINK_TOKEN_PATTERN } from "./policy.ts";

/** A prospect request records interest. It carries no tenancy or activation authority. */
export interface StudioOnboardingContact {
  name: string;
  email: string;
  role: string;
}

export interface StudioOnboardingSubmission {
  commandId: string;
  contact: StudioOnboardingContact;
  consent: true;
}

export interface StudioOnboardingRequest extends StudioOnboardingSubmission {
  token: string;
}

export type StudioOnboardingResult =
  | { ok: true; requestId: string; state: "verification_pending"; replayed: boolean }
  | { ok: false; error: string; status?: number };

type Validation<T> = { ok: true; value: T } | { ok: false; error: "invalid_request" };
const INVALID = { ok: false, error: "invalid_request" } as const;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f]/;

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && own.every(key => typeof key === "string" && keys.includes(key));
}

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string" || CONTROL.test(value)) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

function emailAddress(value: unknown): string | null {
  const email = boundedText(value, 254)?.toLowerCase();
  if (!email || /\s/.test(email)) return null;
  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..") || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || domain.length > 253 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return email;
}

export function validateStudioOnboardingSubmission(input: unknown): Validation<StudioOnboardingSubmission> {
  if (!record(input) || !exactKeys(input, ["commandId", "contact", "consent"])) return INVALID;
  if (typeof input.commandId !== "string" || !UUID.test(input.commandId) || input.consent !== true) return INVALID;
  if (!record(input.contact) || !exactKeys(input.contact, ["name", "email", "role"])) return INVALID;
  const name = boundedText(input.contact.name, 100);
  const email = emailAddress(input.contact.email);
  const role = boundedText(input.contact.role, 100);
  if (!name || !email || !role) return INVALID;
  return { ok: true, value: { commandId: input.commandId.toLowerCase(), contact: { name, email, role }, consent: true } };
}

export function validateStudioOnboardingRequest(input: unknown): Validation<StudioOnboardingRequest> {
  if (!record(input) || !exactKeys(input, ["token", "commandId", "contact", "consent"])) return INVALID;
  if (typeof input.token !== "string" || !LINK_TOKEN_PATTERN.test(input.token)) return INVALID;
  const submission = validateStudioOnboardingSubmission({ commandId: input.commandId, contact: input.contact, consent: input.consent });
  return submission.ok ? { ok: true, value: { token: input.token, ...submission.value } } : INVALID;
}

/** Validate an unknown server response before the UI claims a request was saved. */
export function isStudioOnboardingResult(input: unknown): input is StudioOnboardingResult {
  if (!record(input)) return false;
  if (input.ok === true) {
    return exactKeys(input, ["ok", "requestId", "state", "replayed"])
      && typeof input.requestId === "string" && UUID.test(input.requestId)
      && input.state === "verification_pending" && typeof input.replayed === "boolean";
  }
  if (input.ok !== false || !exactKeys(input, "status" in input ? ["ok", "error", "status"] : ["ok", "error"])) return false;
  if (!boundedText(input.error, 100)) return false;
  return !("status" in input) || (typeof input.status === "number" && Number.isInteger(input.status) && (input.status === 0 || input.status >= 400 && input.status <= 599));
}
