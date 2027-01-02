import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, Panel } from "@/components/platformConsole/ui";
import { CONDITION_LABEL, parsePhotographs, sha256Hex, when, type Condition, type Photograph, type Photographs, type Stay, accountId } from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { Btn, CommandNotice, ReasonDialog, type ReasonRequest } from "../controls";
import { useAdminResource, useAdminWrite } from "./useAdminResource";
import { ConfirmDialog, CopyValue, FIELD, LABEL, Limit, MUTED, ResourceGate, State, type ConfirmRequest } from "./shared";

const SHA = /^[a-f0-9]{64}$/;
const MIMES = ["image/jpeg", "image/png", "image/webp"];
const STATUS: Record<Photograph["status"], ["good" | "bad" | "warn" | "neutral", string]> = { pending: ["warn", "Waiting for a reviewer"], approved: ["good", "Approved"], rejected: ["neutral", "Rejected"], revoked: ["bad", "Revoked"] };
const conditionLabel = (c: string) => CONDITION_LABEL[c as Condition] ?? c;
const EMPTY = { stayId: "", sha256: "", mimeType: "image/jpeg", byteCount: "", width: "", height: "", sourceRef: "", rightsEvidenceRef: "" };

const whole = (v: string, max: number) => /^[1-9][0-9]*$/.test(v) && Number(v) <= max;

const dimensions = async (file: File): Promise<{ width: number; height: number } | null> => {
  try { const b = await createImageBitmap(file); const out = { width: b.width, height: b.height }; b.close(); return out; } catch { return null; }
};

function Intake({ stays, confirm, write }: { stays: Stay[]; confirm: (r: ConfirmRequest) => void; write: ReturnType<typeof useAdminWrite>["write"] }) {
  const [f, setF] = useState(EMPTY);
  const [read, setRead] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((d) => ({ ...d, [k]: e.target.value }));
  const stay = stays.find((s) => s.stayId === f.stayId);
  const ok = !!stay && SHA.test(f.sha256) && whole(f.byteCount, 52428800) && whole(f.width, 16384) && whole(f.height, 16384) && f.sourceRef.trim().length >= 3 && f.rightsEvidenceRef.trim().length >= 3;
  const fromFile = async (file: File) => {
    const [sha256, size] = await Promise.all([file.arrayBuffer().then(sha256Hex), dimensions(file)]);
    setF((d) => ({ ...d, sha256, byteCount: String(file.size), mimeType: MIMES.includes(file.type) ? file.type : d.mimeType, width: size ? String(size.width) : d.width, height: size ? String(size.height) : d.height }));
    setRead(size ? "Digest, size and dimensions read from the file. The file was not sent." : "Digest and size read from the file; enter the dimensions. The file was not sent.");
  };
  return (
    <Panel id="mp-photo-intake" title="Record a VIN photograph" helper="For a vehicle currently in stock. An independent reviewer then has to confirm the VIN before it can be used.">
      <div className="mt-3"><Limit>Intake records the digest, size and dimensions you state. No file is uploaded or stored, and no image can be shown here or to the reviewer.</Limit></div>
      {stays.length === 0 ? <p className={`mt-3 ${MUTED}`}>No vehicle with an open stay is recorded.</p> : (
        <form className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(e) => e.preventDefault()} aria-label="Photograph intake">
          <label className={`${LABEL} sm:col-span-2`}>Vehicle
            <select className={FIELD} value={f.stayId} onChange={set("stayId")}>
              <option value="">Choose a vehicle</option>
              {stays.map((s) => <option key={s.stayId} value={s.stayId}>{s.vin} · {conditionLabel(s.condition)} · {s.storeName}</option>)}
            </select>
          </label>
          <label className={`${LABEL} sm:col-span-2`}>Read digest and size from a file (stays on this device)
            <input type="file" accept={MIMES.join(",")} className={`${FIELD} py-2`} onChange={(e) => { const file = e.target.files?.[0]; if (file) void fromFile(file); }} />
          </label>
          {read && <p role="status" className={`sm:col-span-2 xl:col-span-4 ${MUTED}`}>{read}</p>}
          <label className={`${LABEL} sm:col-span-2`}>SHA-256
            <input className={`${FIELD} font-mono`} value={f.sha256} maxLength={64} spellCheck={false} onChange={(e) => setF((d) => ({ ...d, sha256: e.target.value.trim().toLowerCase() }))} />
          </label>
          <label className={LABEL}>Image type
            <select className={FIELD} value={f.mimeType} onChange={set("mimeType")}>{MIMES.map((m) => <option key={m} value={m}>{m.replace("image/", "").toUpperCase()}</option>)}</select>
          </label>
          <label className={LABEL}>Bytes<input className={FIELD} inputMode="numeric" value={f.byteCount} onChange={set("byteCount")} /></label>
          <label className={LABEL}>Width (pixels)<input className={FIELD} inputMode="numeric" value={f.width} onChange={set("width")} /></label>
          <label className={LABEL}>Height (pixels)<input className={FIELD} inputMode="numeric" value={f.height} onChange={set("height")} /></label>
          <label className={LABEL}>Source reference<input className={FIELD} value={f.sourceRef} maxLength={256} onChange={set("sourceRef")} /></label>
          <label className={LABEL}>Rights evidence reference<input className={FIELD} value={f.rightsEvidenceRef} maxLength={256} onChange={set("rightsEvidenceRef")} /></label>
          <div className="flex justify-end sm:col-span-2 xl:col-span-4">
            <Btn tone="primary" disabled={!ok} onClick={() => { if (!stay) return; confirm({
              title: "Record this photograph", confirmLabel: "Record photograph",
              body: <>Records digest {f.sha256.slice(0, 12)}… as a photograph of {stay.vin} at {stay.storeName}.</>,
              run: async () => { if (await write("Photograph record", "command-center/photograph-intake", { stayId: stay.stayId, sha256: f.sha256, mimeType: f.mimeType, byteCount: Number(f.byteCount), width: Number(f.width), height: Number(f.height), sourceRef: f.sourceRef.trim(), rightsEvidenceRef: f.rightsEvidenceRef.trim() })) { setF(EMPTY); setRead(null); } },
            }); }}>Record photograph</Btn>
          </div>
        </form>
      )}
    </Panel>
  );
}

