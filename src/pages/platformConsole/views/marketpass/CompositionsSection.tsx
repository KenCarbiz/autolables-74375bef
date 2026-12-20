import { useEffect, useState } from "react";
import { Camera, Info } from "lucide-react";
import { Card, Chip, DataTable, Panel, type Column } from "@/components/platformConsole/ui";
import { FAMILY_LABEL, type CameraProfile, type CompositionProgram } from "@/lib/marketpass/commandCenter";
import type { CompositionCatalogEntry } from "@/lib/marketpass/studioDocument";
import { compositionBindingWriteEnabled } from "@/lib/marketpass/adminTransport";
import { buildCompositionBinding } from "@/lib/marketpass/compositionBinding";
import { cameraGeometryIssue, RETAIL_CALIBRATION_PROPOSAL } from "@/lib/marketpass/cameraCalibration";
import { Btn } from "./controls";
import { useExec, type SectionProps } from "./CommandCenterSections";

const ANGLE: Record<CompositionCatalogEntry["buildingAngle"], string> = { "straight-on": "Straight-on", angled: "Angled" };
const WHEELS: Record<CompositionCatalogEntry["wheels"], string> = { straight: "Straight wheels", turned: "Turned front wheels" };
const CALIBRATION = { "pending-spec": ["Pending specification", "neutral"], calibrated: ["Calibrated", "good"] } as const;

const FIELDS = [
  ["vehicleYawDeg", "Vehicle yaw (degrees)"], ["cameraHeightM", "Camera height (metres)"], ["lensMm", "Lens (millimetres)"], ["steeringDeg", "Steering angle (degrees)"],
] as const;
type FieldKey = (typeof FIELDS)[number][0];
type Draft = Record<FieldKey, string> & { specRef: string };

const draftOf = (k: CameraProfile): Draft => ({
  vehicleYawDeg: k.geometry ? String(k.geometry.vehicleYawDeg) : "", cameraHeightM: k.geometry ? String(k.geometry.cameraHeightM) : "",
  lensMm: k.geometry ? String(k.geometry.lensMm) : "", steeringDeg: k.geometry ? String(k.geometry.steeringDeg) : "", specRef: k.specRef ?? "",
});

