import { describe, expect, it } from "vitest";
import { AUTOFILM_MPI_CONTRACT_VERSION, publicMpiView, validateAutofilmMpi, type AutofilmMpiPayload } from "./autofilmMpiContract";

const VIN = "5N1DL1FS4SC000001";
const payload = (): AutofilmMpiPayload => ({
  contractVersion: AUTOFILM_MPI_CONTRACT_VERSION,
  vin: VIN,
  inspectionId: "insp-1",
  recordedAt: "2026-12-01T14:00:00Z",
  watchUrl: "https://autofilm.video/w/abc123",
  publicApproval: { approved: true, approvedAt: "2026-12-01T16:00:00Z", approverRole: "used_car_manager" },
  captions: { available: true, reviewed: false },
  chapters: [
    { id: "c2", title: "Front brakes replaced", startSeconds: 74.4, kind: "completed_repair", completedAt: "2026-12-02T10:00:00Z" },
    { id: "c1", title: "Front brake pads at 3 mm", startSeconds: 12.25, kind: "inspection_finding", completedAt: null },
    { id: "c3", title: "Rear wiper blades", startSeconds: 101, kind: "recommended_work", completedAt: null },
  ],
});

describe("AutoFilm MPI chapter contract", () => {
  it("shows approved chapters in video order with their original timestamps and kinds", () => {
    const v = publicMpiView(payload(), VIN)!;
    expect(v.chapters.map((c) => [c.startSeconds, c.label])).toEqual([
      [12.25, "Inspection finding"], [74.4, "Completed repair"], [101, "Recommended work"],
    ]);
    expect(v.watchUrl).toBe("https://autofilm.video/w/abc123");
  });

  it("holds captions back until they are reviewed", () => {
    expect(publicMpiView(payload(), VIN)!.showCaptions).toBe(false);
    expect(publicMpiView({ ...payload(), captions: { available: true, reviewed: true } }, VIN)!.showCaptions).toBe(true);
  });

  it("shows nothing that is unapproved, for another VIN, or carrying private material", () => {
    expect(publicMpiView({ ...payload(), publicApproval: { approved: false, approvedAt: null, approverRole: null } }, VIN)).toBeNull();
    expect(publicMpiView(payload(), "5N1DL1FS4SC000002")).toBeNull();
    expect(publicMpiView({ ...payload(), playbackId: "xyz" } as unknown as AutofilmMpiPayload, VIN)).toBeNull();
    const withCustomer = { ...payload(), chapters: [{ ...payload().chapters[0], customer_phone: "8605550100" }] } as unknown as AutofilmMpiPayload;
    expect(validateAutofilmMpi(withCustomer, VIN).problems).toContain("private_key_customer_phone");
    expect(publicMpiView(null, VIN)).toBeNull();
  });

  it("keeps a finding apart from a completed repair", () => {
    const p = payload();
    expect(validateAutofilmMpi({ ...p, chapters: [{ ...p.chapters[0], completedAt: null }] }, VIN).problems).toContain("completed_repair_without_completion_c2");
    expect(validateAutofilmMpi({ ...p, chapters: [{ ...p.chapters[1], completedAt: "2026-12-02T10:00:00Z" }] }, VIN).problems).toContain("completion_on_unrepaired_chapter_c1");
  });

  it("refuses a bad version, a non-https link, negative timestamps and duplicate chapters", () => {
    const p = payload();
    const problems = validateAutofilmMpi({
      ...p, contractVersion: "autofilm-mpi-chapters-0.9.0", watchUrl: "http://autofilm.video/w/abc",
      chapters: [{ ...p.chapters[1], startSeconds: -1 }, { ...p.chapters[1], startSeconds: 3 }],
    }, VIN).problems;
    expect(problems).toEqual(expect.arrayContaining([
      "contract_version_autofilm-mpi-chapters-0.9.0", "watch_url_not_https", "chapter_start_invalid_c1", "chapter_id_invalid",
    ]));
  });
});