function Photo({ p, storeName, ask, write }: { p: Photograph; storeName: string; ask: (r: ReasonRequest) => void; write: ReturnType<typeof useAdminWrite>["write"] }) {
  const [tone, label] = STATUS[p.status];
  return (
    <Card as="article" className="min-w-0 p-4" aria-labelledby={`photo-${p.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><h3 id={`photo-${p.id}`} className="break-all font-mono text-[14px] font-bold text-[#132A42]">{p.vin}</h3><p className={MUTED}>{storeName}</p></div>
        <State tone={tone}>{label}</State>
      </div>
      <p className="mt-2 text-[13px]">{p.eligible ? "Eligible for use as this vehicle's own photograph." : "Not eligible for use."}</p>
      <dl className="mt-2 grid gap-1 text-[13px]">
        <div><dt className="inline font-bold text-[#52677C]">Digest </dt><dd className="inline"><CopyValue value={p.sha256} label="photograph digest" /></dd></div>
        <div><dt className="inline font-bold text-[#52677C]">Stated file </dt><dd className="inline">{p.width} × {p.height}, {p.mimeType.replace("image/", "").toUpperCase()}, {p.byteCount.toLocaleString("en-US")} bytes</dd></div>
        <div className="break-words"><dt className="inline font-bold text-[#52677C]">Source </dt><dd className="inline">{p.sourceRef}. Rights: {p.rightsEvidenceRef}</dd></div>
        <div><dt className="inline font-bold text-[#52677C]">Taken in </dt><dd className="inline">{when(p.intakeAt)} by account {accountId(p.intakeBy)}</dd></div>
      </dl>
      {p.decisions.length === 0 ? <p className={`mt-2 ${MUTED}`}>No reviewer decision recorded.</p>
        : <ul className="mt-2">{p.decisions.map((d) => <li key={`${d.decidedAt}-${d.decision}`} className={`break-words ${MUTED}`}>{d.decision} by account {accountId(d.decidedBy)}, {when(d.decidedAt)}. {d.evidenceRef}</li>)}</ul>}
      {p.status !== "revoked" && <div className="mt-3 flex justify-end"><Btn tone="danger" onClick={() => ask({
        title: "Revoke this photograph", confirmLabel: "Revoke photograph", danger: true, minReason: 3,
        body: <>Revocation is permanent: this digest is never used again, and artwork made from it loses its approval.</>,
        run: async (reason) => { await write("Photograph revocation", "command-center/photograph-revoke", { photographId: p.id, reason }); },
      })}>Revoke photograph</Btn></div>}
    </Card>
  );
}

export function PhotographsSection({ transport, storeName }: { transport: AdminTransport; storeName: (storeId: string) => string }) {
  const resource = useAdminResource<Photographs>(transport, "command-center/photographs", parsePhotographs);
  const { notice, setNotice, write } = useAdminWrite(transport, resource.reload);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  return (
    <>
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); }} onDismiss={() => setNotice(null)} />
      <ResourceGate resource={resource} what="VIN photographs">
        {(data) => (
          <>
            <Panel id="mp-photos" title="VIN photographs" helper="Newest 500 recorded photographs. Reviewer decisions are made by an independent reviewer, not by a Super Admin.">
              <p className="mt-2 text-[13px]"><Link to="/marketpass-review" className="inline-flex min-h-11 items-center font-bold text-[#075BE8] underline">Open the independent reviewer queue</Link></p>
              {data.photographs.length === 0 ? <p className={`mt-2 ${MUTED}`}>No photograph is recorded.</p>
                : <div className="mt-2 grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">{data.photographs.map((p) => <Photo key={p.id} p={p} storeName={data.stays.find((s) => s.storeId === p.storeId)?.storeName ?? storeName(p.storeId)} ask={setRequest} write={write} />)}</div>}
            </Panel>
            <Intake stays={data.stays} confirm={setConfirm} write={write} />
          </>
        )}
      </ResourceGate>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}
