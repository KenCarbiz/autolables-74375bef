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
