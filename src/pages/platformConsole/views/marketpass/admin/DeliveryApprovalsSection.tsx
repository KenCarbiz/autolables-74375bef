import { useState } from "react";
import { Card, Panel } from "@/components/platformConsole/ui";
import { MARKETPASS_LAYOUTS, parseDeliveryCandidates, when, type DeliveryCandidate, accountId } from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { Btn, CommandNotice, ReasonDialog, type ReasonRequest } from "../controls";
import { useAdminResource, useAdminWrite } from "./useAdminResource";
import { CopyValue, Closed, Limit, MUTED, ResourceGate, State } from "./shared";

const layoutName = (id: string) => MARKETPASS_LAYOUTS.find((l) => l.id === id)?.label ?? id;

function Candidate({ c, storeName, ask, write }: { c: DeliveryCandidate; storeName: string; ask: (r: ReasonRequest) => void; write: ReturnType<typeof useAdminWrite>["write"] }) {
  const [layouts, setLayouts] = useState<string[]>([]);
  const live = c.approvals.find((a) => !a.revokedAt);
  const past = c.approvals.filter((a) => a.revokedAt);
  const chosen = MARKETPASS_LAYOUTS.map((l) => l.id as string).filter((id) => layouts.includes(id));
  const digests: Array<[string, string]> = [["Composition digest", c.compositionSha], ["Delivered image digest", c.objectSha], ["Vehicle digest", c.vehicleSha], ["Background digest", c.backgroundSha]];
  return (
    <Card as="article" className="min-w-0 p-4" aria-labelledby={`cand-${c.renditionId}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`cand-${c.renditionId}`} className="text-[15px] font-bold text-[#132A42]">{c.compositionCode} · {storeName}</h3>
          <p className={`break-all font-mono ${MUTED}`}>{c.vin}</p>
        </div>
        {c.revoked ? <State tone="bad">Digest revoked</State> : live ? <State tone="good">Delivery approved</State> : <State tone="neutral">Not approved</State>}
      </div>
      <dl className="mt-2 grid gap-x-4 sm:grid-cols-2">
        {digests.map(([label, value]) => (
          <div key={label} className="min-w-0"><dt className="text-[12px] font-bold text-[#52677C]">{label}</dt><dd><CopyValue value={value} label={label.toLowerCase()} /></dd></div>
        ))}
      </dl>
      {live && (
        <div className="mt-3 border-t border-[#D7E1ED] pt-3 text-[13px]">
          <p className="font-bold text-[#132A42]">Approved for {live.layouts.map(layoutName).join(", ")}</p>
          <p className={`break-words ${MUTED}`}>{when(live.approvedAt)} by account {accountId(live.approvedBy)}. {live.reason}</p>
          <div className="mt-2"><Btn tone="danger" onClick={() => ask({
            title: "Revoke delivery approval", confirmLabel: "Revoke approval", danger: true,
            body: <>{c.compositionCode} for {c.vin} stops being approved for delivery at once. It can be approved again only while its digests are not revoked.</>,
            run: async (reason) => { await write("Delivery revocation", "command-center/delivery-revoke", { approvalId: live.id, reason }, (r) => (r === false ? { tone: "done", text: "That approval was already revoked." } : null)); },
          })}>Revoke approval</Btn></div>
        </div>
      )}
      {!live && c.revoked && <Closed>A revoked digest is never approved again. Replace the artwork under Artwork governance.</Closed>}
      {!live && !c.revoked && (
        <fieldset className="mt-3 border-t border-[#D7E1ED] pt-3">
          <legend className="text-[13px] font-bold text-[#132A42]">Layouts for this exact composite</legend>
          <div className="mt-1 grid sm:grid-cols-2">
            {MARKETPASS_LAYOUTS.map((l) => (
              <label key={l.id} className="flex min-h-11 items-center gap-3 text-[14px] text-[#132A42]">
                <input type="checkbox" className="h-5 w-5 accent-[#075BE8]" checked={layouts.includes(l.id)} onChange={(e) => setLayouts((d) => (e.target.checked ? [...d, l.id] : d.filter((x) => x !== l.id)))} />
                {l.label}
              </label>
            ))}
          </div>
          <div className="mt-2 flex justify-end"><Btn tone="primary" disabled={chosen.length === 0} onClick={() => ask({
            title: "Approve this exact composite", confirmLabel: "Approve composite",
            body: <>Binds composition digest {c.compositionSha.slice(0, 12)}… to {chosen.map(layoutName).join(", ")}. This publishes and activates nothing.</>,
            run: async (reason) => { await write("Delivery approval", "command-center/delivery-approve", { tenantId: c.tenantId, renditionId: c.renditionId, compositionSha: c.compositionSha, objectSha: c.objectSha, vehicleSha: c.vehicleSha, backgroundSha: c.backgroundSha, layouts: chosen, reason }); },
          })}>Approve composite</Btn></div>
        </fieldset>
      )}
      {past.length > 0 && (
        <div className="mt-3 border-t border-[#D7E1ED] pt-3">
          <p className="text-[12px] font-bold text-[#52677C]">Earlier approvals</p>
          <ul>{past.map((a) => <li key={a.id} className={`break-words py-1 ${MUTED}`}>{a.layouts.map(layoutName).join(", ")}. Approved {when(a.approvedAt)}, revoked {when(a.revokedAt)}: {a.revokedReason}</li>)}</ul>
        </div>
      )}
    </Card>
  );
}

export function DeliveryApprovalsSection({ transport, storeName }: { transport: AdminTransport; storeName: (storeId: string) => string }) {
  const resource = useAdminResource(transport, "command-center/delivery-candidates", parseDeliveryCandidates);
  const { notice, setNotice, write } = useAdminWrite(transport, resource.reload);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  return (
    <>
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); }} onDismiss={() => setNotice(null)} />
      <ResourceGate resource={resource} what="Delivery candidates">
        {(data) => (
          <Panel id="mp-delivery" title="Composition approvals" helper="1920 × 1080 MarketPASS composites bound to a composition, newest 500. Each is approved on its own.">
            <div className="mt-3"><Limit>These records carry digests, not images, so no preview is drawn. Approval does not publish or activate anything.</Limit></div>
            {data.length === 0 ? <p className={`mt-3 ${MUTED}`}>No bound composite is recorded.</p>
              : <div className="mt-4 grid items-start gap-3 xl:grid-cols-2">{data.map((c) => <Candidate key={c.renditionId} c={c} storeName={storeName(c.storeId)} ask={setRequest} write={write} />)}</div>}
          </Panel>
        )}
      </ResourceGate>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </>
  );
}
