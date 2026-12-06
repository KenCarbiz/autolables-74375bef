import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import Seo from "@/components/Seo";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { MetricStrip, PageBody, PageHeader, Panel, QueryState, StatusText, Td, Th, WorkTable, type Metric } from "@/components/product";
import { STATE_LABEL, STATE_NEXT_ACTION, isLifecycleState } from "@/lib/lifecycle/states";

// AutoLabels Command Center: the eight tiles, the four exception lists and
// the department queues, all from one server read (command_center_snapshot).
// The server decides what this person may see; a tile they cannot see comes
// back null and is shown as "Not your department", never as 0. Items leave a
// queue when the underlying work is done, so nothing here is closed by hand.

type Kpis = Record<"inventory" | "get_ready" | "awaiting_approval" | "safety_pending" | "detail_pending" | "installation_proof" | "consent_pending" | "delivery_ready", number | null>;

interface QueueItem { vin: string; vehicle_id: string; state: string; department: string; changed_at: string; age_hours: number; gate_reason: string | null }
interface ExceptionItem { vin?: string | null; addendum_id?: string; store_id?: string; kind?: string; source?: string; detail: string; since?: string }

export interface CommandCenterSnapshot {
  generated_at: string;
  departments: string[];
  kpis: Kpis;
  queues: QueueItem[];
  exceptions: {
    price_mismatch: ExceptionItem[] | null;
    installation_evidence_missing: ExceptionItem[] | null;
    reconsent_required: ExceptionItem[] | null;
    feed_conflicts: ExceptionItem[] | null;
  };
}

const DEPARTMENT_LABEL: Record<string, string> = {
  inventory: "Inventory",
  used_car_manager: "Used car manager",
  service: "Service",
  detail: "Detail",
  sales: "Sales",
  finance: "F&I",
};

const QUEUE_ORDER = ["used_car_manager", "service", "detail", "inventory", "sales"];

const tile = (label: string, value: number | null, href: string, hint: string, alertWhenPositive = true): Metric => ({
  key: label,
  label,
  value: value === null ? "Not your department" : value,
  hint,
  href: value === null ? undefined : href,
  tone: value === null ? "neutral" : alertWhenPositive && value > 0 ? "warning" : "neutral",
});

const age = (h: number) => (h >= 48 ? `${Math.floor(h / 24)} days` : `${h} h`);

const EXCEPTIONS: Array<{ key: keyof CommandCenterSnapshot["exceptions"]; title: string; owner: string; href: (e: ExceptionItem) => string | null }> = [
  { key: "price_mismatch", title: "Advertised price mismatch", owner: "F&I", href: (e) => (e.addendum_id ? `/deals/${e.addendum_id}?tab=finance` : null) },
  { key: "installation_evidence_missing", title: "Missing installation evidence", owner: "Detail", href: () => "/ready-board" },
  { key: "reconsent_required", title: "Customer re-consent required", owner: "F&I", href: (e) => (e.addendum_id ? `/deals/${e.addendum_id}?tab=signing` : null) },
  { key: "feed_conflicts", title: "Inventory feed conflicts", owner: "Inventory", href: () => "/inventory" },
];

