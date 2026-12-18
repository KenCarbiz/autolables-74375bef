import {describe,it,expect} from "vitest";
import {CAMERA_PROFILES,cameraProfile,cameraProfileById,isProductionCameraProfile} from "./cameraProfiles";
describe("universal camera profiles",()=>{
 it("locks one shared registry with unique versioned purpose-specific angles",()=>{const p=Object.values(CAMERA_PROFILES);expect(new Set(p.map(x=>x.id)).size).toBe(3);expect(p.map(x=>x.yawMagnitudeDegrees)).toEqual([30,30,0]);expect(p.map(x=>x.noseDirection)).toEqual(["right","left","center"]);expect(Object.isFrozen(CAMERA_PROFILES)).toBe(true);for(const x of p){expect(Object.isFrozen(x)).toBe(true);expect(x.wheelDirection).toBe("straight");expect(x.heightMeters).toBe(p[0].heightMeters);expect(x.focalLengthFullFrameMm).toBe(p[0].focalLengthFullFrameMm);expect(cameraProfileById(x.id)).toBe(x);expect(isProductionCameraProfile(x.id)).toBe(false);}});
 it("rejects unknown profiles and does not admit a draft to production",()=>{expect(cameraProfileById("invented")).toBeUndefined();expect(isProductionCameraProfile(undefined)).toBe(false);expect(cameraProfile("vin").angle).toBe("head-on");});
});
