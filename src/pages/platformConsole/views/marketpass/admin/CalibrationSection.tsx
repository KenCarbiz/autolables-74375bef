import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, Panel } from "@/components/platformConsole/ui";
import { NOT_RECORDED, parseCalibration, sha256Hex, when, type Calibration, type CalibrationCamera, type CalibrationDigest, accountId } from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { Btn, CommandNotice, ReasonDialog, type ReasonRequest } from "../controls";
import { useAdminResource, useAdminWrite } from "./useAdminResource";
import { Closed, CopyValue, FIELD, LABEL, Limit, MUTED, ResourceGate, State, usePaged } from "./shared";

const SHA = /^[a-f0-9]{64}$/;
type Write = ReturnType<typeof useAdminWrite>["write"];
const person = (id: string | null) => (id ? `account ${accountId(id)}` : NOT_RECORDED.toLowerCase());
const size = (w: number | null, h: number | null) => (w === null || h === null ? NOT_RECORDED : `${w} × ${h}`);
const EVIDENCE: Record<string, ["good" | "bad" | "warn" | "neutral", string]> = { approved: ["good", "Verified"], rejected: ["bad", "Rejected"], pending: ["warn", "Waiting for a verifier"] };

function SubmitEvidence({ k, ask, write }: { k: CalibrationCamera; ask: (r: ReasonRequest) => void; write: Write }) {
  const [ref, setRef] = useState("");
  const [sha, setSha] = useState("");
  const ok = ref.trim().length >= 3 && SHA.test(sha) && !!k.geometryFingerprint;
  return (
    <form className="mt-3 grid gap-3 border-t border-[#D7E1ED] pt-3" aria-label={`Evidence for ${k.profile}`} onSubmit={(e) => e.preventDefault()}>
      <label className={LABEL}>Evidence reference
        <input className={FIELD} value={ref} maxLength={256} onChange={(e) => setRef(e.target.value)} />
      </label>
      <label className={LABEL}>SHA-256 of the measurement record
        <input className={`${FIELD} font-mono`} value={sha} maxLength={64} spellCheck={false} onChange={(e) => setSha(e.target.value.trim().toLowerCase())} />
      </label>
      <label className={LABEL}>Or read the digest from the record file (stays on this device)
        <input type="file" className={`${FIELD} py-2`} onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.arrayBuffer().then(sha256Hex).then(setSha); }} />
      </label>
      <div className="flex justify-end"><Btn tone="primary" disabled={!ok} onClick={() => ask({
        title: `Record evidence for ${k.profile}`, confirmLabel: "Record evidence",
        body: <>Records this reference and digest against revision {k.revision}. A different Super Admin has to verify it.</>,
        run: async (reason) => { await write("Camera evidence", "command-center/camera-evidence", { profile: k.profile, expectedRevision: k.revision, geometryFingerprint: k.geometryFingerprint, evidenceRef: ref.trim(), evidenceSha256: sha, reason }); },
      })}>Record evidence</Btn></div>
    </form>
  );
}

