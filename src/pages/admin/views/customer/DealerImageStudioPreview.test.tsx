import { describe,it,expect } from "vitest";
import { render,screen,fireEvent } from "@testing-library/react";
import { DealerImageStudioPreview } from "./DealerImageStudioPreview";
describe("Dealer image studio planning preview",()=>{
 it("defaults to original photography and disabled distribution",()=>{
  render(<DealerImageStudioPreview/>);
  expect(screen.getByRole("radio",{name:/approved factory imagery/i})).toBeDisabled();
  expect(screen.getByRole("switch",{name:/automatic seasonal/i})).toBeDisabled();
  expect(screen.getByRole("switch",{name:/^MarketPASS/})).toBeDisabled();
  expect(screen.queryByRole("button",{name:/save|publish|generate/i})).toBeNull();
 });
 it("permits local draft selection only within provided preview grants",()=>{
  render(<DealerImageStudioPreview grants={{factory:true,actualEnhancement:true,representative:false,cpo:false,seasonal:true,channels:["marketpass"]}}/>);
  const sw=screen.getByRole("switch",{name:"MarketPASS"});
  fireEvent.click(sw);expect(sw).toBeChecked();
  expect(screen.getByRole("switch",{name:/Customer Room/})).toBeDisabled();
  expect(screen.getAllByRole("radio",{name:/representative imagery/i}).every(x=>(x as HTMLInputElement).disabled)).toBe(true);
 });
});
