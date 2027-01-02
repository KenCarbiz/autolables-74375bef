import { useState } from "react";
import { Navigate } from "react-router-dom";
import { Card, Panel } from "@/components/platformConsole/ui";
import { useAuth } from "@/contexts/AuthContext";
import { parseReviewQueue, when, type ReviewQueue } from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { Btn, CommandNotice } from "./platformConsole/views/marketpass/controls";
import { useAdminResource, useAdminWrite } from "./platformConsole/views/marketpass/admin/useAdminResource";
import { ConfirmDialog, CopyValue, FIELD, LABEL, Limit, MUTED, ResourceGate, type ConfirmRequest } from "./platformConsole/views/marketpass/admin/shared";
import { useMarketpassTransport } from "./admin/views/documents/marketpass/useMarketpassTransport";

// The independent reviewer's queue. A reviewer is deliberately not an
// administrator, so this page asks only for a signed-in account and leaves the
// decision about who may read it to the database. The queue withholds the
// recorded answers; nothing here fills them in from another read.

type Write = ReturnType<typeof useAdminWrite>["write"];
type Queue = ReviewQueue;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const whole = (v: string) => /^[1-9][0-9]*$/.test(v) && Number(v) <= 16384;

function DigestCheck({ d, confirm, write }: { d: Queue["digests"][number]; confirm: (r: ConfirmRequest) => void; write: Write }) {
  const [calibration, setCalibration] = useState<"" | "yes" | "no">("");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [evidence, setEvidence] = useState("");
  const sizeOk = (width === "" && height === "") || (whole(width) && whole(height));
  const ok = calibration !== "" && sizeOk && evidence.trim().length >= 3;
  return (
    <Card as="article" className="min-w-0 p-4" aria-label={`Digest ${d.sha256.slice(0, 12)}`}>
      <div><CopyValue value={d.sha256} label="digest" /></div>
      <p className={MUTED}>{d.basis.replace(/-/g, " ")} · recorded {when(d.recordedAt)}</p>
      <fieldset className="mt-2">
        <legend className="text-[13px] font-bold text-[#132A42]">Is it a calibration render?</legend>
        <div className="flex gap-6">{(["yes", "no"] as const).map((v) => (
          <label key={v} className="flex min-h-11 items-center gap-2 text-[14px] text-[#132A42]"><input type="radio" name={`cal-${d.sha256}`} className="h-5 w-5 accent-[#075BE8]" checked={calibration === v} onChange={() => setCalibration(v)} />{v === "yes" ? "Yes" : "No"}</label>
        ))}</div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <label className={LABEL}>Width you see<input className={FIELD} inputMode="numeric" value={width} onChange={(e) => setWidth(e.target.value)} /></label>
        <label className={LABEL}>Height you see<input className={FIELD} inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} /></label>
      </div>
      <p className={`mt-1 ${MUTED}`}>Enter both, or leave both empty when it has no size.</p>
      <label className={`mt-2 ${LABEL}`}>Evidence reference<input className={FIELD} value={evidence} maxLength={256} onChange={(e) => setEvidence(e.target.value)} /></label>
      <div className="mt-3 flex justify-end"><Btn tone="primary" disabled={!ok} onClick={() => confirm({
        title: "Record what you saw", confirmLabel: "Record verification", danger: true,
        body: <>If this disagrees with the record, the digest is blocked for good. Check {d.sha256.slice(0, 12)}… and your values before sending.</>,
        run: () => write("Verification", "review/digest-verification", { sha256: d.sha256, calibration: calibration === "yes", width: width === "" ? null : Number(width), height: height === "" ? null : Number(height), evidenceRef: evidence.trim() },
          (r) => (r === "disagrees" ? { tone: "error", kind: "disagrees", text: "Recorded. Your answer disagrees with the record, so this digest is now blocked." } : { tone: "done", text: "Recorded by the server: your answer agrees with the record." })),
      })}>Record verification</Btn></div>
    </Card>
  );
}

