import { describe,it,expect } from "vitest";
import { render,screen,within } from "@testing-library/react";
import { ArtworkReadiness } from "./ArtworkReadiness";
import { commandCenterSeed } from "../../fixtures/marketpassCommandCenter";
describe("Artwork readiness",()=>{
 it("never promotes reported controls to release clearance",()=>{
  const data=commandCenterSeed();
  data.state.platform.paidGeneration=true;data.state.platform.delivery=true;data.state.publicationGate="open";
  render(<ArtworkReadiness data={data}/>);
  expect(screen.getByText("Release clearance: Held")).toBeTruthy();
  const gates=within(screen.getByRole("region",{name:"Artwork release gates"}));
  expect(gates.getAllByText("Not connected")).toHaveLength(3);
  expect(screen.queryByRole("button")).toBeNull();
 });
 it("does not reuse MarketPASS camera evidence for Customer Room",()=>{
  const data=commandCenterSeed();
  const camera=data.compositions.cameraProfiles.find(c=>c.id==="mp-locked-straight")!;
  Object.assign(camera,{calibration:"calibrated",geometry:{vehicleYawDeg:30,cameraHeightM:1.25,lensMm:70,steeringDeg:0},calibrationFingerprint:"a".repeat(64)});
  render(<ArtworkReadiness data={data}/>);
  expect(screen.getByText("Calibration reported; evidence acceptance required")).toBeTruthy();
  expect(screen.getByText("Independent design held")).toBeTruthy();
  const coverage=within(screen.getByRole("region",{name:"Coverage readiness"}));
  for(const n of ["16","40","32"])expect(coverage.getByText(n)).toBeTruthy();
 });
 it("fails closed for absent composition projection",()=>{
  const data=commandCenterSeed();
  render(<ArtworkReadiness data={{...data,compositions:null}}/>);
  expect(screen.getAllByText("Unknown or incomplete calibration")).toHaveLength(3);
  expect(screen.getByText("Release clearance: Held")).toBeTruthy();
 });
});