function CameraCard({ k, props }: { k: CameraProfile; props: SectionProps }) {
  const exec = useExec(props);
  const [draft, setDraft] = useState<Draft>(() => draftOf(k));
  useEffect(() => setDraft(draftOf(k)), [k]);
  const issue = cameraGeometryIssue(draft, k.wheels);
  const complete = issue === null;
  const geometry = () => ({ ...Object.fromEntries(FIELDS.map(([f]) => [f, Number(draft[f])])), specRef: draft.specRef.trim() });
  const [label, tone] = CALIBRATION[k.calibration];
  const apply = () => { if (!complete) return; props.ask({
    title: `Set the geometry of ${k.id}`, confirmLabel: "Apply geometry",
    body: <>Geometry comes from the versioned master-artwork specification. The server checks the {k.wheels === "straight" ? "straight-wheel" : "turned-wheel"} range and applies it only when the expected revision {k.revision} is still current.</>,
    run: async (reason) => { await exec(`Camera geometry for ${k.id}`, "camera-geometry", { profile: k.id, expectedRevision: k.revision, geometry: geometry(), reason }); },
  });
  };
  const reset = () => props.ask({
    title: `Reset ${k.id} to pending`, confirmLabel: "Reset to pending", danger: true,
    body: <>The profile returns to pending-spec and every composition that uses it keeps original photography until a specification is applied again.</>,
    run: async (reason) => { await exec(`Reset of ${k.id}`, "camera-geometry", { profile: k.id, expectedRevision: k.revision, geometry: null, reason }); },
  });
  return (
    <Card as="article" className="flex min-w-0 flex-col p-4" aria-labelledby={`cam-${k.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`cam-${k.id}`} className="flex items-center gap-2 text-[14px] font-bold text-[#132A42]"><Camera size={20} aria-hidden className="text-[#075BE8]" />{k.id}</h3>
        <Chip tone={tone}>{label}</Chip>
      </div>
      <p className="mt-1 text-[12px] text-[#52677C]">{k.label} · {FAMILY_LABEL[k.family]} · revision {k.revision}</p>
      <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (complete) apply(); }} aria-label={`Geometry for ${k.id}`}>
        {FIELDS.map(([f, label]) => (
          <label key={f} className="block text-[13px] font-bold text-[#132A42]">{label}
            <input type="number" inputMode="decimal" step="any" value={draft[f]} onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))}
              className="mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal tabular-nums" />
          </label>
        ))}
        <label className="block text-[13px] font-bold text-[#132A42] sm:col-span-2">Specification reference
          <input type="text" maxLength={256} value={draft.specRef} onChange={(e) => setDraft((d) => ({ ...d, specRef: e.target.value }))}
            className="mt-1 block h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[14px] font-normal" />
        </label>
        {issue && <p className="text-[12px] text-[#52677C] sm:col-span-2">{issue}</p>}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Btn tone="primary" disabled={!complete} onClick={apply}>Apply geometry</Btn>
          <Btn tone="danger" disabled={k.calibration === "pending-spec"} onClick={reset}>Reset to pending</Btn>
        </div>
      </form>
      <p className="mt-2 text-[12px] text-[#52677C]">{k.calibration === "pending-spec" ? "No geometry is set. Enter all five values from the master-artwork specification." : `Last changed ${k.updatedAt ? new Date(k.updatedAt).toLocaleDateString() : "at an unknown time"}.`}</p>
    </Card>
  );
}

// The separately gated write uses the existing version-fenced server RPC.
// The browser never infers a camera fingerprint or eligibility from an image preview.
function BindingPreparation({ program, props }: { program: CompositionProgram; props: SectionProps }) {
  const exec = useExec(props);
  const [code, setCode] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [assetKey, setAssetKey] = useState("");
  const choice = program.compositions.find((c) => c.code === code);
  const devices = program.deviceProfiles.filter((d) => choice && d.family === choice.family && choice.deviceProfiles.includes(d.id));
  const device = devices.find((d) => d.id === deviceId);
  const candidates = props.data.artwork.filter((a) => a.assetKind === "rendition" &&
    a.libraryKind === "finished-composition" && a.family === choice?.family &&
    a.approval.state === "approved");
  const asset = candidates.find((a) => `${a.tenantId}/${a.assetId}` === assetKey);
  const camera = program.cameraProfiles.find((k) => k.id === choice?.cameraProfile);
  const writeEnabled = !props.cc.fixture && compositionBindingWriteEnabled();
  const binding = writeEnabled && choice && device && camera && asset ? buildCompositionBinding(choice, device, camera, asset) : null;
  const requestBinding = () => {
    if (!binding || !camera) return;
    props.ask({
      title: "Bind this approved artwork",
      confirmLabel: "Bind master",
      body: <>Bind <strong>{binding.renditionId}</strong> to {binding.code} / {binding.deviceProfile} with camera {camera.id}. The server verifies the exact artwork and calibration revisions. This does not approve artwork or turn on delivery. If two eligible masters match the same slot, the resolver falls back rather than choosing one.</>,
      run: async (reason) => {
        if (await exec("Master artwork binding", "composition-binding", { ...binding, reason })) setAssetKey("");
      },
    });
  };
  const selectClass = "mt-1 block min-h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 text-[13px] font-normal";
  return (
    <Panel id="mp-binding-preparation" title="Master artwork binding" helper="Choose the exact composition, native device and approved rendition. Binding does not turn on delivery.">
      <div className="mt-4 flex flex-wrap items-center gap-2"><Chip tone="neutral">{writeEnabled ? "Binding enabled for this build" : "Read-only preparation"}</Chip><Chip tone="neutral">Delivery unchanged</Chip></div>
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        <label className="min-w-0 text-[13px] font-bold text-[#132A42]">Composition
          <select className={selectClass} value={choice?.code ?? ""} onChange={(e) => { setCode(e.target.value); setDeviceId(""); setAssetKey(""); }}>
            <option value="">Select composition</option>
            {program.compositions.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.label}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-[13px] font-bold text-[#132A42]">Native device
          <select className={selectClass} value={device?.id ?? ""} disabled={!choice} onChange={(e) => { setDeviceId(e.target.value); setAssetKey(""); }}>
            <option value="">Select native size</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.id} — {d.width} × {d.height}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-[13px] font-bold text-[#132A42]">Approved rendition
          <select className={selectClass} value={asset ? assetKey : ""} disabled={!device} onChange={(e) => setAssetKey(e.target.value)}>
            <option value="">Select matching family</option>
            {candidates.map((a) => <option key={`${a.tenantId}/${a.assetId}`} value={`${a.tenantId}/${a.assetId}`}>{a.assetId} · {a.sha256.slice(0,12)}</option>)}
          </select>
        </label>
      </div>
      {choice && <p className="mt-3 text-[13px] text-[#52677C]">Camera: {camera?.id ?? "Unknown"} · {camera ? CALIBRATION[camera.calibration][0] : "Unknown calibration"} · {choice.enabled ? "Composition enabled" : "Composition disabled"}</p>}
      {device && candidates.length === 0 && <p className="mt-3 text-[13px] text-[#52677C]">No approved finished rendition in this family was returned by the server.</p>}
      {asset && <dl className="mt-3 grid gap-2 break-all text-[12px] text-[#52677C]">
        <div><dt className="font-bold">Tenant</dt><dd>{asset.tenantId}</dd></div>
        <div><dt className="font-bold">Rendition</dt><dd>{asset.assetId}</dd></div>
        <div><dt className="font-bold">SHA-256</dt><dd>{asset.sha256}</dd></div>
        <div><dt className="font-bold">Approval revision</dt><dd>{asset.approval.decisionRevision}</dd></div>
      </dl>}
      {writeEnabled && <div className="mt-4 flex flex-wrap items-center gap-3">
        <Btn tone="primary" disabled={!binding} onClick={requestBinding}>Bind master</Btn>
        {!binding && <p className="text-[12px] text-[#52677C]">Select an enabled composition, native size, calibrated camera and currently approved rendition.</p>}
      </div>}
      <p className="mt-4 flex items-start gap-2 text-[12px] text-[#52677C]"><Info size={20} aria-hidden className="shrink-0" />Family selection alone does not certify native dimensions, current approval, physical camera calibration or historical lineage. Binding requires authoritative server verification of those facts. No artwork is approved or delivered by this panel.</p>
    </Panel>
  );
}

export function CompositionsSection(props: SectionProps) {
  const exec = useExec(props);
  const program: CompositionProgram | null = props.data.compositions;
  if (!program) {
    return <Panel id="mp-compositions" title="Approved compositions" helper="The eight approved combinations of building angle and vehicle camera."><p className="mt-3 text-[13px] text-[#52677C]"><strong className="text-[#132A42]">Not connected.</strong> The server did not return the composition program, so no control is shown.</p></Panel>;
  }
  const toggle = (c: CompositionCatalogEntry) => props.ask({
    title: `${c.enabled ? "Disable" : "Enable"} ${c.code}`, confirmLabel: c.enabled ? "Disable" : "Enable", danger: c.enabled,
    body: <>{c.enabled ? "Dealers can no longer choose this composition. Existing choices are kept but stop applying." : "Dealers granted this family can choose this composition."} Applies only if revision {c.revision} is still current.</>,
    run: async (reason) => { await exec(`${c.code} ${c.enabled ? "disable" : "enable"}`, "composition-enabled", { code: c.code, expectedRevision: c.revision, enabled: !c.enabled, reason }); },
  });
  const columns: Column<CompositionCatalogEntry>[] = [
    { key: "code", header: "Code", width: "72px", render: (c) => <span className="font-bold tabular-nums">{c.code}</span> },
    { key: "label", header: "Composition", width: "minmax(0,1.6fr)", render: (c) => <span>{c.label}<span className="block text-[12px] text-[#52677C]">{c.family === "cinematic" ? `${c.scene} scene · ${c.anchor} anchor` : FAMILY_LABEL[c.family]}</span></span> },
    { key: "angle", header: "Building", width: "minmax(0,0.8fr)", render: (c) => ANGLE[c.buildingAngle] },
    { key: "camera", header: "Camera profile", width: "minmax(0,1.3fr)", render: (c) => <span className="break-words">{c.cameraProfile}<span className="block text-[12px] text-[#52677C]">{WHEELS[c.wheels]} · {CALIBRATION[c.calibration][0]}</span></span> },
    { key: "bindings", header: "Binding records", width: "96px", cardLabel: "Binding records", render: (c) => <span className="tabular-nums">{program.bindings[c.code] ?? 0}</span> },
    { key: "status", header: "Status", width: "92px", render: (c) => <Chip tone={c.enabled ? "good" : "neutral"}>{c.enabled ? "Enabled" : "Disabled"}</Chip> },
    { key: "action", header: "Control", width: "104px", cardLabel: "Control", render: (c) => <Btn onClick={() => toggle(c)}><span aria-hidden>{c.enabled ? "Disable" : "Enable"}</span><span className="sr-only">{c.enabled ? "Disable" : "Enable"} {c.code}</span></Btn> },
  ];
  const families = ["cinematic", "retail-inventory"] as const;
  return (
    <>
      <Panel id="mp-compositions" title="Approved compositions" helper={`Contract revision ${program.contractRevision}, program ${program.program}. Disabling a composition removes it from every dealer's choices.`}>
        <div className="mt-4"><DataTable rows={program.compositions} columns={columns} rowKey={(c) => c.code} caption="Approved compositions" rowHeight={64} /></div>
        <p className="mt-3 flex items-start gap-2 text-[12px] text-[#52677C]"><Info size={20} aria-hidden className="shrink-0" />{program.historicalDigests} historical archive digests are preserved as records only. Historical archive artwork cannot become a new master. Binding counts are saved records, not a delivery check. If the requested slot has none or more than one eligible master, it uses the original dealer photo or approved neutral scenery.</p>
      </Panel>
      <BindingPreparation program={program} props={props} />
      <Panel id="mp-calibration-evidence" title="Clean-start calibration evidence" helper="Planning targets are not measured geometry. No automatic calibration, binding or generation is authorized.">
        <p className="mt-3 text-[13px] text-[#52677C]">Retail frontal daylight proposal: yaw {RETAIL_CALIBRATION_PROPOSAL.yaw}°, camera height {RETAIL_CALIBRATION_PROPOSAL.height} m, lens {RETAIL_CALIBRATION_PROPOSAL.lens} mm, steering {RETAIL_CALIBRATION_PROPOSAL.steering}°. Source: {RETAIL_CALIBRATION_PROPOSAL.revision}. These values are not copied into the live form.</p>
        <p className="mt-2 text-[13px] text-[#52677C]">MarketPASS locked camera, retail turned wheels and separate Customer Room native compositions require reviewed measurements. Customer Room also requires design and overlay-safe-zone approval.</p>
        <ul className="mt-2 grid gap-1 text-[12px] text-[#52677C] sm:grid-cols-2">{RETAIL_CALIBRATION_PROPOSAL.review.map(item => <li key={item}>{item.replace(/-/g," ")}</li>)}</ul>
      </Panel>
      <Panel id="mp-camera-profiles" title="Camera profiles" helper="Geometry belongs to the camera profile, not to a building. A profile with no geometry stays pending the master-artwork specification.">
        <div className="mt-4 grid gap-3 xl:grid-cols-3">{program.cameraProfiles.map((k) => <CameraCard key={k.id} k={k} props={props} />)}</div>
      </Panel>
      <div className="grid gap-[22px] xl:grid-cols-2">
        <Panel id="mp-device-profiles" title="Device profiles" helper="Native master sizes by family. A screen is never served from a master of another size.">
          <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            {families.map((f) => (
              <section key={f} aria-label={`${FAMILY_LABEL[f]} device profiles`}>
                <h3 className="text-[13px] font-bold text-[#132A42]">{FAMILY_LABEL[f]}</h3>
                <dl className="mt-1 divide-y divide-[#D7E1ED]">
                  {program.deviceProfiles.filter((d) => d.family === f).map((d) => (
                    <div key={d.id} className="flex flex-wrap justify-between gap-x-3 py-2 text-[13px]"><dt className="min-w-0 break-all text-[#52677C]">{d.id}</dt><dd className="font-semibold tabular-nums">{d.width} × {d.height}</dd></div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Panel>
        <Panel id="mp-composition-audit" title="Recent composition changes" helper="Append-only record of enablement and geometry commands.">
          {program.recentAudit.length === 0 ? <p className="mt-3 text-[13px] text-[#52677C]">No composition changes recorded yet.</p> : (
            <ul className="mt-3 divide-y divide-[#D7E1ED]">{program.recentAudit.slice(0, 6).map((a) => (
              <li key={a.seq} className="py-2 text-[13px]"><span className="font-bold">{a.subject}</span> · revision {a.revision}<span className="block break-words text-[12px] text-[#52677C]">{a.reason}</span></li>
            ))}</ul>
          )}
        </Panel>
      </div>
    </>
  );
}
