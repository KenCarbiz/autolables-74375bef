import { useState } from "react";
import { Card, DataTable, Panel, type Column } from "@/components/platformConsole/ui";
import {
  NOT_RECORDED, money, parseApprovalHistory, parseGenerationHistory, when, type ApprovalEvent, type GenerationHistory, type GenerationJob, accountId, parseScope
} from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { useAdminResource } from "./useAdminResource";
import { CopyValue, FIELD, LABEL, Limit, MUTED, ResourceGate, State, usePaged } from "./shared";

const KIND: Record<string, string> = {
  artwork: "Artwork", "delivery-approval": "Delivery approval", "vehicle-photograph": "VIN photograph", "digest-verification": "Digest verification",
  "camera-evidence": "Camera evidence", "generation-authorization": "Generation authorization",
};

function Approvals({ rows, dealership }: { rows: ApprovalEvent[]; dealership: (tenantId: string) => string }) {
  const [kind, setKind] = useState("all");
  const shown = rows.filter((r) => kind === "all" || r.kind === kind);
  const page = usePaged(shown, kind);
  const columns: Column<ApprovalEvent & { key: string }>[] = [
    { key: "at", header: "When", width: "minmax(130px,1.1fr)", render: (r) => when(r.at) },
    { key: "what", header: "Record", width: "minmax(130px,1.1fr)", render: (r) => <span><span className="block font-bold">{KIND[r.kind] ?? r.kind}</span>{r.action.replace(":", " · ")}</span> },
    { key: "subject", header: "Subject", width: "minmax(140px,1.2fr)", render: (r) => <CopyValue value={r.subject} label="subject" /> },
    { key: "tenant", header: "Dealership", width: "minmax(120px,1fr)", render: (r) => (r.tenantId ? dealership(r.tenantId) : NOT_RECORDED) },
    { key: "actor", header: "Decided by", width: "minmax(100px,.9fr)", render: (r) => (r.actorId ? `account ${accountId(r.actorId)}` : NOT_RECORDED) },
    { key: "note", header: "Note", width: "minmax(140px,1.4fr)", render: (r) => <span className="break-words">{r.note ?? NOT_RECORDED}</span> },
  ];
  return (
    <Panel id="mp-approval-history" title="Approval history" helper="Newest 500 recorded decisions, from append-only records.">
      <label className={`mt-3 max-w-[320px] ${LABEL}`}>Record type
        <select className={FIELD} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="all">All records</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <p role="status" className={`mt-2 ${MUTED}`}>{shown.length} of {rows.length} records</p>
      {shown.length === 0 ? <p className={`mt-2 ${MUTED}`}>No decision is recorded.</p>
        : <div className="mt-2"><DataTable rows={page.rows.map((r, i) => ({ ...r, key: `${r.at}-${r.kind}-${r.subject}-${i}` }))} columns={columns} rowKey={(r) => r.key} caption="Approval history" /></div>}
      {page.more}
    </Panel>
  );
}

const JOB_TONE: Record<string, "good" | "bad" | "info" | "neutral"> = { succeeded: "good", failed: "bad", cancelled: "neutral", queued: "neutral", leased: "info", dispatched: "info" };

