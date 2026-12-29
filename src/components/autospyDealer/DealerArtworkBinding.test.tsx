import {render,screen} from "@testing-library/react";
import {describe,it,expect} from "vitest";
import {MorningDealerFixture} from "./MorningDealerFixture";
import type {ArtworkAsset} from "@/lib/autospyDealer/artwork";
const building:ArtworkAsset={id:"building",oem:"Chevrolet",rooftop:"scranton-chevrolet-demo",kind:"building",version:1,approved:true,rightsCleared:true,scope:"rooftop",url:"/autospy/dealer/artwork/building.webp"};
describe("dealer artwork binding",()=>{it("renders only eligible rooftop artwork",()=>{const {rerender}=render(<MorningDealerFixture artwork={[building]}/>);expect(screen.getByAltText("Illustrative dealership artwork").getAttribute("src")).toBe(building.url);rerender(<MorningDealerFixture artwork={[{...building,rooftop:"other"}]}/>);expect(screen.queryByAltText("Illustrative dealership artwork")).toBeNull();});});