function PhotoDecision({ p, confirm, write }: { p: Queue["photographs"][number]; confirm: (r: ConfirmRequest) => void; write: Write }) {
  const [vin, setVin] = useState("");
  const [evidence, setEvidence] = useState("");
  const vinOk = VIN.test(vin);
  const evidenceOk = evidence.trim().length >= 3;
  const send = (decision: "approved" | "rejected") => confirm({
    title: decision === "approved" ? "Approve this photograph" : "Reject this photograph", confirmLabel: decision === "approved" ? "Approve photograph" : "Reject photograph", danger: decision === "rejected",
    body: <>{decision === "approved" ? `You state that you read VIN ${vin} in this photograph.` : "The photograph is recorded as rejected."}</>,
    run: () => write(decision === "approved" ? "Approval" : "Rejection", "review/photograph-decision", { photographId: p.id, decision, vinSeen: vinOk ? vin : null, evidenceRef: evidence.trim() }),
  });
  return (
    <Card as="article" className="min-w-0 p-4" aria-label={`Photograph ${p.sha256.slice(0, 12)}`}>
      <div><CopyValue value={p.sha256} label="photograph digest" /></div>
      <p className={MUTED}>{p.mimeType.replace("image/", "").toUpperCase()} · taken in {when(p.intakeAt)}</p>
      <label className={`mt-2 ${LABEL}`}>VIN you read in the photograph<input className={`${FIELD} font-mono`} value={vin} maxLength={17} spellCheck={false} onChange={(e) => setVin(e.target.value.toUpperCase())} /></label>
      <label className={`mt-2 ${LABEL}`}>Evidence reference<input className={FIELD} value={evidence} maxLength={256} onChange={(e) => setEvidence(e.target.value)} /></label>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Btn tone="danger" disabled={!evidenceOk || (vin !== "" && !vinOk)} onClick={() => send("rejected")}>Reject photograph</Btn>
        <Btn tone="primary" disabled={!evidenceOk || !vinOk} onClick={() => send("approved")}>Approve photograph</Btn>
      </div>
    </Card>
  );
}

export function ReviewQueueBody({ transport }: { transport: AdminTransport }) {
  const resource = useAdminResource<Queue>(transport, "review/queue", parseReviewQueue);
  const { notice, setNotice, write } = useAdminWrite(transport, resource.reload);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  return (
    <>
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); }} onDismiss={() => setNotice(null)} />
      {resource.status === "denied" && <p role="note" className="rounded-[6px] border border-[#D7E1ED] bg-white px-4 py-3 text-[13px]">Only a provisioned independent reviewer can read this queue. Administrators are refused by design.</p>}
      <ResourceGate resource={resource} what="Review queue">
        {(q) => (
          <>
            <Panel id="mp-review-digests" title="Digests to verify" helper="The recorded answer is withheld. State only what you see in the file you hold.">
              {q.digests.length === 0 ? <p className={`mt-3 ${MUTED}`}>Nothing is waiting.</p>
                : <div className="mt-3 grid items-start gap-3 lg:grid-cols-2 xl:grid-cols-3">{q.digests.map((d) => <DigestCheck key={d.sha256} d={d} confirm={setConfirm} write={write} />)}</div>}
            </Panel>
            <Panel id="mp-review-photos" title="VIN photographs to decide" helper="Approving needs the exact VIN, read from the photograph.">
              <div className="mt-3"><Limit>No route serves the image to this screen yet. Decide only if you hold the file with this digest by another route.</Limit></div>
              {q.photographs.length === 0 ? <p className={`mt-3 ${MUTED}`}>Nothing is waiting.</p>
                : <div className="mt-3 grid items-start gap-3 lg:grid-cols-2 xl:grid-cols-3">{q.photographs.map((p) => <PhotoDecision key={p.id} p={p} confirm={setConfirm} write={write} />)}</div>}
            </Panel>
          </>
        )}
      </ResourceGate>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}

export default function MarketpassReviewPage({ transport: override }: { transport?: AdminTransport }) {
  const { user, loading } = useAuth();
  const transport = useMarketpassTransport(override);
  if (loading) return <p role="status" className="p-6">Checking your sign-in…</p>;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <main data-mp-admin className="min-h-screen bg-[#F4F6F9] px-4 py-5 text-[#132A42] md:px-8">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-[22px]">
        <header><h1 className="text-[26px] font-bold leading-[34px]">MarketPASS independent review</h1><p className="mt-1 text-[13px] text-[#52677C]">Verification by someone other than the person who recorded the evidence.</p></header>
        {transport ? <ReviewQueueBody transport={transport} /> : <p role="status" className="rounded-[6px] border border-[#D7E1ED] bg-white px-4 py-3 text-[13px]"><strong>Not connected.</strong> The review routes are not enabled in this build.</p>}
      </div>
    </main>
  );
}
