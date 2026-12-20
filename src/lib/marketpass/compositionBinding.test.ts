import { describe, expect, it } from "vitest";
import { buildCompositionBinding, hasMatchingCompositionBindingReceipt } from "./compositionBinding";
import type { ArtworkItem, CameraProfile, DeviceProfileRow } from "./commandCenter";
import type { CompositionCatalogEntry } from "./studioDocument";

const now = Date.parse("2026-12-12T12:00:00Z");
const camera = { id: "ri-sport-turned", family: "retail-inventory", wheels: "turned", calibration: "calibrated",
  geometry: { vehicleYawDeg: 30, cameraHeightM: 1.25, lensMm: 70, steeringDeg: 12 }, label: "Sport", specRef: "test-only",
  revision: "6", updatedAt: null, calibrationFingerprint: "a".repeat(64) } satisfies CameraProfile;
const device = { id: "inventory-oem-signature-3x2", family: "retail-inventory", width: 1920, height: 1280, sourceRevision: "1" } satisfies DeviceProfileRow;
const choice = { code: "RI-04", family: "retail-inventory", label: "Retail angled Sport", scene: null, anchor: null,
  buildingAngle: "angled", cameraProfile: camera.id, wheels: "turned", calibration: "calibrated",
  requirements: [], enabled: true, revision: "8", deviceProfiles: [device.id] } satisfies CompositionCatalogEntry;
const asset = { assetKind: "rendition", libraryKind: "finished-composition", family: "retail-inventory",
  assetId: "10000000-0000-4000-8000-000000000001", tenantId: "10000000-0000-4000-8000-000000000002",
  sha256: "b".repeat(64), detail: {}, approval: { state: "approved", reviewedAt: null,
  validUntil: "2026-12-13T12:00:00Z", decisionRevision: "9", policyRevision: "rights-v1" } } satisfies ArtworkItem;

describe("MarketPASS exact composition binding selection", () => {
  it("passes the selected approved rendition and exact server revision identities", () => {
    expect(buildCompositionBinding(choice, device, camera, asset, now)).toEqual({
      tenantId: asset.tenantId, renditionId: asset.assetId, code: choice.code, deviceProfile: device.id,
      selection: { approvalRevision: "9", cameraFingerprint: camera.calibrationFingerprint,
        cameraRevision: "6", compositionRevision: "8", policyRevision: "rights-v1", sha256: asset.sha256 },
    });
  });
  it("does not guess at missing calibration or let the wrong choices bind", () => {
    expect(buildCompositionBinding(choice, device, { ...camera, calibrationFingerprint: undefined }, asset, now)).toBeNull();
    expect(buildCompositionBinding(choice, device, { ...camera, wheels: "straight" }, asset, now)).toBeNull();
    expect(buildCompositionBinding({ ...choice, enabled: false }, device, camera, asset, now)).toBeNull();
    expect(buildCompositionBinding(choice, { ...device, id: "unknown-native-size" }, camera, asset, now)).toBeNull();
    expect(buildCompositionBinding(choice, device, camera, { ...asset, family: "cinematic" }, now)).toBeNull();
    expect(buildCompositionBinding(choice, device, camera, { ...asset, approval: { ...asset.approval, validUntil: "invalid" } }, now)).toBeNull();
    expect(buildCompositionBinding(choice, device, camera, { ...asset, approval: { ...asset.approval, validUntil: "2026-12-12T12:00:00Z" } }, now)).toBeNull();
    expect(buildCompositionBinding(choice, device, camera, { ...asset, approval: { ...asset.approval, state: "revoked" } }, now)).toBeNull();
  });
  it("does not announce success on a generic or mismatched server response", () => {
    const request = { ...buildCompositionBinding(choice, device, camera, asset, now), reason: "review" };
    const receipt = { receiptVersion: "1", bound: true, tenantId: asset.tenantId, renditionId: asset.assetId, sha256: asset.sha256,
      composition: choice.code, deviceProfile: device.id, cameraProfile: camera.id,
      cameraRevision: "6", cameraFingerprint: camera.calibrationFingerprint, approvalRevision: "9",
      compositionRevision: "8", policyRevision: "rights-v1" };
    expect(hasMatchingCompositionBindingReceipt(receipt, request)).toBe(true);
    expect(hasMatchingCompositionBindingReceipt({ ok: true }, request)).toBe(false);
    for (const [field, wrong] of Object.entries({
      receiptVersion: "0", bound: false, tenantId: asset.assetId, renditionId: asset.tenantId,
      sha256: "c".repeat(64), composition: "RI-03", deviceProfile: "unexpected", cameraProfile: "",
      cameraRevision: "7", cameraFingerprint: "d".repeat(64), approvalRevision: "10",
      compositionRevision: "9", policyRevision: "other-policy",
    })) {
      expect(hasMatchingCompositionBindingReceipt({ ...receipt, [field]: wrong }, request)).toBe(false);
      const missing: Record<string, unknown> = { ...receipt };
      delete missing[field];
      expect(hasMatchingCompositionBindingReceipt(missing, request)).toBe(false);
    }
  });
});
