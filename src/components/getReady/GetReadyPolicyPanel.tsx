import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantMemberDirectory } from "@/hooks/useTenantMemberDirectory";
import { Button, Disclosure, StatusText } from "@/components/product";
import {
  DAY_LABEL, DEPARTMENT_TARGET_LABEL, LEVEL2_ROLE_OPTIONS, POLICY_DAYS, POLICY_DEPARTMENTS,
  policyErrorMessage, toPayload, validatePolicy,
  type ClockBasis, type GetReadyPolicy, type PolicyDepartment,
} from "@/lib/getReady/policyModel";

// The rooftop's Get Ready policy: business hours, holidays, targets, who owns
// each department and who hears about escalations. Everyone on the store can
// read it; only the owner, an admin or the general manager can save it (the
// server enforces that and audits every change).

const rpcCall = (f: string, a: unknown) =>
  (supabase as unknown as { rpc: (f: string, a: unknown) => Promise<{ data: unknown; error: { message?: string } | null }> }).rpc(f, a);

const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];
const ROLE_LABEL = (r: string) => r.replace(/_/g, " ").replace(/\bgsm\b/i, "GSM").replace(/^./, (c) => c.toUpperCase());
const DEPT_SHORT: Record<PolicyDepartment, string> = { service: "Service", approval: "Manager approval", detail: "Detail", vendor: "Outside vendor" };
const field = "rounded-[4px] border border-adm-border bg-adm-surface px-3 py-2 text-[14px] text-adm-ink";
const label = "mb-1 block text-[13px] leading-[18px] text-adm-muted";

