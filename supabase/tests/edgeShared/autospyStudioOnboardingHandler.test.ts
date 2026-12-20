// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleStudioOnboardingRequest, ONBOARDING_REQUEST_BYTES } from "../../functions/autospy-studio/onboardingHandler.ts";
import { parseStudioOnboardingQueue } from "../../functions/autospy-studio/onboardingQueue.ts";

const commandId = "a1000000-0000-4000-8000-000000000001";
const token = "a".repeat(43);
const input = { token, commandId, contact: { name: "Test Manager", email: "manager@example.test", role: "General manager" }, consent: true };
const success = { requestId: "a1000000-0000-4000-8000-000000000002", state: "verification_pending", replayed: false };
const request = (body: unknown = input) => new Request("https://example.test/onboarding/request", { method: "POST", body: JSON.stringify(body) });

describe("Studio public onboarding request boundary", () => {
  it("hashes the private token and forwards only normalized contact and command", async () => {
    const persist = vi.fn(async () => success);
    const out = await handleStudioOnboardingRequest(request({ ...input, contact: { ...input.contact, name: " Test Manager ", email: "MANAGER@example.test" } }), { enabled: true, request: persist });
    expect(out).toEqual({ status: 201, body: { ...success, ok: true } });
    expect(persist).toHaveBeenCalledWith({ tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/), commandId, name: "Test Manager", email: "manager@example.test", role: "General manager", consent: true });
    expect(JSON.stringify(persist.mock.calls)).not.toContain(token);
  });
  it("preserves replay success without claiming operational activation", async () => {
    expect(await handleStudioOnboardingRequest(request(), { enabled: true, request: async () => ({ ...success, replayed: true }) })).toEqual({ status: 200, body: { ...success, replayed: true, ok: true } });
  });
  it("does not parse or persist when independently disabled", async () => {
    const persist = vi.fn();
    expect((await handleStudioOnboardingRequest(request(null), { enabled: false, request: persist })).status).toBe(503);
    expect(persist).not.toHaveBeenCalled();
  });
  it.each([null, [], { ...input, tenantId: commandId }, { ...input, competitorIds: [] }, { ...input, contact: { ...input.contact, dealerId: "fake" } }, { ...input, consent: false }])("rejects invalid public input without persistence: %j", async body => {
    const persist = vi.fn();
    expect((await handleStudioOnboardingRequest(request(body), { enabled: true, request: persist })).status).toBe(400);
    expect(persist).not.toHaveBeenCalled();
  });
  it("rejects oversized streamed content even without a content length", async () => {
    const persist = vi.fn();
    const req = new Request("https://example.test", { method: "POST", body: "x".repeat(ONBOARDING_REQUEST_BYTES + 1) });
    expect((await handleStudioOnboardingRequest(req, { enabled: true, request: persist })).status).toBe(400);
    expect(persist).not.toHaveBeenCalled();
  });
  it("uses a generic unavailable result for an atomically refused link", async () => {
    expect(await handleStudioOnboardingRequest(request(), { enabled: true, request: async () => null })).toEqual({ status: 404, body: { ok: false, error: "request_unavailable" } });
  });
  it.each([["command_conflict", 409], ["request_limit", 429]] as const)("preserves definite %s refusal", async (error, status) => {
    expect(await handleStudioOnboardingRequest(request(), { enabled: true, request: async () => ({ error }) })).toEqual({ status, body: { ok: false, error } });
  });
  it.each([
    { ...success, ok: false }, { ...success, email: "secret@example.test" }, { ...success, state: "active" },
    { ...success, requestId: "not-a-uuid" }, { error: "command_conflict", contact: input.contact }, [], true, "saved", { error: "unrecognized" },
  ])("refuses malformed or private RPC data before success serialization: %j", async value => {
    expect(await handleStudioOnboardingRequest(request(), { enabled: true, request: async () => value })).toEqual({ status: 503, body: { ok: false, error: "outcome_unknown" } });
  });
  it("reports uncertain persistence without automatic retry or raw exception", async () => {
    const persist = vi.fn(async () => { throw new Error("secret database detail"); });
    const out = await handleStudioOnboardingRequest(request(), { enabled: true, request: persist });
    expect(out).toEqual({ status: 503, body: { ok: false, error: "outcome_unknown" } });
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

describe("Private operator queue serialization", () => {
  const item = { requestId: success.requestId, submittedAt: "2026-12-13T14:00:00Z", dealerName: "Prospect Dealer", contactName: "Test Manager", email: "manager@example.test", role: "GM", sample: true, state: "verification_pending" };
  it("accepts only the intended private review projection", () => { expect(parseStudioOnboardingQueue([item])).toEqual([item]); });
  it.each([[{ ...item, token: "secret" }], [{ ...item, tenantId: commandId }], [{ ...item, state: "active" }], [{ ...item, submittedAt: "invalid" }], [null], Array(51).fill(item)])("rejects invalid or unexpected fields before serialization", value => { expect(parseStudioOnboardingQueue(value)).toBeNull(); });
});
