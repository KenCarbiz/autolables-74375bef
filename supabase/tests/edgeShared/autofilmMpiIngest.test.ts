import { describe, it, expect, vi } from "vitest";
import { handleMpiIngest, hmacHex, verifySignature } from "../../functions/autofilm-mpi-ingest/ingest";

const SECRET = "test-secret";
const NOW = 1_796_600_000;
const VIN = "5N1AL1F83VC332076";
const TENANT = "c5100000-0000-4000-8000-000000000001";

const payload = (over: Record<string, unknown> = {}) => ({
  contractVersion: "autofilm-mpi-chapters-1.0.0", vin: VIN, inspectionId: "insp-1", recordedAt: "2026-12-05T15:00:00Z",
  watchUrl: "https://autofilm.video/w/abc", publicApproval: { approved: true, approvedAt: "2026-12-05T16:00:00Z", approverRole: "service_manager" },
  captions: { available: true, reviewed: false },
  chapters: [
    { id: "c2", title: "Brake pads 4 mm", startSeconds: 42, kind: "recommended_work", completedAt: null },
    { id: "c1", title: "Tires measured", startSeconds: 5, kind: "inspection_finding", completedAt: null },
  ],
  ...over,
});
const event = (over: Record<string, unknown> = {}) => ({
  event_id: "ev-1", event_type: "mpi.published", tenant_id: TENANT, vin: VIN, inspection_id: "insp-1",
  occurred_at: "2026-12-05T16:00:01Z", expires_at: null, payload: payload(), ...over,
});
const sign = async (body: string, t = NOW) => `t=${t},v1=${await hmacHex(SECRET, `${t}.${body}`)}`;
const deps = (rpcResult: { data: unknown; error: { message?: string } | null } = { data: { outcome: "published", duplicate: false }, error: null }) => {
  const rpc = vi.fn().mockResolvedValue(rpcResult);
  return { rpc, d: { secret: SECRET, nowSeconds: () => NOW, rpc } };
};

describe("AutoFilm MPI ingest", () => {
  it("refuses unsigned, tampered, stale and wrong-secret requests before touching the database", async () => {
    const body = JSON.stringify(event());
    const { rpc, d } = deps();
    expect((await handleMpiIngest("POST", null, body, d)).status).toBe(401);
    expect((await handleMpiIngest("POST", await sign(body), body.replace("insp-1", "insp-2"), d)).body.error).toBe("signature_mismatch");
    expect((await handleMpiIngest("POST", await sign(body, NOW - 301), body, d)).body.error).toBe("signature_stale");
    expect((await handleMpiIngest("POST", "t=abc,v1=zz", body, d)).body.error).toBe("signature_malformed");
    expect((await handleMpiIngest("POST", await sign(body), body, { ...d, secret: undefined })).status).toBe(503);
    expect(await verifySignature(await sign(body), body, "other-secret", NOW)).toBe("mismatch");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("stores only the public view: chapters in video order, no captions until reviewed", async () => {
    const body = JSON.stringify(event());
    const { rpc, d } = deps();
    const r = await handleMpiIngest("POST", await sign(body), body, d);
    expect(r).toEqual({ status: 200, body: { outcome: "published", duplicate: false, event_id: "ev-1" } });
    const args = rpc.mock.calls[0][0];
    expect(args).toMatchObject({ p_event_id: "ev-1", p_tenant: TENANT, p_vin: VIN, p_inspection_id: "insp-1", p_approved_at: "2026-12-05T16:00:00Z" });
    expect(args.p_view.chapters.map((c: { id: string }) => c.id)).toEqual(["c1", "c2"]);
    expect(args.p_view.showCaptions).toBe(false);
    expect(JSON.stringify(args.p_view)).not.toMatch(/publicApproval|inspectionId|contractVersion/);
  });

  it("refuses a payload that carries private data, is unapproved, or belongs to another VIN or inspection", async () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ payload: payload({ playback_id: "abc" }) }, /private_key_playback_id/],
      [{ payload: payload({ chapters: [{ id: "c", title: "x", startSeconds: 1, kind: "recommended_work", completedAt: null, customer_phone: "555" }] }) }, /private_key_customer_phone/],
      [{ payload: payload({ publicApproval: { approved: false, approvedAt: null, approverRole: null } }) }, /not_publicly_approved/],
      [{ payload: payload({ vin: "JN1BJ1CW5LW123456" }) }, /vin_mismatch/],
      [{ payload: payload({ inspectionId: "other" }) }, /inspection_id_mismatch/],
      [{ payload: null }, /payload_missing/],
      [{ tenant_id: "not-a-uuid" }, /tenant_id_invalid/],
    ];
    for (const [over, re] of cases) {
      const body = JSON.stringify(event(over));
      const { rpc, d } = deps();
      const r = await handleMpiIngest("POST", await sign(body), body, d);
      expect(r.status).toBe(422);
      expect((r.body.problems as string[]).join(" ")).toMatch(re);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it("answers a retry with the first outcome and maps outcomes to retry-safe status codes", async () => {
    const body = JSON.stringify(event());
    const dup = deps({ data: { outcome: "published", duplicate: true }, error: null });
    expect(await handleMpiIngest("POST", await sign(body), body, dup.d)).toEqual({ status: 200, body: { outcome: "published", duplicate: true, event_id: "ev-1" } });
    const cross = deps({ data: { outcome: "rejected_vin_not_in_tenant", duplicate: false }, error: null });
    expect((await handleMpiIngest("POST", await sign(body), body, cross.d)).status).toBe(422);
    const expired = deps({ data: { outcome: "rejected_expired", duplicate: false }, error: null });
    expect((await handleMpiIngest("POST", await sign(body), body, expired.d)).status).toBe(422);
    const down = deps({ data: null, error: { message: "connection reset" } });
    expect(await handleMpiIngest("POST", await sign(body), body, down.d)).toEqual({ status: 503, body: { error: "store_unavailable" } });
  });

  it("accepts a withdrawal without a payload", async () => {
    const body = JSON.stringify(event({ event_id: "ev-2", event_type: "mpi.withdrawn", payload: undefined }));
    const { rpc, d } = deps({ data: { outcome: "withdrawn", duplicate: false }, error: null });
    const r = await handleMpiIngest("POST", await sign(body), body, d);
    expect(r.status).toBe(200);
    expect(rpc.mock.calls[0][0]).toMatchObject({ p_event_type: "mpi.withdrawn", p_view: null });
  });
});
