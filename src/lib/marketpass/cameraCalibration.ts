// Client-side preflight mirrors the constraints in
// 20261211105500_marketpass_approved_compositions.sql. The server remains authoritative.
import retail from "../../../scripts/marketpass-media/retail-inventory-scene-build-v1.json";
export type CameraGeometryDraft = { vehicleYawDeg: string; cameraHeightM: string; lensMm: string; steeringDeg: string; specRef: string };
export function cameraGeometryIssue(draft: CameraGeometryDraft, wheels: "straight" | "turned"): string | null {
 const values=[draft.vehicleYawDeg,draft.cameraHeightM,draft.lensMm,draft.steeringDeg];
 if(values.some(v=>!v.trim()||!Number.isFinite(Number(v))))return "Enter all four measured geometry values.";
 const [yaw,height,lens,steering]=values.map(Number);
 if(yaw < -180 || yaw > 180)return "Vehicle yaw must be between −180° and 180°.";
 if(height <= 0 || height > 10)return "Camera height must be greater than 0 and at most 10 m.";
 if(lens <= 0 || lens > 1000)return "Lens must be greater than 0 and at most 1000 mm.";
 if(wheels === "straight" ? steering !== 0 : steering === 0 || Math.abs(steering)>45)return wheels === "straight" ? "Straight-wheel geometry requires zero steering." : "Turned-wheel geometry requires nonzero steering within ±45°.";
 const length=draft.specRef.trim().length;
 if(length<3||length>256)return "Provide the measured, reviewed specification reference (3–256 characters).";
 return null;
}
export const RETAIL_CALIBRATION_PROPOSAL = {
 revision: retail.revision,
 yaw: retail.geometry.vehicle_yaw_deg_from_head_on,
 height: retail.geometry.camera_height_m,
 lens: retail.geometry.lens_equivalent_mm,
 steering: retail.geometry.wheel_steering_deg,
 review: retail.required_review,
 status: "proposal-only" as const,
};
