// Read-only UI projection from the same pinned metadata used by the planning tests.
// This is not a runtime authorization, a live artwork count, or a generation manifest.
import contract from "../../../scripts/marketpass-media/composition-contract-v1.json";
import room from "../../../scripts/marketpass-media/customer-room-composition-candidate-v1.json";
import native from "../../../scripts/marketpass-media/native-screen-profiles-r2.pinned.json";
const oems = ["infiniti", "nissan", "hyundai", "volkswagen"] as const;
const candidate = contract.device_profiles.clean_start_candidate;
const inventoryVersions = Array.from(new Set(contract.compositions.filter(c => c.family === "retail-inventory").map(c => c.building_angle)));
const marketpassVersions = Array.from(new Set(contract.compositions.filter(c => c.family === "cinematic").map(c => c.scene)));
const roomProfiles = native.profiles.filter(p => p.family === "customer-room-signature" && [...room.profiles, ...room.optionalProfiles].some(c => c.id === p.id && c.width === p.width && c.height === p.height));
const initial = (ids: string[]) => ids.filter(id => !candidate.excluded_initial_profiles.includes(id));
const inventoryRows = oems.reduce((sum, oem) => sum + inventoryVersions.length * initial(contract.device_profiles.by_family["retail-inventory"]).filter(id => id.startsWith("inventory-oem-" + (oem === "hyundai" ? "signature" : "classic") + "-")).length, 0);
const groups = [
 { name: "Inventory", versions: inventoryVersions.map(v => v === "straight-on" ? "Frontal OEM building — daylight" : "Angled OEM building — daylight"), status: "Camera calibration pending", rows: inventoryRows },
 { name: "MarketPASS", versions: marketpassVersions.map(v => v === "cinematic" ? "Angled dealership — cinematic dusk" : "Angled dealership — daylight"), status: "Camera calibration pending", rows: oems.length * marketpassVersions.length * initial(contract.device_profiles.by_family.cinematic).length },
 { name: "Customer Room", versions: room.versions.map(v => v.id === "premium-hero-v1" ? "Premium hero — daylight" : "Premium hero — cinematic dusk"), status: "Proposed; design approval and calibration pending", rows: oems.length * room.versions.length * initial(roomProfiles.map(p => p.id)).length },
];
// Enumerate each exact native requirement from the same pinned source as the summary.
// This does not enumerate vehicle configurations or authorize generation.
const coverageRows = oems.flatMap(oem => groups.flatMap(group => {
 const ids = group.name === "Inventory"
  ? initial(contract.device_profiles.by_family["retail-inventory"]).filter(id => id.startsWith("inventory-oem-" + (oem === "hyundai" ? "signature" : "classic") + "-"))
  : group.name === "MarketPASS" ? initial(contract.device_profiles.by_family.cinematic)
  : initial(roomProfiles.map(p => p.id));
 const versions = group.name === "Inventory" ? inventoryVersions : group.name === "MarketPASS" ? marketpassVersions : room.versions.map(v => v.id);
 return versions.flatMap((version, i) => ids.map(id => {
  const profile = native.profiles.find(p => p.id === id);
  if (!profile) throw new Error("Missing pinned native profile: " + id);
  return { id: [oem, group.name, version, id].join("/"), oem, destination: group.name, version: group.versions[i],
   deviceProfile: id, width: profile.width, height: profile.height, hold: group.status,
   generationAuthorized: false as const, publicationAuthorized: false as const };
 }));
}));
export const CLEAN_START_PREVIEW = {
 coverageRows,
 groups, roomProfiles, oems, sourceRevision: native.revision,
 backgroundSlots: oems.length * groups.reduce((n,g) => n + g.versions.length,0),
 profileRows: groups.reduce((n,g) => n + g.rows,0),
 generationAuthorized: false as const, publicationAuthorized: false as const,
 liveApprovedCount: null, liveQueueCount: null, actualSpend: null,
};
