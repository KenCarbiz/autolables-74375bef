// Read-only planning projection for future Super Admin integration. Not an authorization control, live catalog query, or approval endpoint.
export function projectReadiness(plan, room) {
 const fail=()=>{throw Error("invalid clean-start readiness input")};
 if(plan?.schema!=="mp-clean-start-coverage-plan-v1"||!Array.isArray(plan.rows)||!Array.isArray(plan.holds)||plan.generationAuthorized!==false||plan.publicationAuthorized!==false||plan.paidDispatch!==false||plan.historicalArtworkEligible!==false)fail();
 if(room?.schema!=="mp-customer-room-composition-candidate-v1"||room.destination!=="customer-room"||room.generationAuthorized!==false||room.productionEligible!==false||!Array.isArray(room.versions)||!Array.isArray(room.profiles))fail();
 const destinations=["inventory","marketpass","customer-room"], oems=["infiniti","nissan","hyundai","volkswagen"];
 const expected={"inventory":["straight-on","angled"],marketpass:["cinematic","daylight"],"customer-room":["premium-hero-v1","premium-hero-v2"]};
 if(room.versions.length!==2||!expected["customer-room"].every(id=>room.versions.some(v=>v.id===id&&v.approval==="pending"&&v.geometry===null)))fail();
 const profileDimensions={"cr-desktop-wide":[1920,382],"cr-desktop":[1536,382],"cr-tablet":[1536,486],"cr-mobile":[780,576]};
 if(room.profiles.length!==4||!Object.entries(profileDimensions).every(([id,[w,h]])=>room.profiles.some(p=>p.id===id&&p.width===w&&p.height===h)))fail();
 const ids=new Set(), slots=new Map(), counts=Object.fromEntries(destinations.map(d=>[d,0]));
 for(const row of plan.rows){
  if(!row||!destinations.includes(row.destination)||!oems.includes(row.oem)||!expected[row.destination].includes(row.version)||row.status!=="held"||row.generationAuthorized!==false||typeof row.deviceProfile!=="string"||!Number.isSafeInteger(row.width)||row.width<=0||!Number.isSafeInteger(row.height)||row.height<=0)fail();
  if(row.destination==="customer-room"){const p=profileDimensions[row.deviceProfile];if(!p||p[0]!==row.width||p[1]!==row.height)fail();}
  if(row.destination==="marketpass"&&!row.deviceProfile.startsWith("mp-ref02-"))fail();
  if(row.destination==="inventory"&&!row.deviceProfile.startsWith("inventory-oem-"+(row.oem==="hyundai"?"signature":"classic")+"-"))fail();
  if(row.id!==[row.oem,row.destination,row.version,row.deviceProfile].join("/")||ids.has(row.id))fail();
  ids.add(row.id); counts[row.destination]++;
  const key=[row.oem,row.destination,row.version].join("/");
  slots.set(key,(slots.get(key)||0)+1);
 }
 for(const oem of oems)for(const dest of destinations)for(const version of expected[dest])if(slots.get([oem,dest,version].join("/"))!==({"inventory":2,marketpass:5,"customer-room":4}[dest]))fail();
 if(plan.backgroundVersionSlots!==slots.size||plan.planningRows!==ids.size)fail();
 const required=["system-certification-pending","generation-not-authorized","camera-calibration-pending","customer-room-design-pending","oem-evidence-pending","renderer-acceptance-pending"];
 if(!required.every(h=>plan.holds.includes(h)))fail();
 const blockers=[...new Set([...required,...(plan.sourceRevisions?.native!==room.source?.revision?["customer-room-source-revision-mismatch"]:[]),...(plan.holds.includes("native-profile-revision-mismatch")?["native-profile-revision-mismatch"]:[]),"dedicated-generation-runtime-certification-pending","admin-runtime-acceptance-pending","independent-review-pending"])];
 return {schema:"mp-clean-start-readiness-preview-v1",mode:"planning-only",backgroundVersionSlots:slots.size,profileCoverageRows:ids.size,coverageByDestination:counts,blockers,liveApprovedArtworkCount:null,liveQueueCount:null,actualSpendCents:null,canGenerate:false,canPublish:false,canDispatchPaid:false,canApproveArtwork:false,customerRoomDesign:"pending",independentCertification:"pending"};
}