function PeoplePicker({ legend, members, value, onChange, nameOf, disabled, emptyText }: {
  legend: string; members: Array<{ user_id: string; role: string }>; value: string[];
  onChange: (v: string[]) => void; nameOf: (id: string) => string | null; disabled: boolean; emptyText: string;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={label}>{legend}</legend>
      {value.length === 0 && <p className="mb-1 text-[13px] text-adm-muted">{emptyText}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {members.map((m) => (
          <label key={m.user_id} className="flex items-center gap-2 text-[14px] text-adm-ink">
            <input type="checkbox" className="h-5 w-5" disabled={disabled} checked={value.includes(m.user_id)}
              onChange={(e) => onChange(e.target.checked ? [...value, m.user_id] : value.filter((x) => x !== m.user_id))} />
            {nameOf(m.user_id) || "Team member"} <span className="text-adm-muted">({ROLE_LABEL(m.role)})</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function GetReadyPolicyPanel({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const { nameOf } = useTenantMemberDirectory();
  const q = useQuery({
    queryKey: ["get-ready-policy", tenantId],
    queryFn: async (): Promise<GetReadyPolicy> => {
      const { data, error } = await rpcCall("get_ready_policy_get", { p_tenant: tenantId });
      if (error) throw new Error(error.message || "policy_failed");
      return data as GetReadyPolicy;
    },
  });
  const [draft, setDraft] = useState<GetReadyPolicy | null>(null);
  const [msg, setMsg] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const [newHoliday, setNewHoliday] = useState("");
  useEffect(() => { if (q.data) setDraft(structuredClone(q.data)); }, [q.data]);

  const save = useMutation({
    mutationFn: async (p: GetReadyPolicy) => {
      const { error } = await rpcCall("get_ready_policy_set", { p_tenant: tenantId, p_policy: toPayload(p) });
      if (error) throw new Error(error.message || "policy_set_failed");
    },
    onSuccess: () => {
      setMsg({ tone: "success", text: "Saved. New deadlines use this policy; open tasks keep the deadline they were given." });
      void qc.invalidateQueries({ queryKey: ["get-ready-policy", tenantId] });
      void qc.invalidateQueries({ queryKey: ["get-ready-board", tenantId] });
    },
    onError: (e: Error) => setMsg({ tone: "danger", text: policyErrorMessage(e.message) }),
  });

  if (q.isLoading) return null;
  if (q.isError || !draft) {
    return <p className="text-[14px] text-adm-muted">The Get Ready policy could not be loaded.</p>;
  }
  const ro = !draft.can_edit;
  const members = draft.members || [];
  const set = (patch: Partial<GetReadyPolicy>) => { setMsg(null); setDraft({ ...draft, ...patch }); };
  const setTarget = (d: PolicyDepartment, patch: Partial<{ hours: number; basis: ClockBasis }>) =>
    set({ targets: { ...draft.targets, [d]: { ...draft.targets[d], ...patch } } });
  const setEsc = (patch: Partial<GetReadyPolicy["escalation"]>) => set({ escalation: { ...draft.escalation, ...patch } });
  const submit = () => {
    const err = validatePolicy(draft);
    if (err) { setMsg({ tone: "danger", text: err }); return; }
    save.mutate(draft);
  };
  const summary = `${draft.configured ? "Store policy" : "Default policy"}. Service ${draft.targets.service.hours} h, approval ${draft.targets.approval.hours} ${draft.targets.approval.basis === "business" ? "business " : ""}h, detail ${draft.targets.detail.hours} h after service.`;

  return (
    <section aria-labelledby="cc-get-ready-policy">
      <h2 id="cc-get-ready-policy" className="mb-3 text-[18px] font-semibold text-adm-ink">Get Ready policy</h2>
      <Disclosure title={ro ? "View deadlines, hours and escalation" : "Deadlines, hours and escalation"} summary={summary}>
        <div className="grid gap-6 pt-2">
          {ro && <p className="text-[14px] text-adm-muted">Only the owner, an admin or the general manager can change this policy.</p>}

          <fieldset className="grid gap-3">
            <legend className="mb-2 text-[16px] font-semibold text-adm-ink">Business hours</legend>
            <div className="max-w-[320px]">
              <label htmlFor="grp-tz" className={label}>Time zone</label>
              <select id="grp-tz" className={`${field} w-full`} disabled={ro} value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                {[...new Set([draft.timezone, ...ZONES])].map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
              </select>
            </div>
            <div className="grid gap-2">
              {POLICY_DAYS.map((d) => {
                const w = draft.business_hours[d];
                return (
                  <div key={d} className="flex flex-wrap items-center gap-3">
                    <label className="flex w-[140px] items-center gap-2 text-[14px] text-adm-ink">
                      <input type="checkbox" className="h-5 w-5" disabled={ro} checked={!!w}
                        onChange={(e) => set({ business_hours: { ...draft.business_hours, [d]: e.target.checked ? ["08:00", "18:00"] : undefined } })} />
                      {DAY_LABEL[d]}
                    </label>
                    {w ? (
                      <>
                        <label className="sr-only" htmlFor={`grp-${d}-open`}>{DAY_LABEL[d]} opens</label>
                        <input id={`grp-${d}-open`} type="time" className={field} disabled={ro} value={w[0]}
                          onChange={(e) => set({ business_hours: { ...draft.business_hours, [d]: [e.target.value, w[1]] } })} />
                        <span className="text-[14px] text-adm-muted">to</span>
                        <label className="sr-only" htmlFor={`grp-${d}-close`}>{DAY_LABEL[d]} closes</label>
                        <input id={`grp-${d}-close`} type="time" className={field} disabled={ro} value={w[1]}
                          onChange={(e) => set({ business_hours: { ...draft.business_hours, [d]: [w[0], e.target.value] } })} />
                      </>
                    ) : <span className="text-[14px] text-adm-muted">Closed</span>}
                  </div>
                );
              })}
            </div>
            <div>
              <span className={label}>Holidays (closed all day)</span>
              <ul className="mb-2 flex flex-wrap gap-2">
                {draft.holidays.length === 0 && <li className="text-[14px] text-adm-muted">None</li>}
                {draft.holidays.map((h) => (
                  <li key={h} className="flex items-center gap-2 rounded-[4px] border border-adm-border px-2 py-1 text-[14px]">
                    {h}
                    {!ro && <button type="button" className="text-adm-primary hover:underline" aria-label={`Remove holiday ${h}`}
                      onClick={() => set({ holidays: draft.holidays.filter((x) => x !== h) })}>Remove</button>}
                  </li>
                ))}
              </ul>
              {!ro && (
                <div className="flex items-end gap-2">
                  <div>
                    <label htmlFor="grp-holiday" className={label}>Add a holiday</label>
                    <input id="grp-holiday" type="date" className={field} value={newHoliday} onChange={(e) => setNewHoliday(e.target.value)} />
                  </div>
                  <Button variant="secondary" size="sm" disabled={!newHoliday}
                    onClick={() => { set({ holidays: [...new Set([...draft.holidays, newHoliday])].sort() }); setNewHoliday(""); }}>Add</Button>
                </div>
              )}
            </div>
          </fieldset>

          <fieldset className="grid gap-3">
            <legend className="mb-2 text-[16px] font-semibold text-adm-ink">Deadlines</legend>
            {POLICY_DEPARTMENTS.map((d) => (
              <div key={d} className="grid gap-2 sm:grid-cols-[minmax(0,260px)_120px_200px] sm:items-end">
                <span className="text-[14px] text-adm-ink">{DEPARTMENT_TARGET_LABEL[d]}</span>
                <div>
                  <label htmlFor={`grp-t-${d}`} className={label}>Hours</label>
                  <input id={`grp-t-${d}`} type="number" min={1} max={720} className={`${field} w-full`} disabled={ro} value={draft.targets[d].hours}
                    onChange={(e) => setTarget(d, { hours: Number(e.target.value) })} />
                </div>
                <div>
                  <label htmlFor={`grp-b-${d}`} className={label}>Clock</label>
                  <select id={`grp-b-${d}`} className={`${field} w-full`} disabled={ro} value={draft.targets[d].basis}
                    onChange={(e) => setTarget(d, { basis: e.target.value as ClockBasis })}>
                    <option value="calendar">Around the clock</option>
                    <option value="business">Business hours only</option>
                  </select>
                </div>
              </div>
            ))}
            <p className="text-[13px] text-adm-muted">Safety inspection is required before a car is retail ready, and parts or vendor holds pause these clocks.</p>
            <label className="flex items-center gap-2 text-[14px] text-adm-ink">
              <input type="checkbox" className="h-5 w-5" disabled={ro} checked={draft.install_before_delivery}
                onChange={(e) => set({ install_before_delivery: e.target.checked })} />
              Installed products need verified installation proof before delivery
            </label>
          </fieldset>

          <fieldset className="grid gap-4">
            <legend className="mb-2 text-[16px] font-semibold text-adm-ink">Who owns the work</legend>
            {POLICY_DEPARTMENTS.map((d) => (
              <PeoplePicker key={d} legend={DEPT_SHORT[d]} members={members} disabled={ro} nameOf={nameOf}
                value={draft.assignees[d] || []} onChange={(v) => set({ assignees: { ...draft.assignees, [d]: v } })}
                emptyText="Shared by role, fewest open tasks first. Tasks with nobody eligible go to the unassigned queue." />
            ))}
          </fieldset>

          <fieldset className="grid gap-4">
            <legend className="mb-2 text-[16px] font-semibold text-adm-ink">Escalation</legend>
            <p className="text-[14px] text-adm-muted">At the deadline the owner and the department manager are notified. If the task is still open after the threshold below, the general manager level is notified.</p>
            {POLICY_DEPARTMENTS.map((d) => (
              <PeoplePicker key={d} legend={`First notice, ${DEPT_SHORT[d]}`} members={members} disabled={ro} nameOf={nameOf}
                value={draft.escalation.level1_users[d] || []}
                onChange={(v) => setEsc({ level1_users: { ...draft.escalation.level1_users, [d]: v } })}
                emptyText="The department manager by role." />
            ))}
            <div className="grid gap-2 sm:grid-cols-[120px_200px] sm:items-end">
              <div>
                <label htmlFor="grp-l2" className={label}>Then after (hours)</label>
                <input id="grp-l2" type="number" min={1} max={168} className={`${field} w-full`} disabled={ro} value={draft.escalation.level2_after_hours}
                  onChange={(e) => setEsc({ level2_after_hours: Number(e.target.value) })} />
              </div>
              <div>
                <label htmlFor="grp-l2b" className={label}>Clock</label>
                <select id="grp-l2b" className={`${field} w-full`} disabled={ro} value={draft.escalation.level2_basis}
                  onChange={(e) => setEsc({ level2_basis: e.target.value as ClockBasis })}>
                  <option value="business">Business hours only</option>
                  <option value="calendar">Around the clock</option>
                </select>
              </div>
            </div>
            <fieldset>
              <legend className={label}>Second notice goes to these roles</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {LEVEL2_ROLE_OPTIONS.map((r) => (
                  <label key={r} className="flex items-center gap-2 text-[14px] text-adm-ink">
                    <input type="checkbox" className="h-5 w-5" disabled={ro} checked={draft.escalation.level2_roles.includes(r)}
                      onChange={(e) => setEsc({ level2_roles: e.target.checked ? [...draft.escalation.level2_roles, r] : draft.escalation.level2_roles.filter((x) => x !== r) })} />
                    {ROLE_LABEL(r)}
                  </label>
                ))}
              </div>
            </fieldset>
            <PeoplePicker legend="Or these people instead" members={members} disabled={ro} nameOf={nameOf}
              value={draft.escalation.level2_users} onChange={(v) => setEsc({ level2_users: v })}
              emptyText="Nobody named: the roles above are used." />
          </fieldset>

          {!ro && (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" size="sm" onClick={submit} disabled={save.isPending}>{save.isPending ? "Saving" : "Save policy"}</Button>
              <Button variant="secondary" size="sm" onClick={() => { setMsg(null); setDraft(structuredClone(q.data as GetReadyPolicy)); }}>Discard changes</Button>
            </div>
          )}
          {msg && (msg.tone === "danger"
            ? <p role="alert" className="text-[14px] text-adm-danger">{msg.text}</p>
            : <p role="status"><StatusText tone="success">{msg.text}</StatusText></p>)}
        </div>
      </Disclosure>
    </section>
  );
}
