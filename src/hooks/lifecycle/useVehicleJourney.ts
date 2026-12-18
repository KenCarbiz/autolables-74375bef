import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { reviewStateOf } from "@/lib/lifecycle/installReview";
import { useTenant } from "@/contexts/TenantContext";
import { realTenantId } from "@/lib/tenant/realTenantId";
import { loadScopedInventory, scopeFailureOf } from "@/lib/inventoryScope/primaryInventory";
import {
  failedRead,
  okRead,
  type DealFact,
  type JourneyFacts,
  type ListingFact,
  type Read,
} from "@/lib/lifecycle/readModels/journeyFacts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = () => supabase as any;
const DEFAULT_TZ = "America/New_York";

type Res = { data: unknown; error: unknown };
type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

async function read<T>(q: PromiseLike<Res>, map: (data: unknown) => T): Promise<Read<T>> {
  try {
    const res = await q;
    return res.error ? failedRead : okRead(map(res.data));
  } catch {
    return failedRead;
  }
}

const rows = (d: unknown): Row[] => (Array.isArray(d) ? (d as Row[]) : []);
const one = (d: unknown): Row | null => (Array.isArray(d) ? ((d[0] as Row) ?? null) : ((d as Row) ?? null));

export type JourneyLoadState =
  | { status: "loading" }
  | { status: "no_tenant" }
  | { status: "not_found" }
  | { status: "failed"; title: string; detail: string }
  | { status: "ready"; facts: JourneyFacts };

/**
 * Every fact a lifecycle screen shows, read from the existing tables for one
 * vehicle of the authorized primary rooftop. Reads only: nothing here writes.
 * Each source is its own Read so one failure shows as unknown, never as done.
 * Deal data is never requested for a viewer without deal access.
 */
