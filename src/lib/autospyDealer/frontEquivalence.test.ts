import {describe,it,expect} from "vitest";
import {resolveFrontArtwork,type FrontEquivalence} from "./frontEquivalence";
import type {ArtworkAsset,ArtworkRequest,ArtworkIdentity} from "./artwork";
const v:ArtworkIdentity={oem:"Chevrolet",year:2026,model:"Example",trim:"A",color:"Silver",angle:"head-on"};
const b={...v,trim:"B"};
const req:ArtworkRequest={oem:v.oem,rooftop:"one",kind:"vehicle",vehicle:v};
const asset:ArtworkAsset={...req,vehicle:b,id:"b",version:1,approved:true,rightsCleared:true,scope:"shared",url:"/autospy/dealer/artwork/b.webp"};
const map:FrontEquivalence[]=[v,b].map(identity=>({identity,profileVersion:"v1",group:"front-a",approved:true}));
describe("front equivalence",()=>{it("reuses only explicitly mapped fronts",()=>{expect(resolveFrontArtwork(req,[asset],map,"v1")).toEqual(asset);expect(resolveFrontArtwork(req,[asset],[],"v1")).toBeNull();expect(resolveFrontArtwork(req,[asset],map,"v2")).toBeNull();});it("rejects other rooftop, paint and ambiguous mapping",()=>{expect(resolveFrontArtwork(req,[{...asset,scope:"rooftop",rooftop:"two"}],map,"v1")).toBeNull();expect(resolveFrontArtwork(req,[{...asset,vehicle:{...b,color:"Red"}}],map,"v1")).toBeNull();expect(resolveFrontArtwork(req,[asset],[...map,map[0]],"v1")).toBeNull();});});
