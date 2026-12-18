import {describe,it,expect} from "vitest";
import {createSampleAssignment,applySampleAssignmentCommand,type SampleAssignment,type AssignmentCommand,type SampleFeedObservation} from "./sampleAssignments";
import {sampleManagementPerformance} from "./managementPerformance";
const at=(h:number)=>new Date(Date.UTC(2026,11,12,h)).toISOString();
const draft={stock:"S1",vehicleName:"Silverado",currentPrice:49995,proposedPrice:49449,notes:"test"};
type Action=AssignmentCommand extends infer C?C extends AssignmentCommand?Omit<C,"id"|"expectedRevision"|"actor"|"at">:never:never;
const run=(rows:SampleAssignment[],action:Action,h:number,actor:AssignmentCommand["actor"]="Sample general manager")=>applySampleAssignmentCommand(rows,{...action,id:rows[0].id,expectedRevision:rows[0].revision,actor,at:at(h)} as AssignmentCommand);
const pending=()=>createSampleAssignment([],draft,at(0));
const approved=()=>run(run(run(pending(),{action:"assign",assignee:"Sample inventory manager"},1),{action:"start"},2),{action:"approve"},4);
const completed=()=>run(approved(),{action:"complete",reference:"ticket"},7,"Sample inventory manager");
const observe=(rows:SampleAssignment[],priceCents:number,h:number)=>{const a=rows[0];const observation:SampleFeedObservation={id:"fixture-"+h,source:"fixture",rooftop:a.rooftop,assignmentId:a.id,stock:a.stock,priceBasis:"sample-advertised",priceCents,observedAt:at(h)};return run(rows,{action:"observe",observation},h,"Sample feed verifier");};
describe("offline management performance",()=>{
 it("never equates implementation with verification; mismatch remains open",()=>{
  const done=completed();const mismatch=observe(done,4_999_500,9);
  expect(sampleManagementPerformance(mismatch,at(30))).toMatchObject({reported:1,awaiting:1,verified:0,verificationRate:0,feedExceptions:1,verificationOverdue:1,implementationOverdue:0,medianApprovalHours:4,medianImplementationHours:3,medianVerificationHours:null});
  const verified=observe(mismatch,4_944_900,12);
  expect(sampleManagementPerformance(verified,at(30))).toMatchObject({reported:1,awaiting:0,verified:1,verificationRate:1,feedExceptions:0,verificationOverdue:0,medianVerificationHours:5});
 });
 it("separates approval overdue from ready-for-implementation and provider delays",()=>{
  expect(sampleManagementPerformance(pending(),at(30))).toMatchObject({approvalOverdue:1,implementationOverdue:0,verificationOverdue:0,verificationRate:null});
  expect(sampleManagementPerformance(approved(),at(30))).toMatchObject({approvalOverdue:0,implementationOverdue:1,verificationOverdue:0});
  expect(sampleManagementPerformance(completed(),at(30))).toMatchObject({approvalOverdue:0,implementationOverdue:0,verificationOverdue:1});
 });
 it("attributes execution to actual completing role and resets timing for reassignment",()=>{
  const reassigned=run(approved(),{action:"assign",assignee:"Sample sales manager"},6);
  const done=run(reassigned,{action:"complete",reference:"ticket"},8,"Sample sales manager");
  const p=sampleManagementPerformance(done,at(30));
  expect(p.medianImplementationHours).toBe(2);
  expect(p.ownerRows.find(r=>r.owner==="Sample sales manager")).toMatchObject({reported:1,awaiting:1,verified:0,medianImplementationHours:2,implementationOverdue:0});
  expect(p.ownerRows.find(r=>r.owner==="Sample inventory manager")).toMatchObject({reported:0,medianImplementationHours:null});
 });
 it("excludes other rooftops, invalid as-of, future snapshots and out-of-period cohorts",()=>{
  const done=completed();const other={...done[0],id:"other",rooftop:"another-rooftop"};
  expect(sampleManagementPerformance([...done,other],at(30)).total).toBe(1);
  expect(sampleManagementPerformance(done,at(6)).total).toBe(0);
  expect(sampleManagementPerformance(done,"bad")).toMatchObject({validAsOf:false,total:0,medianApprovalHours:null,verificationRate:null});
  expect(sampleManagementPerformance(done,"2026-12-22T00:00:00.000Z",7).total).toBe(0);
  expect(sampleManagementPerformance(done,"2026-12-22T00:00:00.000Z",30).total).toBe(1);
 });
 it("does not count a status label alone as evidence of a verified price",()=>{
  const a=completed()[0];
  const forged:SampleAssignment={...a,status:"verified-sample"};
  expect(sampleManagementPerformance([forged],at(30))).toMatchObject({reported:1,verified:0,verificationRate:0});
 });
});