function Camera({ k, userId, ask, write }: { k: CalibrationCamera; userId: string | null; ask: (r: ReasonRequest) => void; write: Write }) {
  const e = k.evidence;
  const own = !!e && !!userId && (e.recordedBy === userId || e.geometryEditedBy === userId);
  const [tone, label] = e ? EVIDENCE[e.status] ?? ["neutral", e.status] : (["neutral", "No evidence submitted"] as const);
  const review = (decision: "approved" | "rejected") => ask({
    title: `${decision === "approved" ? "Verify" : "Reject"} evidence for ${k.profile}`, confirmLabel: decision === "approved" ? "Verify evidence" : "Reject evidence", danger: decision === "rejected",
    body: <>Decides the evidence recorded for revision {k.revision}. You confirm that you neither edited this geometry nor submitted the evidence.</>,
    run: async (reason) => { await write(decision === "approved" ? "Verification" : "Rejection", "command-center/camera-evidence-review", { profile: k.profile, expectedRevision: k.revision, geometryFingerprint: k.geometryFingerprint, decision, reason }); },
  });
  return (
    <Card as="article" className="min-w-0 p-4" aria-labelledby={`camera-${k.profile}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`camera-${k.profile}`} className="break-all text-[14px] font-bold text-[#132A42]">{k.profile}</h3>
        <State tone={tone}>{label}</State>
      </div>
      <p className={`mt-1 ${MUTED}`}>Revision {k.revision} · {k.calibration === "calibrated" ? "geometry set" : "geometry not set"}</p>
      {e && (
        <dl className="mt-2 grid gap-2 text-[13px]">
          <div><dt className="text-[12px] font-bold text-[#52677C]">Recorded by</dt><dd>{person(e.recordedBy)}, {when(e.recordedAt)}</dd></div>
          <div><dt className="text-[12px] font-bold text-[#52677C]">From</dt><dd className="break-words">{e.evidenceRef} <CopyValue value={e.evidenceSha256} label="evidence digest" /></dd></div>
          <div><dt className="text-[12px] font-bold text-[#52677C]">Geometry edited by</dt><dd>{person(e.geometryEditedBy)}</dd></div>
          <div><dt className="text-[12px] font-bold text-[#52677C]">Verified by</dt><dd>{e.verifiedBy ? `${person(e.verifiedBy)}, ${when(e.verifiedAt)}` : "Not verified"}</dd></div>
        </dl>
      )}
      {e?.status === "pending" && (
        <div className="mt-3 border-t border-[#D7E1ED] pt-3">
          {own && <Closed>You recorded this evidence or edited the geometry, so another Super Admin has to decide it.</Closed>}
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Btn tone="danger" disabled={own} onClick={() => review("rejected")}>Reject evidence</Btn>
            <Btn tone="primary" disabled={own} onClick={() => review("approved")}>Verify evidence</Btn>
          </div>
        </div>
      )}
      {!e && (k.calibration === "calibrated" ? <SubmitEvidence k={k} ask={ask} write={write} /> : <Closed>Evidence can be recorded once the geometry is set, under Approved compositions.</Closed>)}
    </Card>
  );
}

const STANDING: Record<CalibrationDigest["standing"], ["good" | "bad" | "warn", string]> = { verified: ["good", "Verified"], unverified: ["warn", "Not verified"], disagrees: ["bad", "Verifier disagrees: blocked"] };

const flagRequest = (sha: string, write: Write, after?: () => void): ReasonRequest => ({
  title: "Flag as a calibration render", confirmLabel: "Flag digest", danger: true,
  body: <>Marks {sha.slice(0, 12)}… as calibration so it is not delivered. A flag can be added, never cleared.</>,
  run: async (reason) => { if (await write("Calibration flag", "command-center/calibration-flag", { sha256: sha, reason })) after?.(); },
});

function Digest({ d, ask, write }: { d: CalibrationDigest; ask: (r: ReasonRequest) => void; write: Write }) {
  const [tone, label] = STANDING[d.standing];
  return (
    <li className="grid gap-2 py-3 text-[13px] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_auto] lg:items-start lg:gap-4">
      <div className="min-w-0"><CopyValue value={d.sha256} label="digest" /><div><State tone={tone}>{label}</State></div></div>
      <div className="min-w-0">
        <p className="font-bold">{d.basis.replace(/-/g, " ")}{d.calibration ? " · calibration render" : ""}</p>
        <p className={MUTED}>Size: {size(d.width, d.height)}</p>
        <p className={`break-words ${MUTED}`}>Recorded by {d.recordedBy === "person" ? person(d.flaggedBy) : "the database"}{d.recordedVia ? ` from ${d.recordedVia}` : ""}, {when(d.recordedAt)}</p>
        {d.flaggedAt && <p className={`break-words ${MUTED}`}>Flagged {when(d.flaggedAt)}: {d.flagReason}</p>}
      </div>
      <div className="min-w-0">
        {d.verifications.length === 0 ? <p className={MUTED}>No independent verification recorded.</p> : d.verifications.map((v) => (
          <p key={`${v.verifiedBy}-${v.verifiedAt}`} className={`break-words ${MUTED}`}>{v.verdict} · {person(v.verifiedBy)}, {when(v.verifiedAt)}. Saw: {v.seen.calibration ? "a calibration render" : "not a calibration render"}, {size(v.seen.width, v.seen.height)}. {v.evidenceRef}</p>
        ))}
      </div>
      <div>{d.calibration ? <span className={MUTED}>Already calibration</span> : <Btn onClick={() => ask(flagRequest(d.sha256, write))}>Flag</Btn>}</div>
    </li>
  );
}

function Digests({ rows, ask, write }: { rows: CalibrationDigest[]; ask: (r: ReasonRequest) => void; write: Write }) {
  const [standing, setStanding] = useState("all");
  const shown = rows.filter((d) => standing === "all" || d.standing === standing);
  const page = usePaged(shown, standing);
  return (
    <>
      <label className={`mt-3 max-w-[320px] ${LABEL}`}>Verification state
        <select className={FIELD} value={standing} onChange={(e) => setStanding(e.target.value)}>
          <option value="all">All digests</option>{Object.entries(STANDING).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {shown.length === 0 ? <p className={`mt-3 ${MUTED}`}>{rows.length ? "No digest is in this state." : "No digest is recorded."}</p>
        : <ul className="mt-3 divide-y divide-[#D7E1ED] border-t border-[#D7E1ED]" aria-label="Recorded digests">{page.rows.map((d) => <Digest key={d.sha256} d={d} ask={ask} write={write} />)}</ul>}
      {page.more}
    </>
  );
}

function FlagOther({ ask, write }: { ask: (r: ReasonRequest) => void; write: Write }) {
  const [sha, setSha] = useState("");
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <label className={`${LABEL} flex-1 basis-[260px]`}>Flag a render that is not listed, by SHA-256
        <input className={`${FIELD} font-mono`} value={sha} maxLength={64} spellCheck={false} onChange={(e) => setSha(e.target.value.trim().toLowerCase())} />
      </label>
      <Btn disabled={!SHA.test(sha)} onClick={() => ask(flagRequest(sha, write, () => setSha("")))}>Flag digest</Btn>
    </div>
  );
}

export function CalibrationSection({ transport, userId }: { transport: AdminTransport; userId: string | null }) {
  const resource = useAdminResource<Calibration>(transport, "command-center/calibration", parseCalibration);
  const { notice, setNotice, write } = useAdminWrite(transport, resource.reload);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  return (
    <>
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); }} onDismiss={() => setNotice(null)} />
      <ResourceGate resource={resource} what="Calibration records">
        {(data) => (
          <>
            <Panel id="mp-camera-evidence" title="Camera calibration evidence" helper="Who recorded each profile's measurement, from what, and who else verified it. The verifier is never the recorder.">
              {data.cameras.length === 0 ? <p className={`mt-3 ${MUTED}`}>No camera profile is recorded.</p>
                : <div className="mt-4 grid items-start gap-3 xl:grid-cols-3">{data.cameras.map((k) => <Camera key={k.profile} k={k} userId={userId} ask={setRequest} write={write} />)}</div>}
            </Panel>
            <Panel id="mp-digest-provenance" title="Digest provenance" helper="Newest 500 recorded digests. Verification is done by an independent reviewer, not by a Super Admin.">
              <p className="mt-2 text-[13px]"><Link to="/marketpass-review" className="inline-flex min-h-11 items-center font-bold text-[#075BE8] underline">Open the independent reviewer queue</Link></p>
              <Limit>The reviewer queue refuses Super Admin accounts.</Limit>
              <FlagOther ask={setRequest} write={write} />
              <Digests rows={data.digests} ask={setRequest} write={write} />
            </Panel>
          </>
        )}
      </ResourceGate>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </>
  );
}
