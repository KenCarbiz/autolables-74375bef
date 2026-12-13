// Draft calibration registry. No profile is eligible for production generation yet.
export const CAMERA_PROFILES = Object.freeze({
 inventory:Object.freeze({id:"inventory-front-right-v1",angle:"front-three-quarter-right",wheelDirection:"straight",calibrated:false}),
 morning:Object.freeze({id:"morning-front-left-v1",angle:"front-three-quarter-left",wheelDirection:"straight",calibrated:false}),
 vin:Object.freeze({id:"vin-head-on-v1",angle:"head-on",wheelDirection:"straight",calibrated:false})
} as const);
export type CameraPurpose=keyof typeof CAMERA_PROFILES;
export function cameraProfile(purpose:CameraPurpose){return CAMERA_PROFILES[purpose];}