export default function OperationsCommandCenter() {
  const { tenant } = useTenant();
  const tenantId = tenant?.id && tenant.id !== "house" ? tenant.id : null;

  const q = useQuery({
    queryKey: ["command-center", tenantId],
    enabled: !!tenantId,
    refetchInterval: 60_000,
    queryFn: async (): Promise<CommandCenterSnapshot> => {
      const { data, error } = await (supabase as unknown as { rpc: (f: string, a: unknown) => Promise<{ data: unknown; error: { message?: string } | null }> })
        .rpc("command_center_snapshot", { p_tenant: tenantId });
      if (error) throw new Error(error.message || "command_center_failed");
      return data as CommandCenterSnapshot;
    },
  });

  const s = q.data;
  const status = !tenantId ? "empty" : q.isLoading ? "loading" : q.isError ? "error" : "ready";

  return (
    <PageBody width="wide">
      <Seo title="Command Center" description="Inventory, get ready, approvals, safety, detail, installation proof, consent and delivery in one place." path="/command-center" />
      <PageHeader
        title="Command Center"
        description={s ? `Live from your store's records. Updated ${new Date(s.generated_at).toLocaleTimeString()}.` : "Live from your store's records."}
      />
      <QueryState
        status={status}
        onRetry={() => void q.refetch()}
        errorTitle="The Command Center could not be loaded."
        errorDetail="Nothing is shown rather than numbers that might be wrong."
        emptyTitle="Choose a store to see its Command Center."
      >
        {s && (
          <div className="grid gap-6">
            <MetricStrip label="Inventory and get ready" boxed metrics={[
              tile("Inventory", s.kpis.inventory, "/inventory", "published vehicles", false),
              tile("Get Ready", s.kpis.get_ready, "/ready-board", "in recon now", false),
              tile("Awaiting approval", s.kpis.awaiting_approval, "/ready-board", "manager decisions"),
              tile("Safety pending", s.kpis.safety_pending, "/ready-board", "delivery blocked by safety"),
            ]} />
            <MetricStrip label="Detail, consent and delivery" boxed metrics={[
              tile("Detail pending", s.kpis.detail_pending, "/ready-board", "waiting on or in detail"),
              tile("Installation proof", s.kpis.installation_proof, "/ready-board", "installed items without verified proof"),
              tile("Consent pending", s.kpis.consent_pending, "/deals", "out for customer signature"),
              tile("Delivery ready", s.kpis.delivery_ready, "/deals", "signed, cleared, not delivered", false),
            ]} />

            <section aria-labelledby="cc-exceptions">
              <h2 id="cc-exceptions" className="mb-3 text-[18px] font-semibold text-adm-ink">Exceptions</h2>
              <div className="grid gap-4 lg:grid-cols-2">
                {EXCEPTIONS.map((ex) => {
                  const items = s.exceptions[ex.key];
                  return (
                    <Panel key={ex.key} title={ex.title} titleSize="sm" inset="sm"
                      action={items === null ? <StatusText tone="neutral">Not your department</StatusText>
                        : <StatusText tone={items.length ? "danger" : "success"}>{items.length ? `${items.length} open` : "Clear"}</StatusText>}>
                      {items === null ? (
                        <p className="text-[13px] text-adm-muted">Handled by {ex.owner}.</p>
                      ) : items.length === 0 ? (
                        <p className="text-[13px] text-adm-muted">Nothing open. Owner: {ex.owner}.</p>
                      ) : (
                        <ul className="divide-y divide-adm-border">
                          {items.slice(0, 8).map((e, i) => {
                            const href = ex.href(e);
                            return (
                              <li key={`${ex.key}-${i}`} className="flex items-start justify-between gap-3 py-2 text-[14px] leading-[20px]">
                                <span className="min-w-0">
                                  {e.vin && <span className="font-mono text-[13px] text-adm-ink">{e.vin} </span>}
                                  <span className="text-adm-muted">{e.detail}</span>
                                </span>
                                {href && <Link to={href} className="shrink-0 font-semibold text-adm-primary hover:underline">Open</Link>}
                              </li>
                            );
                          })}
                          {items.length > 8 && <li className="py-2 text-[13px] text-adm-muted">{items.length - 8} more</li>}
                        </ul>
                      )}
                    </Panel>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby="cc-queues">
              <h2 id="cc-queues" className="mb-3 text-[18px] font-semibold text-adm-ink">Department queues</h2>
              {s.queues.length === 0 ? (
                <p className="text-[14px] text-adm-muted">No vehicles are waiting on your departments.</p>
              ) : (
                <div className="grid gap-4">
                  {QUEUE_ORDER.filter((d) => s.queues.some((x) => x.department === d)).map((dept) => {
                    const rows = s.queues.filter((x) => x.department === dept);
                    return (
                      <Panel key={dept} title={`${DEPARTMENT_LABEL[dept] || dept} (${rows.length})`} titleSize="sm" inset="sm" flush>
                        <div className="px-4 pb-4">
                          <WorkTable caption={`${DEPARTMENT_LABEL[dept] || dept} queue, oldest first`} minWidth={640}>
                            <thead><tr><Th>VIN</Th><Th>Stage</Th><Th>Next action</Th><Th>Waiting</Th><Th><span className="sr-only">Open</span></Th></tr></thead>
                            <tbody>
                              {rows.map((r) => (
                                <tr key={r.vehicle_id}>
                                  <Td className="font-mono whitespace-nowrap">{r.vin}</Td>
                                  <Td>{isLifecycleState(r.state) ? STATE_LABEL[r.state] : r.state}</Td>
                                  <Td>{r.gate_reason || (isLifecycleState(r.state) ? STATE_NEXT_ACTION[r.state] : "")}</Td>
                                  <Td className="whitespace-nowrap tabular-nums"><StatusText tone={r.age_hours >= 72 ? "danger" : r.age_hours >= 24 ? "warning" : "neutral"}>{age(r.age_hours)}</StatusText></Td>
                                  <Td><Link to={`/vin-command/${r.vehicle_id}`} className="font-semibold text-adm-primary hover:underline">Open</Link></Td>
                                </tr>
                              ))}
                            </tbody>
                          </WorkTable>
                        </div>
                      </Panel>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </QueryState>
    </PageBody>
  );
}
