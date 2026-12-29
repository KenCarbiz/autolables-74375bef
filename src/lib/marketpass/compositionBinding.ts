import type { ArtworkItem, CameraProfile, DeviceProfileRow } from "./commandCenter";
import type { CompositionCatalogEntry } from "./studioDocument";

const SHA = /^[a-f0-9]{64}$/;
const REV = /^[1-9][0-9]{0,18}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export interface CompositionBinding {
  tenantId: string;
  renditionId: string;
  code: string;
  deviceProfile: string;
  selection: {
    approvalRevision: string;
    cameraFingerprint: string;
    cameraRevision: string;
    compositionRevision: string;
    policyRevision: string;
    sha256: string;
  };
}

/** Builds a candidate command from the displayed server evidence. This is not authorization. */
export function buildCompositionBinding(
  choice: CompositionCatalogEntry,
  device: DeviceProfileRow,
  camera: CameraProfile,
  asset: ArtworkItem,
  now = Date.now(),
): CompositionBinding | null {
  if (!choice.enabled || choice.calibration !== "calibrated" || device.family !== choice.family
      || !choice.deviceProfiles.includes(device.id) || choice.cameraProfile !== camera.id
      || camera.family !== choice.family || camera.wheels !== choice.wheels || camera.calibration !== "calibrated"
      || !camera.geometry || !camera.calibrationFingerprint || !SHA.test(camera.calibrationFingerprint)) return null;

  const { policyRevision, decisionRevision, validUntil, state } = asset.approval;
  if (asset.assetKind !== "rendition" || asset.libraryKind !== "finished-composition" || asset.family !== choice.family
      || !UUID.test(asset.tenantId) || !UUID.test(asset.assetId) || !SHA.test(asset.sha256) || state !== "approved"
      || !validUntil || !(Date.parse(validUntil) > now) || !policyRevision || !policyRevision.trim() || policyRevision.length > 128
      || ![choice.revision, camera.revision, decisionRevision].every((v) => REV.test(v))) return null;

  return {
    tenantId: asset.tenantId,
    renditionId: asset.assetId,
    code: choice.code,
    deviceProfile: device.id,
    selection: {
      approvalRevision: decisionRevision, cameraFingerprint: camera.calibrationFingerprint, cameraRevision: camera.revision,
      compositionRevision: choice.revision, policyRevision, sha256: asset.sha256,
    },
  };
}

/** Confirm only a success receipt emitted by the existing atomic binding command. */
export function hasMatchingCompositionBindingReceipt(receipt: unknown, request: Record<string, unknown>): boolean {
  const selection = request.selection;
  if (!receipt || typeof receipt !== "object" || !selection || typeof selection !== "object") return false;
  const r = receipt as Record<string, unknown>, s = selection as Record<string, unknown>;
  return r.receiptVersion === "1" && r.bound === true
    && typeof request.tenantId === "string" && UUID.test(request.tenantId) && r.tenantId === request.tenantId
    && typeof request.renditionId === "string" && UUID.test(request.renditionId) && r.renditionId === request.renditionId
    && typeof s.sha256 === "string" && SHA.test(s.sha256) && r.sha256 === s.sha256
    && typeof s.compositionRevision === "string" && REV.test(s.compositionRevision) && r.compositionRevision === s.compositionRevision
    && typeof s.policyRevision === "string" && !!s.policyRevision.trim() && s.policyRevision.length <= 128 && r.policyRevision === s.policyRevision
    && typeof request.code === "string" && r.composition === request.code
    && typeof request.deviceProfile === "string" && r.deviceProfile === request.deviceProfile
    && typeof r.cameraProfile === "string" && r.cameraProfile.length > 0
    && typeof s.cameraFingerprint === "string" && SHA.test(s.cameraFingerprint) && r.cameraFingerprint === s.cameraFingerprint
    && typeof s.cameraRevision === "string" && REV.test(s.cameraRevision) && r.cameraRevision === s.cameraRevision
    && typeof s.approvalRevision === "string" && REV.test(s.approvalRevision) && r.approvalRevision === s.approvalRevision;
}