export function useVehicleJourney(vehicleId: string | undefined, opts: { canViewDeals: boolean }): JourneyLoadState & { reload(): void } {
  const { tenant } = useTenant();
  const tenantId = realTenantId(tenant);
  const [state, setState] = useState<JourneyLoadState>({ status: "loading" });
  const seq = useRef(0);
  const { canViewDeals } = opts;

  const load = useCallback(async () => {
    if (!tenantId) { setState({ status: "no_tenant" }); return; }
    if (!vehicleId) { setState({ status: "not_found" }); return; }
    const mine = ++seq.current;
    setState({ status: "loading" });

    let listing: ListingFact | null = null;
    let rooftopName = "";
    try {
      const scoped = await loadScopedInventory<Row & { id: string; tenant_id: string | null; owning_store_id: string | null; mc_dealer_id: string | null }>({
        tenantId,
        includeArchived: false,
        columnSets: ["id,vin,ymm,trim,condition,created_at,published_at,status", "id,vin,ymm,trim,condition,created_at", "id,vin,ymm,condition"],
      });
      const r = scoped.primaryRows.find((x) => x.id === vehicleId);
      rooftopName = scoped.registry.primary?.display_name || tenant?.name || "";
      if (r && str(r.vin)) {
        listing = {
          id: r.id, vin: String(r.vin).toUpperCase(), ymm: str(r.ymm), trim: str(r.trim), condition: str(r.condition),
          stock: null, createdAt: str(r.created_at), publishedAt: str(r.published_at), status: str(r.status),
        };
      }
    } catch (e) {
      if (mine !== seq.current) return;
      const f = scopeFailureOf(e);
      setState({ status: "failed", title: f.title, detail: f.detail });
      return;
    }
    if (mine !== seq.current) return;
    // Not in this rooftop's active inventory: another rooftop's id reads the same as a missing one.
    if (!listing) { setState({ status: "not_found" }); return; }
    const vin = listing.vin;

    const [stock, lifecycle, instance, policy, target] = await Promise.all([
      read(sb().from("vehicle_files").select("stock_number").eq("tenant_id", tenantId).eq("vin", vin).limit(1), (d) => str(one(d)?.stock_number)),
      read(sb().from("vehicle_lifecycle").select("state, state_changed_at, authorized_at, gate_reason, retail_ready_at").eq("tenant_id", tenantId).eq("vehicle_id", listing.id).limit(1), (d) => {
        const r = one(d);
        return r ? { state: String(r.state), stateChangedAt: str(r.state_changed_at), authorizedAt: str(r.authorized_at), gateReason: str(r.gate_reason), retailReadyAt: str(r.retail_ready_at) } : null;
      }),
      read(sb().from("vehicle_instances").select("id, acquired_at, opened_reason, created_at").eq("tenant_id", tenantId).eq("vin", vin).eq("status", "active").order("created_at", { ascending: false }).limit(1), (d) => {
        const r = one(d);
        return r ? { id: String(r.id), acquiredAt: str(r.acquired_at), openedReason: str(r.opened_reason), createdAt: str(r.created_at) } : null;
      }),
      read(sb().from("get_ready_policies").select("timezone").eq("tenant_id", tenantId).limit(1), (d) => str(one(d)?.timezone)),
      read(sb().from("get_ready_records").select("delivery_target").eq("tenant_id", tenantId).eq("vin", vin).limit(1), (d) => str(one(d)?.delivery_target)),
    ]);
    if (mine !== seq.current) return;
    const inst = instance.ok ? instance.value : null;
    const since = inst?.acquiredAt ?? inst?.createdAt ?? null;

    const [ingest, tasks, proofs, documents, replacement, clearance, dispatches] = await Promise.all([
      read(sb().from("vehicle_ingest_ledger").select("step, status, first_run_at, last_run_at, reason").eq("tenant_id", tenantId).eq("vin", vin), (d) =>
        rows(d).map((r) => ({ step: String(r.step), status: String(r.status), firstRunAt: str(r.first_run_at), lastRunAt: str(r.last_run_at), reason: str(r.reason) }))),
      inst
        ? read(sb().from("get_ready_tasks").select("id, department, vehicle_instance_id, created_at, started_at, completed_at, due_at, superseded_at, waiting_on").eq("tenant_id", tenantId).eq("vehicle_instance_id", inst.id), (d) =>
          rows(d).map((r) => ({ id: String(r.id), department: String(r.department), vehicleInstanceId: str(r.vehicle_instance_id), createdAt: str(r.created_at), startedAt: str(r.started_at), completedAt: str(r.completed_at), dueAt: str(r.due_at), supersededAt: str(r.superseded_at), waitingOn: str(r.waiting_on) })))
        : Promise.resolve(okRead([])),
      read(sb().from("install_proofs").select("id, product_id, product_name, vehicle_instance_id, installed_at, verified_at, created_at, photo_path, installer_signature_type, is_verified, review_state, review_reason").eq("tenant_id", tenantId).eq("vehicle_vin", vin).order("created_at", { ascending: true }), (d) =>
        rows(d).map((r) => ({
          id: String(r.id), productId: str(r.product_id), productName: str(r.product_name) ?? "Unnamed product", vehicleInstanceId: str(r.vehicle_instance_id),
          installedAt: str(r.installed_at), verifiedAt: str(r.verified_at), createdAt: str(r.created_at),
          hasPhoto: !!str(r.photo_path), hasSignature: !!str(r.installer_signature_type) || r.is_verified === true,
          reviewState: reviewStateOf(r.review_state), reviewReason: str(r.review_reason),
        }))),
      read(sb().from("generated_documents").select("id, document_type, document_status, version, printed_at").eq("tenant_id", tenantId).eq("vehicle_id", listing.id), (d) =>
        rows(d).map((r) => ({ id: String(r.id), type: str(r.document_type), status: str(r.document_status), version: typeof r.version === "number" ? r.version : null, printedAt: str(r.printed_at) }))),
      inst
        ? read(sb().from("lot_label_replacement_tasks").select("id, vehicle_instance_id, reason, target_version, opened_at, print_confirmed_at, replaced_at").eq("tenant_id", tenantId).eq("vehicle_instance_id", inst.id).order("opened_at", { ascending: false }).limit(1), (d) => {
          const r = one(d);
          return r ? { id: String(r.id), vehicleInstanceId: String(r.vehicle_instance_id), reason: String(r.reason), targetVersion: Number(r.target_version), openedAt: String(r.opened_at), printConfirmedAt: str(r.print_confirmed_at), replacedAt: str(r.replaced_at) } : null;
        })
        : Promise.resolve(instance.ok ? okRead(null) : failedRead),
      read(sb().from("vehicle_delivery_clearance").select("state, reason_codes, computed_at, vehicle_instance_id").eq("tenant_id", tenantId).eq("vin", vin).limit(1), (d) => {
        const r = one(d);
        return r ? { state: String(r.state), reasonCodes: Array.isArray(r.reason_codes) ? (r.reason_codes as string[]) : [], computedAt: str(r.computed_at), vehicleInstanceId: str(r.vehicle_instance_id) } : null;
      }),
      read(sb().from("audit_log").select("action, details, created_at").in("action", ["getready_dispatched", "getready_dispatch_failed"]).eq("entity_type", "vehicle").eq("entity_id", vin).eq("store_id", tenantId).order("created_at", { ascending: true }), (d) =>
        rows(d)
          .filter((r) => !since || String(r.created_at) >= since)
          .map((r) => ({ dept: String((r.details as Row | null)?.dept ?? "unknown"), at: String(r.created_at), failed: r.action === "getready_dispatch_failed" }))),
    ]);
    const holds = tasks.ok && tasks.value.length
      ? await read(sb().from("get_ready_holds").select("task_id, placed_at, released_at, reason").eq("tenant_id", tenantId).in("task_id", tasks.value.map((t) => t.id)), (d) =>
        rows(d).map((r) => ({ taskId: String(r.task_id), placedAt: String(r.placed_at), releasedAt: str(r.released_at), reason: str(r.reason) })))
      : tasks.ok ? okRead([]) : failedRead;

    let deal: JourneyFacts["deal"] = "not_permitted";
    if (canViewDeals) deal = await loadDeal(tenantId, vin, inst?.id ?? null);
    if (mine !== seq.current) return;

    setState({
      status: "ready",
      facts: {
        now: new Date().toISOString(),
        timeZone: (policy.ok && policy.value) || DEFAULT_TZ,
        rooftopName,
        listing: { ...listing, stock: stock.ok ? stock.value : null },
        lifecycle, instance, ingest, tasks, holds, dispatches, proofs, documents, replacement, clearance, deal,
        deliveryTarget: target,
      },
    });
  }, [tenantId, vehicleId, canViewDeals, tenant?.name]);

  useEffect(() => { void load(); }, [load]);
  return { ...state, reload: () => void load() };
}

