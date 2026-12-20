import { describe, expect, it } from "vitest";
import { isStudioOnboardingResult, validateStudioOnboardingRequest, validateStudioOnboardingSubmission } from "../../functions/autospy-studio/onboardingPolicy.ts";

const commandId = "3AF6192B-9141-44A0-8858-260E9B9E6B95";
const valid = () => ({ token: "a".repeat(43), commandId, contact: { name: "  Alex Dealer  ", email: " Alex+SPY@Example.com ", role: " General Manager " }, consent: true });

describe("Studio onboarding request policy", () => {
  it("normalizes the exact public request without supplying dealership authority", () => {
    expect(validateStudioOnboardingRequest(valid())).toEqual({ ok: true, value: { token: "a".repeat(43), commandId: commandId.toLowerCase(), contact: { name: "Alex Dealer", email: "alex+spy@example.com", role: "General Manager" }, consent: true } });
    const { token: _token, ...submission } = valid();
    expect(validateStudioOnboardingSubmission(submission)).toMatchObject({ ok: true, value: { commandId: commandId.toLowerCase() } });
  });

  it.each(["tenantId", "dealerId", "competitorIds", "userId", "verified", "activate", "plan", "redirectTo"])("rejects caller-supplied %s authority or extra state", key => {
    expect(validateStudioOnboardingRequest({ ...valid(), [key]: "untrusted" })).toEqual({ ok: false, error: "invalid_request" });
  });

  it("rejects unknown contact fields and missing required keys", () => {
    const request = valid();
    expect(validateStudioOnboardingRequest({ ...request, contact: { ...request.contact, tenantId: "t" } }).ok).toBe(false);
    expect(validateStudioOnboardingRequest({ ...request, contact: { name: "Alex", email: "alex@example.com" } }).ok).toBe(false);
    const { commandId: _id, ...missing } = request;
    expect(validateStudioOnboardingRequest(missing).ok).toBe(false);
    expect(validateStudioOnboardingSubmission(request).ok).toBe(false);
  });

  it.each([null, [], "request", 4, true, Object.create({ token: "a".repeat(43) })])("rejects invalid request structures", input => {
    expect(validateStudioOnboardingRequest(input).ok).toBe(false);
  });

  it.each([false, "true", 1, null, undefined])("requires explicit boolean consent", consent => {
    expect(validateStudioOnboardingRequest({ ...valid(), consent }).ok).toBe(false);
  });

  it.each(["short", "A".repeat(65), "a".repeat(42) + "=", " " + "a".repeat(43)])("rejects malformed bearer tokens", token => {
    expect(validateStudioOnboardingRequest({ ...valid(), token }).ok).toBe(false);
  });

  it.each(["", "3af6192b", "00000000-0000-0000-0000-000000000000", "3af6192b-9141-44a0-0858-260e9b9e6b95", " " + commandId])("requires a UUID idempotency command", id => {
    expect(validateStudioOnboardingRequest({ ...valid(), commandId: id }).ok).toBe(false);
  });

  it.each(["", " ", "N".repeat(101), "Alex\nHeader", "Alex\u0000Dealer"])("rejects empty, overlong or control-bearing contact text", name => {
    const request = valid();
    expect(validateStudioOnboardingRequest({ ...request, contact: { ...request.contact, name } }).ok).toBe(false);
    expect(validateStudioOnboardingRequest({ ...request, contact: { ...request.contact, role: name } }).ok).toBe(false);
  });

  it.each(["x", "a@@example.com", "a@localhost", ".alex@example.com", "alex..dealer@example.com", "alex@example..com", "alex@-example.com", "alex@example_.com", "Alex Dealer@example.com", "alex@example.com\r\nBCC:other@example.com", `${"a".repeat(65)}@example.com`, `a@${"a".repeat(64)}.com`])("rejects malformed work email addresses", email => {
    const request = valid();
    expect(validateStudioOnboardingRequest({ ...request, contact: { ...request.contact, email } }).ok).toBe(false);
  });

  it("accepts bounded Unicode names and a valid normalized address without mutating input", () => {
    const input = valid();
    input.contact.name = " José O’Connor ";
    Object.freeze(input.contact); Object.freeze(input);
    expect(validateStudioOnboardingRequest(input)).toMatchObject({ ok: true, value: { contact: { name: "José O’Connor" } } });
    expect(input.contact.email).toBe(" Alex+SPY@Example.com ");
  });

  it("admits only the narrow pending-verification response contract", () => {
    const accepted = { ok: true, requestId: commandId, state: "verification_pending", replayed: false };
    expect(isStudioOnboardingResult(accepted)).toBe(true);
    expect(isStudioOnboardingResult({ ...accepted, replayed: true })).toBe(true);
    for (const invalid of [null, {}, { ...accepted, state: "active" }, { ...accepted, requestId: "receipt" }, { ...accepted, replayed: "false" }, { ...accepted, tenantId: commandId }]) expect(isStudioOnboardingResult(invalid)).toBe(false);
    expect(isStudioOnboardingResult({ ok: false, error: "unavailable" })).toBe(true);
    expect(isStudioOnboardingResult({ ok: false, error: "not_found", status: 404 })).toBe(true);
    expect(isStudioOnboardingResult({ ok: false, error: "network", status: 0 })).toBe(true);
    expect(isStudioOnboardingResult({ ok: false, error: "", status: 500 })).toBe(false);
    expect(isStudioOnboardingResult({ ok: false, error: "private", details: "secret" })).toBe(false);
  });
});
