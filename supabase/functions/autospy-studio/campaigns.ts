// Demo Studio campaign routes over supabase/proposed/autospy_studio_campaigns.sql.
// Contract only; the parent Studio lane wires these after review, behind
// authorizePlatformAdmin, passing the authenticated user id as actor:
//   POST /autospy-studio/campaigns/save  { campaignId|null, expectedVersion, patch }
//   POST /autospy-studio/campaigns/get   { campaignId }
//   POST /autospy-studio/campaigns/list  { includeArchived }
// Nothing here sends an email: an email is stored as a draft only.

export const CAMPAIGN_SCHEMA = "autospy-studio-campaign/1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATCH_KEYS = ["prospectDirectoryId", "oem", "competitorIds", "snapshotId", "emailDraft", "status"];

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
type Outcome = { status: number; body: Record<string, unknown> };

const keysExactly = (b: Record<string, unknown>, keys: string[]) =>
  Object.keys(b).length === keys.length && keys.every((k) => k in b);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// SQL refusals the caller can act on; anything else is reported as unavailable.
const REFUSALS: Record<string, number> = {
  version_conflict: 409, campaign_archived: 409, campaign_not_found: 404,
  invalid_patch: 400, prospect_required: 400, invalid_oem: 400, unknown_dealer: 422, too_many_competitors: 422,
  duplicate_competitor: 422, own_rooftop: 422, snapshot_not_found: 422, snapshot_prospect_mismatch: 422,
  invalid_email_draft: 400, invalid_status: 400, campaign_incomplete: 422,
};

function refusal(error: { message?: string }): Outcome {
  const code = error.message ?? "";
  return code in REFUSALS ? { status: REFUSALS[code], body: { error: code } } : { status: 503, body: { error: "campaign_unavailable" } };
}

export function parseCampaignSave(body: unknown): { campaignId: string | null; expectedVersion: number; patch: Record<string, unknown> } | null {
  if (!isObject(body) || !keysExactly(body, ["campaignId", "expectedVersion", "patch"])) return null;
  const { campaignId, expectedVersion, patch } = body;
  if (campaignId !== null && (typeof campaignId !== "string" || !UUID.test(campaignId))) return null;
  if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion) || expectedVersion < 0) return null;
  if (campaignId === null ? expectedVersion !== 0 : expectedVersion < 1) return null;
  if (!isObject(patch) || Object.keys(patch).length === 0 || !Object.keys(patch).every((k) => PATCH_KEYS.includes(k))) return null;
  return { campaignId, expectedVersion, patch };
}

export async function saveCampaign(rpc: Rpc, actor: string, body: unknown): Promise<Outcome> {
  const req = parseCampaignSave(body);
  if (!req) return { status: 400, body: { error: "invalid_request" } };
  try {
    const { data, error } = await rpc("autospy_studio_campaign_save_candidate", { p_actor: actor, p_campaign: req.campaignId, p_expected_version: req.expectedVersion, p_patch: req.patch });
    if (error) return refusal(error);
    if (!isObject(data)) return { status: 503, body: { error: "campaign_unavailable" } };
    return { status: 200, body: { schema: CAMPAIGN_SCHEMA, campaign: data } };
  } catch {
    // The save may have committed; the client must reload before retrying.
    return { status: 503, body: { error: "campaign_outcome_unknown" } };
  }
}

export async function getCampaign(rpc: Rpc, actor: string, body: unknown): Promise<Outcome> {
  if (!isObject(body) || !keysExactly(body, ["campaignId"]) || typeof body.campaignId !== "string" || !UUID.test(body.campaignId)) return { status: 400, body: { error: "invalid_request" } };
  try {
    const { data, error } = await rpc("autospy_studio_campaign_get_candidate", { p_actor: actor, p_campaign: body.campaignId });
    if (error) return { status: 503, body: { error: "campaign_unavailable" } };
    if (data === null) return { status: 404, body: { error: "campaign_not_found" } };
    return isObject(data) ? { status: 200, body: { schema: CAMPAIGN_SCHEMA, campaign: data } } : { status: 503, body: { error: "campaign_unavailable" } };
  } catch {
    return { status: 503, body: { error: "campaign_unavailable" } };
  }
}

export async function listCampaigns(rpc: Rpc, actor: string, body: unknown): Promise<Outcome> {
  if (!isObject(body) || !keysExactly(body, ["includeArchived"]) || typeof body.includeArchived !== "boolean") return { status: 400, body: { error: "invalid_request" } };
  try {
    const { data, error } = await rpc("autospy_studio_campaign_list_candidate", { p_actor: actor, p_include_archived: body.includeArchived });
    if (error || !Array.isArray(data)) return { status: 503, body: { error: "campaign_unavailable" } };
    return { status: 200, body: { schema: CAMPAIGN_SCHEMA, campaigns: data } };
  } catch {
    return { status: 503, body: { error: "campaign_unavailable" } };
  }
}