/** Deal facts without customer identity: status, versions and times only. */
async function loadDeal(tenantId: string, vin: string, instanceId: string | null): Promise<Read<DealFact | null>> {
  let q = sb().from("addendums").select("id, status, created_at, price_verified, delivered_at, vehicle_instance_id").eq("tenant_id", tenantId).eq("vehicle_vin", vin);
  if (instanceId) q = q.eq("vehicle_instance_id", instanceId);
  const add = await read(q.order("created_at", { ascending: false }).limit(1), (d) => one(d));
  if (!add.ok) return failedRead;
  const a = add.value;
  if (!a) return okRead(null);
  const id = String(a.id);
  const [versions, signings] = await Promise.all([
    read(sb().from("deal_versions").select("id, version_no").eq("tenant_id", tenantId).eq("addendum_id", id), rows),
    read(sb().from("addendum_signings").select("deal_version_id, signed_at, signer_type").eq("tenant_id", tenantId).eq("addendum_id", id).order("signed_at", { ascending: false }), rows),
  ]);
  if (!versions.ok || !signings.ok) return failedRead;
  const versionOf = new Map(versions.value.map((v) => [String(v.id), Number(v.version_no)]));
  const current = versions.value.length ? Math.max(...versions.value.map((v) => Number(v.version_no))) : null;
  const customer = signings.value.find((s) => String(s.signer_type ?? "customer") === "customer" && s.deal_version_id);
  return okRead({
    id,
    status: str(a.status),
    createdAt: str(a.created_at),
    priceVerified: typeof a.price_verified === "boolean" ? a.price_verified : null,
    deliveredAt: str(a.delivered_at),
    currentDealVersion: current,
    signedDealVersion: customer ? versionOf.get(String(customer.deal_version_id)) ?? null : null,
    signedAt: customer ? str(customer.signed_at) : null,
  });
}
