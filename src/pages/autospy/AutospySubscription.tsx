import { Link } from "react-router-dom";
import { AutospyError, useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, SpyCard, SpyHeader, SpyPage, fmtDateTime, fmtDateYear } from "@/components/autospy/ui";

// Subscription administrators see the verified billing state for this store:
// plan, status and the paid-through instant that billing reported. No amount
// is shown, because none is recorded here; changes happen in billing only.

interface Entitlement { oem: string; plan: string; status: string; paidThrough: string | null; cancelAtPeriodEnd: boolean; source: string; updatedAt: string }
interface SubscriptionResponse { rooftopId: string; entitlements: Entitlement[]; history: { action: string; actorKind: string; at: string }[] }

const PLAN: Record<string, string> = { autospy: "AutoSpy", autospy_premium: "AutoSpy Exclusive" };
const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-[#E7F6EC] text-[#166534]" },
  pending_payment: { label: "Payment pending", cls: "bg-[#FEF3DC] text-[#7A3E00]" },
  past_due: { label: "Past due", cls: "bg-[#FEF3DC] text-[#7A3E00]" },
  canceled: { label: "Ends at period end", cls: "bg-[#FEF3DC] text-[#7A3E00]" },
  expired: { label: "Expired", cls: "bg-adm-workspace text-adm-muted" },
  revoked: { label: "Revoked", cls: "bg-adm-workspace text-adm-muted" },
};
const ACTION: Record<string, string> = {
  billing_event_applied: "Billing update applied",
  billing_event_ignored: "Billing update ignored (older or duplicate)",
  territory_review_requested: "Territory review requested",
  territory_hold: "Territory hold placed",
  territory_accept: "Territory agreement accepted",
  territory_release: "Territory released",
  activation_requested: "Plan activation requested",
};
const ACTOR: Record<string, string> = { staff: "Store staff", operator: "AutoLabels", billing: "Billing", system: "System" };

function ManageBilling() {
  const portal = useAutospyMutation<{ portalUrl: string }>("billing_portal");
  const open = () => portal.mutate({}, { onSuccess: (d) => { if (d?.portalUrl) window.location.assign(d.portalUrl); } });
  const err = portal.error instanceof AutospyError ? portal.error.code : null;
  return (
    <div className="flex flex-col items-start gap-2">
      <button type="button" onClick={open} disabled={portal.isPending}
        className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-adm-primary px-5 text-[16px] font-semibold text-adm-primary hover:bg-adm-selected disabled:opacity-60">
        <SpyIcon name="settings" size={20} />{portal.isPending ? "Opening billing..." : "Manage billing"}
      </button>
      {err === "no_billing_account" && <p className="text-[15px] text-adm-muted">This store has no card billing account. Contact AutoLabels to change the plan.</p>}
      {portal.isError && err !== "no_billing_account" && <p className="text-[15px] text-[#8A1F11]">Billing could not be opened. Try again.</p>}
    </div>
  );
}

export default function AutospySubscription({ caps }: { caps: StaffCapabilities }) {
  const q = useAutospyQuery<SubscriptionResponse>("subscription_get");
  const ents = q.data?.entitlements ?? [];
  const returned = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("checkout") === "returned";
  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Subscription" title="AutoSpy subscription" description="Verified plan and billing state for this store. Changes are made through billing, never on this page." />
      {q.isError && <Banner tone="warning">Subscription details could not be loaded.</Banner>}
      {returned && <Banner icon="clock">Checkout finished. Access starts once billing confirms the payment, usually within a minute.</Banner>}
      <SpyCard title="Plans for this store">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[16px]">
            <thead className="border-b border-adm-border text-[14px] font-semibold text-adm-muted">
              <tr><th className="px-3 py-3">OEM</th><th className="px-3 py-3">Plan</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Paid through</th><th className="px-3 py-3">Source</th></tr>
            </thead>
            <tbody className="divide-y divide-adm-border">
              {ents.map((e) => (
                <tr key={e.oem}>
                  <td className="px-3 py-3 font-bold">{e.oem}</td>
                  <td className="px-3 py-3">{PLAN[e.plan] ?? e.plan}</td>
                  <td className="px-3 py-3"><span className={`inline-flex rounded-md px-2.5 py-1 text-[14px] font-semibold ${(STATUS[e.status] ?? STATUS.expired).cls}`}>{(STATUS[e.status] ?? { label: e.status }).label}</span></td>
                  <td className="px-3 py-3 tabular-nums">{e.paidThrough ? fmtDateYear(e.paidThrough) : "Not reported"}{e.cancelAtPeriodEnd && <span className="block text-[14px] text-adm-muted">Does not renew</span>}</td>
                  <td className="px-3 py-3">{e.source === "operator_pilot" ? "Complimentary (no billing)" : "Billing"}</td>
                </tr>
              ))}
              {q.data && ents.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-adm-muted">No plan is recorded for this store.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-4 flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} />Access ends at the paid-through time unless billing reports a renewal. Prices and invoices live in your billing account.</p>
        <div className="mt-4"><ManageBilling /></div>
      </SpyCard>
      {caps.canManageTerritory && (
        <Banner icon="shield" action={<Link to="/autospy/territory" className="inline-flex min-h-[44px] items-center rounded-lg border border-adm-primary px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected">Review territory</Link>}>
          Premium exclusive territory is managed separately and becomes active only with an accepted agreement.
        </Banner>
      )}
      <SpyCard title="History">
        <ol className="divide-y divide-adm-border">
          {(q.data?.history ?? []).map((h, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[16px]">
              <span className="font-semibold">{ACTION[h.action] ?? h.action}</span>
              <span className="text-adm-muted">{ACTOR[h.actorKind] ?? h.actorKind} · {fmtDateTime(h.at)}</span>
            </li>
          ))}
          {q.data && q.data.history.length === 0 && <li className="py-3 text-adm-muted">No subscription events yet.</li>}
        </ol>
      </SpyCard>
    </SpyPage>
  );
}
