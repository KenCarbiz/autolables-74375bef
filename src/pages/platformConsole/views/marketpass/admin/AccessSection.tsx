import { useState } from "react";
import { DataTable, Panel, type Column } from "@/components/platformConsole/ui";
import { parseScope, parseScopeAssignments, when, type MediaScope, type ScopeAssignment, type ScopeAssignments, accountId } from "@/lib/marketpass/adminSystem";
import type { AdminTransport } from "@/lib/marketpass/adminTransport";
import { Btn, CommandNotice, ReasonDialog, type ReasonRequest } from "../controls";
import { useAdminResource, useAdminWrite } from "./useAdminResource";
import { CopyValue, FIELD, LABEL, Limit, MUTED, ResourceGate, State } from "./shared";

const names = (scope: MediaScope | null) => ({
  group: (tenantId: string) => scope?.groups.find((g) => g.tenantId === tenantId)?.name ?? `Dealership ${tenantId.slice(0, 8)}`,
  store: (storeId: string | null) => scope?.groups.flatMap((g) => g.stores).find((s) => s.storeId === storeId)?.name ?? (storeId ? `Rooftop ${storeId.slice(0, 8)}` : ""),
  stores: (tenantId: string) => scope?.groups.find((g) => g.tenantId === tenantId)?.stores ?? [],
});

function Assign({ data, scope, ask, write }: { data: ScopeAssignments; scope: MediaScope | null; ask: (r: ReasonRequest) => void; write: ReturnType<typeof useAdminWrite>["write"] }) {
  const n = names(scope);
  const [member, setMember] = useState("");
  const [level, setLevel] = useState<"group" | "store">("store");
  const [store, setStore] = useState("");
  const chosen = data.members.find((m) => `${m.tenantId}/${m.userId}` === member);
  const stores = chosen ? n.stores(chosen.tenantId) : [];
  const storeId = level === "store" && stores.some((s) => s.storeId === store) ? store : null;
  const ready = !!chosen && (level === "group" || !!storeId);
  return (
    <Panel id="mp-assign" title="Assign access" helper="Gives an accepted member of a dealership one group or one rooftop to manage. What they may do there still follows their role.">
      {data.members.length === 0 ? <p className={`mt-3 ${MUTED}`}>No accepted dealership members are recorded.</p> : (
        <>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            <label className={LABEL}>Account
              <select className={FIELD} value={member} onChange={(e) => { setMember(e.target.value); setStore(""); }}>
                <option value="">Choose an account</option>
                {data.members.map((m) => <option key={`${m.tenantId}/${m.userId}`} value={`${m.tenantId}/${m.userId}`}>{m.role.replace(/_/g, " ")} {accountId(m.userId)} · {n.group(m.tenantId)}</option>)}
              </select>
            </label>
            <label className={LABEL}>Scope
              <select className={FIELD} value={level} onChange={(e) => setLevel(e.target.value as "group" | "store")}>
                <option value="store">One rooftop</option>
                <option value="group">Every rooftop in the group</option>
              </select>
            </label>
            <label className={LABEL}>Rooftop
              <select className={FIELD} value={storeId ?? ""} disabled={!chosen || level === "group"} onChange={(e) => setStore(e.target.value)}>
                <option value="">{level === "group" ? "All rooftops" : "Choose a rooftop"}</option>
                {stores.map((s) => <option key={s.storeId} value={s.storeId}>{s.name}</option>)}
              </select>
            </label>
          </div>
          {chosen?.groupWide && <div className="mt-3"><Limit>A dealership owner already manages every rooftop without an assignment.</Limit></div>}
          <div className="mt-4 flex justify-end">
            <Btn tone="primary" disabled={!ready} onClick={() => { if (!chosen) return; ask({
              title: "Assign access", confirmLabel: "Assign",
              body: <>Account {accountId(chosen.userId)} may manage {level === "group" ? `every rooftop of ${n.group(chosen.tenantId)}` : n.store(storeId)}.</>,
              run: async (reason) => { if (await write("Assignment", "command-center/scope-assign", { tenantId: chosen.tenantId, userId: chosen.userId, scope: level, storeId, reason })) { setMember(""); setStore(""); } },
            }); }}>Assign access</Btn>
          </div>
        </>
      )}
    </Panel>
  );
}

export function AccessSection({ transport }: { transport: AdminTransport }) {
  const resource = useAdminResource(transport, "command-center/scope-assignments", parseScopeAssignments);
  const scope = useAdminResource(transport, "settings/scope", parseScope);
  const { notice, setNotice, write } = useAdminWrite(transport, resource.reload);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const n = names(scope.data);
  const columns: Column<ScopeAssignment>[] = [
    { key: "who", header: "Account", width: "minmax(130px,1.1fr)", render: (a) => <CopyValue value={a.userId} label="account id" /> },
    { key: "where", header: "Manages", width: "minmax(160px,1.6fr)", render: (a) => <span><span className="font-bold">{a.scope === "group" ? "Every rooftop" : n.store(a.storeId)}</span><span className={`block ${MUTED}`}>{n.group(a.tenantId)}</span></span> },
    { key: "granted", header: "Granted", width: "minmax(150px,1.4fr)", render: (a) => <span>{when(a.grantedAt)}<span className={`block break-words ${MUTED}`}>{a.reason}</span></span> },
    { key: "state", header: "State", width: "minmax(130px,1.2fr)", render: (a) => a.revokedAt
      ? <span><State tone="neutral">Revoked</State><span className={`block break-words ${MUTED}`}>{when(a.revokedAt)}. {a.revokedReason}</span></span>
      : <State tone="good">Live</State> },
    { key: "act", header: "Control", width: "104px", render: (a) => a.revokedAt ? <span className={MUTED}>None</span> : <Btn tone="danger" onClick={() => setRequest({
      title: "Revoke this access", confirmLabel: "Revoke access", danger: true,
      body: <>Account {accountId(a.userId)} loses {a.scope === "group" ? `group access to ${n.group(a.tenantId)}` : `access to ${n.store(a.storeId)}`} at once.</>,
      run: async (reason) => { await write("Revocation", "command-center/scope-revoke", { assignmentId: a.id, reason }, (r) => (r === false ? { tone: "done", text: "That assignment was already revoked." } : null)); },
    })}>Revoke</Btn> },
  ];
  return (
    <>
      <CommandNotice notice={notice} onReload={() => { setNotice(null); void resource.reload(); }} onDismiss={() => setNotice(null)} />
      <ResourceGate resource={resource} what="Dealership access">
        {(data) => (
          <>
            <Panel id="mp-assignments" title="Who manages which dealership" helper="The database stores account identifiers only, so no names or addresses are shown here.">
              {data.assignments.length === 0 ? <p className={`mt-3 ${MUTED}`}>No assignment is recorded. Until one is, only a dealership owner has dealership access.</p>
                : <div className="mt-4"><DataTable rows={data.assignments} columns={columns} rowKey={(a) => a.id} caption="Scope assignments" /></div>}
            </Panel>
            <Assign data={data} scope={scope.data} ask={setRequest} write={write} />
          </>
        )}
      </ResourceGate>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </>
  );
}
