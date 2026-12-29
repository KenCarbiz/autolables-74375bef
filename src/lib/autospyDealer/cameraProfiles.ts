// Shared *draft* camera targets. Calibration against an approved physical proof
// is mandatory before any production generation. Never override by OEM.
const optics=Object.freeze({heightMeters:1.2,focalLengthFullFrameMm:70,pitchDegrees:-3,wheelDirection:"straight",distancePolicy:"fit-without-distortion"} as const);
export const CAMERA_PROFILES=Object.freeze({
 inventory:Object.freeze({...optics,id:"inventory-front-right-v1",angle:"front-three-quarter-right",yawMagnitudeDegrees:30,noseDirection:"right",canvasRatio:"4:3",calibrated:false}),
 morning:Object.freeze({...optics,id:"morning-front-left-v1",angle:"front-three-quarter-left",yawMagnitudeDegrees:30,noseDirection:"left",canvasRatio:"2:1",calibrated:false}),
 vin:Object.freeze({...optics,id:"vin-head-on-v1",angle:"head-on",yawMagnitudeDegrees:0,noseDirection:"center",canvasRatio:"4:3",calibrated:false})
} as const);
export type CameraPurpose=keyof typeof CAMERA_PROFILES;
export type CameraProfileId=typeof CAMERA_PROFILES[CameraPurpose]["id"];
export function cameraProfile(purpose:CameraPurpose){return CAMERA_PROFILES[purpose];}
export function cameraProfileById(id:unknown){return Object.values(CAMERA_PROFILES).find(p=>p.id===id);}
export function isProductionCameraProfile(id:unknown):boolean{return Boolean(cameraProfileById(id)?.calibrated);}
