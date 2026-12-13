import {render,screen,fireEvent} from "@testing-library/react";
import {describe,it,expect} from "vitest";
import {MorningDealerFixture} from "./MorningDealerFixture";
import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import type {ArtworkAsset,ArtworkIdentity} from "@/lib/autospyDealer/artwork";
import type {FrontEquivalence} from "@/lib/autospyDealer/frontEquivalence";
const profile=cameraProfile("vin");
const identity:ArtworkIdentity={oem:"Chevrolet",year:2026,model:"Silverado 1500",trim:"LT",color:"Silver",angle:profile.angle};
const alternate={...identity,trim:"Example equivalent trim"};
const artwork:ArtworkAsset={id:"sample-front",oem:"Chevrolet",rooftop:"scranton-chevrolet-demo",kind:"vehicle",vehicle:alternate,cameraProfileId:profile.id,version:1,approved:true,rightsCleared:true,scope:"shared",url:"/autospy/dealer/artwork/sample-front.webp"};
const map:FrontEquivalence[]=[identity,alternate].map(identity=>({identity,group:"verified-fixture-only",profileVersion:profile.id,approved:true}));
function open(){fireEvent.click(screen.getByRole("button",{name:"4 Vehicles to review"}));fireEvent.click(screen.getByRole("button",{name:"View 2026 Silverado 1500 LT details"}));}
describe("VIN fixture drill-down",()=>{
 it("keeps filter context, shows honest fallback and navigates between selected rows",()=>{render(<MorningDealerFixture/>);open();expect(screen.getByRole("heading",{name:"VIN Intelligence"})).toBeTruthy();expect(screen.getByText("No approved head-on artwork")).toBeTruthy();expect(screen.getByText("1 of 4")).toBeTruthy();fireEvent.click(screen.getByRole("button",{name:"Next vehicle"}));expect(screen.getByRole("heading",{name:"2026 Traverse LT"})).toBeTruthy();expect(screen.getByText("2 of 4")).toBeTruthy();fireEvent.click(screen.getByRole("button",{name:"Back to inventory"}));expect(screen.getByText("4 sample vehicles")).toBeTruthy();});
 it("uses approved equivalent artwork without changing the displayed trim",()=>{const {rerender}=render(<MorningDealerFixture artwork={[artwork]} frontEquivalence={map}/>);open();expect(screen.getByAltText("Illustrative front view of 2026 Silverado 1500 LT").getAttribute("src")).toBe(artwork.url);expect(screen.getByRole("heading",{name:"2026 Silverado 1500 LT"})).toBeTruthy();rerender(<MorningDealerFixture artwork={[{...artwork,scope:"rooftop",rooftop:"other"}]} frontEquivalence={map}/>);expect(screen.getByText("No approved head-on artwork")).toBeTruthy();});
});
