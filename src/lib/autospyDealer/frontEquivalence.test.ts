import {describe,it,expect} from "vitest";
import {resolveFrontArtwork,type FrontEquivalence} from "./frontEquivalence";
import {cameraProfile} from "./cameraProfiles";
import type {ArtworkAsset,ArtworkRequest,ArtworkIdentity} from "./artwork";
const profile=cameraProfile("vin");
const v:ArtworkIdentity={oem:"Chevrolet",year:2026,model:"Example",trim:"A",color:"Silver",angle:profile.angle};
const b={...v,trim:"B"};
const req:ArtworkRequest={oem:v.oem,rooftop:"one",kind:"vehicle",vehicle:v,cameraProfileId:profile.id};
const asset:ArtworkAsset={...req,vehicle:b,id:"b",version:1,approved:true,rightsCleared:true,scope:"shared",url:"/autospy/dealer/artwork/b.webp"};
const map:FrontEquivalence[]=[v,b].map(identity=>({identity,profileVersion:profile.id,group:"front-a",approved:true}));
describe("front equivalence",()=>{
 it("reuses only explicitly mapped fronts",()=>{expect(resolveFrontArtwork(req,[asset],map,profile.id)).toEqual(asset);expect(resolveFrontArtwork(req,[asset],[],profile.id)).toBeNull();expect(resolveFrontArtwork(req,[asset],map,"v2")).toBeNull();});
 it("rejects other rooftop, OEM, paint, year, unapproved asset and ambiguous mapping",()=>{for(const other of [{...asset,scope:"rooftop" as const,rooftop:"two"},{...asset,vehicle:{...b,color:"Red"}},{...asset,vehicle:{...b,oem:"Ford"}},{...asset,vehicle:{...b,year:2025}},{...asset,approved:false},{...asset,rightsCleared:false},{...asset,cameraProfileId:undefined}])expect(resolveFrontArtwork(req,[other],map,profile.id)).toBeNull();expect(resolveFrontArtwork(req,[asset],[...map,map[0]],profile.id)).toBeNull();});
 it("prefers exact eligible artwork, never bypasses exact ambiguity or a wrong profile",()=>{const exact={...asset,id:"exact",vehicle:v};expect(resolveFrontArtwork(req,[asset,exact],map,profile.id)).toEqual(exact);expect(resolveFrontArtwork(req,[asset,exact,{...exact,id:"duplicate"}],map,profile.id)).toBeNull();expect(resolveFrontArtwork({...req,cameraProfileId:undefined},[exact],map,profile.id)).toBeNull();expect(resolveFrontArtwork(req,[exact],map,"wrong")).toBeNull();});
 it("rejects different visible group and competing equivalent assets",()=>{expect(resolveFrontArtwork(req,[asset],[map[0],{...map[1],group:"different"}],profile.id)).toBeNull();expect(resolveFrontArtwork(req,[asset,{...asset,id:"duplicate",version:2}],map,profile.id)).toBeNull();});
});
