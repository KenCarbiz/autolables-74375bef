import { describe, expect, it } from "vitest";
import { getCampaign, listCampaigns, parseCampaignSave, saveCampaign } from "../../../supabase/functions/autospy-studio/campaigns.ts";

const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const rpcReturning = (result: { data: unknown; error: { message?: string } | null } | "throw") => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc = async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); if (result === "throw") throw new Error("timeout"); return result; };
  return { rpc, calls };
};

describe("campaign requests", () => {
  it("accepts creates at version 0 and updates from version 1 only", () => {
    expect(parseCampaignSave({ campaignId: null, expectedVersion: 0, patch: { prospectDirectoryId: "d", oem: "CHEVROLET" } })).not.toBeNull();
    expect(parseCampaignSave({ campaignId: ID, expectedVersion: 3, patch: { status: "ready" } })).not.toBeNull();
    for (const bad of [
      { campaignId: null, expectedVersion: 1, patch: { oem: "X" } }, { campaignId: ID, expectedVersion: 0, patch: { status: "ready" } },
      { campaignId: "nope", expectedVersion: 1, patch: { status: "ready" } }, { campaignId: ID, expectedVersion: 1, patch: {} },
      { campaignId: ID, expectedVersion: 1, patch: { disclosure: "live" } }, { campaignId: ID, expectedVersion: 1, patch: { sendEmail: true } },
      { campaignId: ID, expectedVersion: 1.5, patch: { status: "ready" } }, { campaignId: ID, expectedVersion: 1, patch: { status: "ready" }, extra: 1 },
    ]) expect(parseCampaignSave(bad)).toBeNull();
  });
});

describe("saveCampaign", () => {
  it("passes the authenticated actor and maps known refusals", async () => {
    const ok = rpcReturning({ data: { id: ID, version: 1 }, error: null });
    const r = await saveCampaign(ok.rpc, "actor-1", { campaignId: null, expectedVersion: 0, patch: { prospectDirectoryId: "d", oem: "CHEVROLET" } });
    expect(r).toEqual({ status: 200, body: { schema: "autospy-studio-campaign/1", campaign: { id: ID, version: 1 } } });
    expect(ok.calls[0]).toEqual({ fn: "autospy_studio_campaign_save_candidate", args: { p_actor: "actor-1", p_campaign: null, p_expected_version: 0, p_patch: { prospectDirectoryId: "d", oem: "CHEVROLET" } } });
    const body = { campaignId: ID, expectedVersion: 2, patch: { status: "ready" } };
    expect((await saveCampaign(rpcReturning({ data: null, error: { message: "version_conflict" } }).rpc, "a", body))).toEqual({ status: 409, body: { error: "version_conflict" } });
    expect((await saveCampaign(rpcReturning({ data: null, error: { message: "campaign_incomplete" } }).rpc, "a", body)).status).toBe(422);
    expect((await saveCampaign(rpcReturning({ data: null, error: { message: "permission denied for table x" } }).rpc, "a", body))).toEqual({ status: 503, body: { error: "campaign_unavailable" } });
  });
  it("reports a thrown save as an unknown outcome, never as failed", async () => {
    expect(await saveCampaign(rpcReturning("throw").rpc, "a", { campaignId: ID, expectedVersion: 2, patch: { status: "ready" } }))
      .toEqual({ status: 503, body: { error: "campaign_outcome_unknown" } });
  });
  it("calls nothing for an invalid request", async () => {
    const r = rpcReturning({ data: {}, error: null });
    expect((await saveCampaign(r.rpc, "a", { campaignId: ID })).status).toBe(400);
    expect(r.calls).toHaveLength(0);
  });
});

describe("getCampaign and listCampaigns", () => {
  it("separates not found from unavailable", async () => {
    expect((await getCampaign(rpcReturning({ data: null, error: null }).rpc, "a", { campaignId: ID })).status).toBe(404);
    expect((await getCampaign(rpcReturning({ data: null, error: { message: "x" } }).rpc, "a", { campaignId: ID })).status).toBe(503);
    expect((await getCampaign(rpcReturning("throw").rpc, "a", { campaignId: ID })).status).toBe(503);
    expect((await listCampaigns(rpcReturning({ data: null, error: null }).rpc, "a", { includeArchived: false })).status).toBe(503);
    expect((await listCampaigns(rpcReturning({ data: [], error: null }).rpc, "a", { includeArchived: false })).body.campaigns).toEqual([]);
    expect((await listCampaigns(rpcReturning({ data: [], error: null }).rpc, "a", {})).status).toBe(400);
  });
});
