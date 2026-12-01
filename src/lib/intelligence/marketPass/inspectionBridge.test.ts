import { describe, expect, it } from "vitest";
import { conditionFromRow } from "./rowEvidence";
import { assessmentInputsHash, buildMarketPassAssessment } from "./assessment";
import { toPublicContract } from "./publicContract";
import { NOW, iso, settings, usedRow } from "./__fixtures__/rows";

const row = (result = "pass", signed_at = iso(1)) => ({ ...usedRow(), signed_inspection: { result, signed_at } });
const assessment = (r = row()) => buildMarketPassAssessment({ row: r, settings: settings(), nowMs: NOW });

describe("signed inspection to the shared assessment", () => {
  it("uses a dated signed summary as partial evidence, without inventing measurements or recon", () => {
    expect(conditionFromRow(row(), NOW)).toMatchObject({ state: "partial", source: "dealer_inspection", tires32nds: [], brakesMm: [], openItems: null, completedRecon: null });
    const c = toPublicContract(assessment());
    expect(c.vehicleConfidence.evidence).toContainEqual(expect.objectContaining({ key: "inspection", source: "dealer_inspection", retrievedAt: iso(1) }));
    expect(c.vehicleConfidence.gaps.join(" ")).toMatch(/detailed current condition/);
  });
  it("a failed result requires review whatever the asking price", () => {
    expect(assessment(row("fail")).vehicleConfidence).toMatchObject({ state: "review", label: "Review recommended" });
    expect(assessment(row("fail")).vehicleConfidence.findings.join(" ")).toMatch(/failed result/);
  });
  it.each(["", "unknown", "pending"])("does not interpret %j as a pass", result => {
    expect(conditionFromRow(row(result), NOW).state).toBe("unknown");
  });
  it("rejects an invalid or future signature date", () => {
    expect(conditionFromRow(row("pass", "invalid"), NOW).state).toBe("unknown");
    expect(conditionFromRow(row("pass", new Date(NOW + 86400000).toISOString()), NOW).state).toBe("unknown");
  });
  it("keeps an old inspection on file without calling current condition verified", () => {
    const a = assessment(row("pass", iso(40)));
    expect(a.vehicleConfidence.evidence.find(e => e.key === "inspection")?.freshness).toBe("stale");
    expect(conditionFromRow(row("pass", iso(40)), NOW).state).toBe("unknown");
  });
  it("feed recon claims cannot stand in for a signed record", () => {
    expect(conditionFromRow({ ...usedRow(), recon: { inspection: { passed: true, date: iso(1) } } } as never, NOW).state).toBe("unknown");
  });
  it("includes the signature/result in the inputs hash", () => {
    expect(assessmentInputsHash(row(), settings())).not.toBe(assessmentInputsHash(row("fail"), settings()));
  });
});

import { summarizeRecon, summarizeSignedInspection } from "./rowEvidence";
import { marketPassRevision } from "../../marketPass/revision";

describe("item-level inspection and recon evidence", () => {
  const withItems = (result: string, checklist: { result: string }[]) =>
    ({ ...usedRow(), signed_inspection: summarizeSignedInspection({ result, signed_at: iso(1), checklist }) });
  it("reduces a checklist to counts and never keeps labels or notes", () => {
    const s = summarizeSignedInspection({ result: "PASS", signed_at: iso(1), checklist: [{ key: "a", label: "Brakes", result: "pass" }, { result: "fail" }, { result: "na" }], failure_notes: "secret" } as never);
    expect(s).toEqual({ result: "pass", signed_at: iso(1), items: { total: 3, failed: 1, na: 1 } });
    expect(JSON.stringify(s)).not.toMatch(/Brakes|secret/);
  });
  it("a passed result with failed checklist items asks for review, not a clean finding", () => {
    const vc = buildMarketPassAssessment({ row: withItems("pass", [{ result: "pass" }, { result: "fail" }]), settings: settings(), nowMs: NOW }).vehicleConfidence;
    expect(vc.findings.join(" ")).toMatch(/1 checklist item failed/);
    expect(vc.findings.join(" ")).not.toMatch(/measurements are not on record/);
    expect(vc.state).toBe("review");
  });
  it("states the checklist count on a clean pass and still names the missing measurements", () => {
    const vc = buildMarketPassAssessment({ row: withItems("pass", [{ result: "pass" }, { result: "pass" }, { result: "na" }]), settings: settings(), nowMs: NOW }).vehicleConfidence;
    expect(vc.findings.join(" ")).toMatch(/2 of 2 checklist items passed\); tire and brake measurements are not on record/);
  });
  it("a conditional result is reviewed, never a pass", () => {
    const vc = buildMarketPassAssessment({ row: row("conditional"), settings: settings(), nowMs: NOW }).vehicleConfidence;
    expect(vc.findings.join(" ")).toMatch(/conditional result/);
    expect(vc.findings.join(" ")).not.toMatch(/records a passed result/);
    expect(vc.state).toBe("review");
  });
  it("connects a completed recon estimate without claiming no open concerns", () => {
    const recon = summarizeRecon({ status: "completed", updated_at: iso(2) }, [{ approval_status: "approved" }, { approval_status: "auto_approved" }, { approval_status: "deferred" }, { approval_status: "declined" }]);
    expect(recon).toEqual({ status: "completed", completed_at: iso(2), approved_items: 2, deferred_items: 1 });
    const c = conditionFromRow({ ...row(), recon_evidence: recon }, NOW);
    expect(c.completedRecon).toBe(2);
    expect(c.openItems).toBeNull();
    const a = buildMarketPassAssessment({ row: { ...row(), recon_evidence: recon }, settings: settings(), nowMs: NOW });
    expect(a.vehicleConfidence.findings.join(" ")).toMatch(/marked completed with 2 approved items/);
    expect(a.vehicleConfidence.gaps.join(" ")).toMatch(/1 reconditioning item was deferred/);
    expect(toPublicContract(a).vehicleConfidence.evidence.map(e => e.key)).toContain("recon");
  });
  it("an open or voided estimate is not completion", () => {
    expect(summarizeRecon({ status: "voided" }, [])).toBeNull();
    const c = conditionFromRow({ ...usedRow(), recon_evidence: summarizeRecon({ status: "approved", updated_at: iso(1) }, [{ approval_status: "approved" }]) }, NOW);
    expect(c.completedRecon).toBeNull();
    expect(c.reasons).toContain("recon_estimate_not_completed");
  });
});

describe("page revision", () => {
  const base = { row: { vin: "X", price: 30000, view_count: 1, updated_at: iso(1) }, settings: { a: 1 }, inspection: null, recon: null, documents: [], nowMs: NOW };
  it("ignores shopper view counters", () => {
    expect(marketPassRevision({ ...base, row: { ...base.row, view_count: 99, updated_at: iso(0) } })).toBe(marketPassRevision(base));
  });
  it.each([
    ["price", { ...base, row: { ...base.row, price: 29000 } }],
    ["price check", { ...base, row: { ...base.row, price_parse_status: "warning" } }],
    ["dealer policy", { ...base, settings: { a: 1, price_mismatch_policy: "withhold" } }],
    ["inspection", { ...base, inspection: ["id", iso(0), iso(0), "fail"] }],
    ["recon", { ...base, recon: ["id", "completed", iso(0), 3] }],
    ["documents", { ...base, documents: [{ document_type: "factory_sticker" }] }],
    ["day", { ...base, nowMs: NOW + 86_400_000 }],
  ])("changes when the %s changes", (_k, changed) => {
    expect(marketPassRevision(changed as never)).not.toBe(marketPassRevision(base));
  });
});
