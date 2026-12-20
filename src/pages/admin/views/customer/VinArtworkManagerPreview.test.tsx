import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { VinArtworkManagerPreview, type VinArtworkProjection, type VinArtworkScope } from "./VinArtworkManagerPreview";

const scope: VinArtworkScope = { tenant:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",store:"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",stay:"cccccccc-cccc-cccc-cccc-cccccccccccc",vin:"TESTCAR1234567890" };
const projection: VinArtworkProjection = {
  scope, current:true, condition:"new", channel:"marketpass", profile:"wide-16x9",
  revisions:{platform:"1",rooftop:"2",preferences:"3",head:"4",snapshot:"5"},
  source:"factory",review:"approved",rights:"current",disclosure:"not-required",
  history:[{version:"2",source:"original",review:"not-applicable"},{version:"4",source:"factory",review:"approved"}],
  reviewableActions:["original","suppress"],
};
describe("VIN artwork manager preview",()=>{
  it("renders current scope, source, history and a private-image placeholder",()=>{
    render(<VinArtworkManagerPreview scope={scope} projection={projection}/>);
    expect(screen.getByText(scope.vin)).toBeTruthy();
    expect(screen.getByText("Private image preview not connected.",{exact:false})).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("radio",{name:/restore original/i})).toBeEnabled();
    expect(screen.getByRole("radio",{name:/assign reviewed/i})).toBeDisabled();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("rejects a different tenant, rooftop, VIN or inventory stay without disclosing history",()=>{
    const {rerender}=render(<VinArtworkManagerPreview scope={scope} projection={projection}/>);
    for(const changed of [{...scope,tenant:scope.store},{...scope,store:scope.tenant},{...scope,stay:scope.tenant},{...scope,vin:"TESTCAR1234567891"}]){
      rerender(<VinArtworkManagerPreview scope={changed} projection={projection}/>);
      expect(screen.getByText("VIN artwork unavailable")).toBeTruthy();
      expect(screen.queryByText(scope.vin)).toBeNull();
      expect(screen.queryByRole("table")).toBeNull();
    }
  });
  it("rejects ambiguous history, invalid revisions and unknown data",()=>{
    const {rerender}=render(<VinArtworkManagerPreview scope={scope} projection={null}/>);
    for(const changed of [{...projection,history:[...projection.history,projection.history[0]]},{...projection,revisions:{...projection.revisions,snapshot:"0"}},{...projection,history:[{...projection.history[0],version:"9"}]},{...projection,revisions:{...projection.revisions,head:"9223372036854775808"}}]){
      rerender(<VinArtworkManagerPreview scope={scope} projection={changed}/>);
      expect(screen.getByText("VIN artwork unavailable")).toBeTruthy();
      expect(screen.queryByRole("table")).toBeNull();
    }
  });
  it("discards local reason and action when any controlling revision changes",()=>{
    const {rerender}=render(<VinArtworkManagerPreview scope={scope} projection={projection}/>);
    fireEvent.click(screen.getByRole("radio",{name:/restore original/i}));
    fireEvent.change(screen.getByRole("textbox",{name:/reason for change/i}),{target:{value:"Preserve actual photographs"}});
    expect(screen.getByRole("textbox")).toHaveValue("Preserve actual photographs");
    rerender(<VinArtworkManagerPreview scope={scope} projection={{...projection,revisions:{...projection.revisions,preferences:"4"}}}/>);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("radio",{name:/restore original/i})).not.toBeChecked();
  });
  it("discards local drafts when reviewable actions are withdrawn",()=>{
    const {rerender}=render(<VinArtworkManagerPreview scope={scope} projection={projection}/>);
    fireEvent.click(screen.getByRole("radio",{name:/restore original/i}));
    fireEvent.change(screen.getByRole("textbox"),{target:{value:"Local draft"}});
    rerender(<VinArtworkManagerPreview scope={scope} projection={{...projection,reviewableActions:[]}}/>);
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getAllByRole("radio").every(x=>(x as HTMLInputElement).disabled)).toBe(true);
  });
  it("connects the private preview only for approved artwork with current rights",()=>{
    const transport=async()=>new Response(null,{status:404});
    const connected={...projection,currentVersionId:"dddddddd-dddd-4ddd-8ddd-dddddddddddd"};
    const {rerender}=render(<VinArtworkManagerPreview scope={scope} projection={connected} transport={transport}/>);
    expect(screen.getByRole("button",{name:"Load private preview"})).toBeTruthy();
    for(const changed of [{...connected,review:"revoked" as const},{...connected,rights:"expired" as const},{...connected,source:"original" as const},{...projection}]){
      rerender(<VinArtworkManagerPreview scope={scope} projection={changed} transport={transport}/>);
      expect(screen.queryByRole("button",{name:"Load private preview"})).toBeNull();
      expect(screen.getByText("No approved artwork with current rights to preview.",{exact:false})).toBeTruthy();
    }
    rerender(<VinArtworkManagerPreview scope={scope} projection={{...connected,currentVersionId:"not-a-uuid"}} transport={transport}/>);
    expect(screen.getByText("VIN artwork unavailable")).toBeTruthy();
  });
});