function Generation({ data, dealership, storeName }: { data: GenerationHistory; dealership: (tenantId: string) => string; storeName: (storeId: string) => string }) {
  const columns: Column<GenerationJob>[] = [
    { key: "job", header: "Job", width: "minmax(130px,1.1fr)", render: (j) => <span><CopyValue value={j.id} label="job id" /><span className={`block ${MUTED}`}>{when(j.createdAt)}</span></span> },
    { key: "model", header: "Provider and model", width: "minmax(120px,1.1fr)", render: (j) => <span>{j.provider} {j.model}<span className={`block ${MUTED}`}>{j.oem} · attempt {j.attempt}</span></span> },
    { key: "state", header: "Status", width: "minmax(110px,1fr)", render: (j) => <span><State tone={JOB_TONE[j.state] ?? "neutral"}>{j.state}</State>{j.lastError && <span className={`block break-words ${MUTED}`}>{j.lastError}</span>}</span> },
    { key: "est", header: "Estimate", width: "minmax(80px,.8fr)", render: (j) => money(j.estimateCents) },
    { key: "res", header: "Reserved", width: "minmax(80px,.8fr)", render: (j) => money(j.reservedCents) },
    { key: "act", header: "Settled cost", width: "minmax(100px,.9fr)", render: (j) => money(j.actualCents) },
    { key: "charge", header: "Provider charge", width: "minmax(110px,1fr)", render: (j) => (j.providerCharge ? money(j.providerCharge.cents) : NOT_RECORDED) },
  ];
  const states = Object.entries(data.jobsByState);
  return (
    <>
      <Panel id="mp-generation-history" title="Generation history and cost" helper={`As of ${when(data.asOf)}. ${data.jobCount} jobs recorded; the newest 200 are listed. Estimates are estimates; a cost nothing records reads Not recorded.`}>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <State tone="info">Mode: {data.control.mode ?? NOT_RECORDED}</State>
          <State tone={data.control.emergencyStop ? "bad" : "neutral"}>Emergency stop {data.control.emergencyStop === null ? NOT_RECORDED : data.control.emergencyStop ? "engaged" : "not engaged"}</State>
          {states.map(([s, n]) => <State key={s} tone={JOB_TONE[s] ?? "neutral"}>{s}: {n}</State>)}
        </div>
        {data.jobs.length === 0 ? <p className={`mt-3 ${MUTED}`}>No generation job is recorded.</p>
          : <div className="mt-3"><DataTable rows={data.jobs} columns={columns} rowKey={(j) => j.id} caption="Generation jobs" /></div>}
        <Card as="div" className="mt-4 p-4">
          <p className="text-[13px] font-bold text-[#132A42]">Generation cost per rooftop</p>
          <p className="mt-1 text-[20px] font-bold text-[#52677C]">{data.perRooftopGenerationCost.recorded ? "See rooftop budgets" : NOT_RECORDED}</p>
          {data.perRooftopGenerationCost.reason && <p className={MUTED}>{data.perRooftopGenerationCost.reason}</p>}
        </Card>
      </Panel>
      <Panel id="mp-generation-money" title="Authorizations and budgets" helper="Stored amounts only.">
        <h3 className="mt-3 text-[14px] font-bold text-[#132A42]">Spending authorizations</h3>
        {data.authorizations.length === 0 ? <p className={MUTED}>No authorization is recorded.</p> : (
          <ul className="divide-y divide-[#D7E1ED]">{data.authorizations.map((a) => (
            <li key={a.id} className="py-2 text-[13px]">
              <p className="font-bold">{a.status} · {a.oems.join(", ")} · {a.usedJobs} of {a.maxJobs} jobs</p>
              <p className={`break-words ${MUTED}`}>Limit {money(a.maxTotalCents)}, reserved {money(a.reservedCents)}, settled {money(a.settledCents)}. Expires {when(a.expiresAt)}. {a.reason ?? ""}</p>
              <p className={MUTED}>{a.approval ? `Approved ${when(a.approval.approvedAt)} by account ${accountId(a.approval.approvedBy)} (${a.approval.mode})` : `Approval: ${NOT_RECORDED.toLowerCase()}`}</p>
            </li>
          ))}</ul>
        )}
        <h3 className="mt-4 text-[14px] font-bold text-[#132A42]">Platform generation budget</h3>
        {data.budgets.length === 0 ? <p className={MUTED}>No budget is recorded.</p> : (
          <ul>{data.budgets.map((b) => <li key={b.periodStart} className="py-1 text-[13px]">{b.periodStart}: cap {money(b.capCents)}, reserved {money(b.reservedCents)}, settled {money(b.settledCents)}{b.frozen ? ", frozen" : ""}</li>)}</ul>
        )}
        <h3 className="mt-4 text-[14px] font-bold text-[#132A42]">Rooftop media budgets</h3>
        {data.rooftopMediaBudgets.length === 0 ? <p className={MUTED}>No rooftop media budget is recorded.</p> : (
          <ul>{data.rooftopMediaBudgets.map((b) => <li key={`${b.storeId}-${b.periodStart}`} className="py-1 text-[13px]">{storeName(b.storeId)} ({dealership(b.tenantId)}), {b.periodStart}: cap {money(b.capCents)}, reserved {money(b.reservedCents)}, settled {money(b.settledCents)}{b.frozen ? ", frozen" : ""}{b.enabled ? "" : ", disabled"}</li>)}</ul>
        )}
        <div className="mt-3"><Limit>Media budgets cover delivery spend per rooftop and are not generation cost.</Limit></div>
      </Panel>
    </>
  );
}

export function HistorySection({ transport, storeName }: { transport: AdminTransport; storeName: (storeId: string) => string }) {
  const scope = useAdminResource(transport, "settings/scope", parseScope);
  const dealership = (tenantId: string) => scope.data?.groups.find((g) => g.tenantId === tenantId)?.name ?? `Dealership ${tenantId.slice(0, 8)}`;
  const approvals = useAdminResource(transport, "command-center/approval-history", parseApprovalHistory);
  const generation = useAdminResource(transport, "command-center/generation-history", parseGenerationHistory);
  return (
    <>
      <ResourceGate resource={generation} what="Generation history">{(data) => <Generation data={data} dealership={dealership} storeName={storeName} />}</ResourceGate>
      <ResourceGate resource={approvals} what="Approval history">{(rows) => <Approvals rows={rows} dealership={dealership} />}</ResourceGate>
    </>
  );
}
