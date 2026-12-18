import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { useAuth } from "@/contexts/AuthContext";
import { realTenantId } from "@/lib/tenant/realTenantId";
import { loadScopedInventory, scopeFailureOf } from "@/lib/inventoryScope/primaryInventory";
import { transitionDocument, type DocumentStatus, type GeneratedDocument } from "@/lib/stickerStudio/documentWorkflow";
import { openPacketPrintSheet, safeDocumentUrl, type PacketPrintHandle } from "@/lib/commandCenter/packetPrintSheet";
import { buildLotRow, type AddendumDocRow, type ListingRow, type LotRow, type ProofRow } from "@/lib/lifecycle/lotAddendumRows";
import { batchJobKey, staleRows, type BatchCandidate } from "@/lib/lifecycle/lotAddendums";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = () => supabase as any;
const CHUNK = 200;
export const EVT_LOT_BATCH_PRINTED = "lot_addendum_batch_printed";

async function chunked<T>(keys: string[], run: (part: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[] | null> {
  const out: T[] = [];
  for (let i = 0; i < keys.length; i += CHUNK) {
    const res = await run(keys.slice(i, i + CHUNK));
    if (res.error) return null;
    out.push(...(((res.data as T[] | null) || [])));
  }
  return out;
}

export interface LotAddendumsState {
  rows: LotRow[] | null;
  rooftopId: string | null;
  rooftopName: string;
  loading: boolean;
  error: { title: string; detail: string } | null;
  reload(): Promise<void>;
}

export function useLotAddendums(): LotAddendumsState {
  const { tenant } = useTenant();
  const tenantId = realTenantId(tenant);
  const [rows, setRows] = useState<LotRow[] | null>(null);
  const [rooftopId, setRooftopId] = useState<string | null>(null);
  const [rooftopName, setRooftopName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LotAddendumsState["error"]>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!tenantId) { setLoading(false); return; }
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    let listings: ListingRow[];
    let roofId: string;
    let roofName: string;
    try {
      const scoped = await loadScopedInventory<ListingRow & { id: string }>({
        tenantId,
        includeArchived: false,
        columnSets: ["id,vin,ymm,trim,condition,exterior_color", "id,vin,ymm,trim,condition", "id,vin,ymm,condition"],
      });
      listings = scoped.primaryRows.filter((r) => !!r.vin);
      roofId = scoped.registry.primary?.id ?? tenantId;
      roofName = scoped.registry.primary?.display_name || tenant?.name || "";
    } catch (e) {
      if (mine !== seq.current) return;
      const f = scopeFailureOf(e);
      setRows(null);
      setError({ title: f.title, detail: f.detail });
      setLoading(false);
      return;
    }
    const vins = [...new Set(listings.map((l) => l.vin))];
    const ids = listings.map((l) => l.id);
    const [files, docs, proofs, instances, flags] = await Promise.all([
      chunked<{ vin: string; stock_number: string | null }>(vins, (p) => sb().from("vehicle_files").select("vin, stock_number").eq("tenant_id", tenantId).in("vin", p)),
      chunked<AddendumDocRow>(ids, (p) => sb().from("generated_documents")
        .select("id, vehicle_id, document_type, document_status, version, pdf_url, png_url, online_url, printed_at, print_count")
        .eq("tenant_id", tenantId).in("vehicle_id", p)),
      chunked<ProofRow>(vins, (p) => sb().from("install_proofs").select("vehicle_vin, verified_at, vehicle_instance_id").eq("tenant_id", tenantId).in("vehicle_vin", p)),
      chunked<{ id: string; vin: string }>(vins, (p) => sb().from("vehicle_instances").select("id, vin").eq("tenant_id", tenantId).eq("status", "active").in("vin", p)),
      chunked<{ vehicle_id: string }>(ids, (p) => sb().from("stale_document_flags").select("vehicle_id").eq("tenant_id", tenantId).eq("status", "open").in("vehicle_id", p)),
    ]);
    if (mine !== seq.current) return;
    const group = <T,>(list: T[] | null, key: (t: T) => string) => {
      if (!list) return null;
      const m = new Map<string, T[]>();
      for (const t of list) { const k = key(t); m.set(k, [...(m.get(k) || []), t]); }
      return m;
    };
    const facts = {
      stockByVin: new Map((files || []).filter((f) => f.stock_number).map((f) => [f.vin, String(f.stock_number)])),
      docsByVehicle: group(docs, (d) => d.vehicle_id) ?? new Map<string, AddendumDocRow[]>(),
      proofsByVin: group(proofs, (p) => p.vehicle_vin),
      activeInstanceByVin: instances ? new Map(instances.map((i) => [i.vin, i.id])) : null,
      priceReview: flags ? new Set(flags.map((f) => f.vehicle_id)) : null,
      rooftopId: roofId,
    };
    // An unreadable document ledger cannot say ready or printed for anyone.
    setRows(listings.map((l) => {
      const r = buildLotRow(l, facts);
      return docs ? r : { ...r, candidate: { ...r.candidate, status: "unknown" as const } };
    }));
    setRooftopId(roofId);
    setRooftopName(roofName);
    setLoading(false);
  }, [tenantId, tenant?.name]);

  useEffect(() => { void reload(); }, [reload]);
  return { rows, rooftopId, rooftopName, loading, error, reload };
}

export interface BatchPrintResult {
  ok: boolean;
  message: string;
  /** Documents whose confirmed print was recorded. */
  recorded: string[];
  /** Released documents still to print: canceled, unconfirmed, stale or failed. */
  remaining: string[];
}

/**
 * One preview and one print action for the released subset. Nothing is marked
 * printed when the sheet opens; the sheet's own confirmation, then the
 * operator's per-label confirmation, decide which versions are recorded.
 */
export function useLotBatchPrint() {
  const { tenant } = useTenant();
  const { user } = useAuth();
  const tenantId = realTenantId(tenant);
  const busy = useRef(false);
  const handleRef = useRef<PacketPrintHandle | null>(null);

  const openSheet = useCallback(async (release: (BatchCandidate & { title: string; stock: string; vin: string })[]) => {
    if (!tenantId) return { ok: false as const, error: "No dealership in context." };
    if (busy.current) return { ok: false as const, error: "A batch is already printing." };
    const sheet = typeof window !== "undefined" ? window.open("", "_blank") : null;
    busy.current = true;
    const ids = release.map((r) => r.documentId).filter((x): x is string => !!x);
    const { data, error } = await sb().from("generated_documents")
      .select("id, tenant_id, vehicle_id, template_id, document_type, document_status, version, pdf_url, png_url, online_url, print_count, printed_at")
      .eq("tenant_id", tenantId).in("id", ids);
    if (error) {
      busy.current = false;
      try { sheet?.close(); } catch { /* closed */ }
      return { ok: false as const, error: "Could not re-read the addendums, so nothing was printed." };
    }
    const fresh = new Map(((data as Record<string, unknown>[]) || []).map((d) => [String(d.id), d]));
    const stale = staleRows(
      release.map((r) => ({ vehicleInstanceId: r.vehicleInstanceId, documentId: r.documentId as string, version: r.documentVersion as number })),
      Object.fromEntries(ids.map((id) => [id, fresh.has(id) ? Number(fresh.get(id)?.version ?? NaN) : null])),
    );
    const staleIds = new Set(stale.map((s) => s.documentId));
    const printable = release.filter((r) => r.documentId && !staleIds.has(r.documentId) && fresh.get(r.documentId)?.document_status !== "printed");
    const docs = printable.map((r) => {
      const d = fresh.get(r.documentId as string) as Record<string, unknown>;
      return {
        id: String(d.id),
        label: `${r.stock} · ${r.title}`,
        version: `v${d.version ?? 1}`,
        url: safeDocumentUrl(String(d.pdf_url || "")) || safeDocumentUrl(String(d.png_url || "")) || "",
      };
    });
    const opened = openPacketPrintSheet(sheet, { ymm: `${docs.length} lot addendums`, vin: "", stockNumber: null }, docs);
    if (!opened.ok) {
      busy.current = false;
      return { ok: false as const, error: "The print sheet could not be opened, so nothing was marked printed. Allow pop-ups, then try again." };
    }
    handleRef.current = opened.handle;
    const outcome = await opened.handle.printed;
    return {
      ok: true as const,
      outcome,
      onSheet: opened.handle.documents.map((d) => d.id),
      stale: [...staleIds],
      fresh,
      jobKey: batchJobKey(release[0]?.rooftopId ?? "", printable.map((r) => ({ vehicleInstanceId: r.vehicleInstanceId, documentId: r.documentId as string, version: r.documentVersion as number }))),
    };
  }, [tenantId]);

  /** Records the labels the operator confirmed came out; everything else stays retryable. */
  const recordConfirmed = useCallback(async (
    confirmedIds: string[],
    onSheet: string[],
    fresh: Map<string, Record<string, unknown>>,
    jobKey: string,
    rooftopId: string,
  ): Promise<BatchPrintResult> => {
    const recorded: string[] = [];
    const failed: string[] = [];
    try {
      for (const id of confirmedIds) {
        const d = fresh.get(id);
        if (!d || !onSheet.includes(id)) continue;
        const res = await transitionDocument({
          doc: d as unknown as GeneratedDocument,
          action: "mark_printed",
          actorId: user?.id ?? null,
          reason: "lot_addendum_batch",
          expectedStatus: String(d.document_status) as DocumentStatus,
        });
        if (res.ok) recorded.push(id); else failed.push(id);
      }
      if (recorded.length) {
        const rows = recorded.map((id) => {
          const d = fresh.get(id) as Record<string, unknown>;
          return {
            tenant_id: tenantId, vehicle_id: d.vehicle_id, event_type: EVT_LOT_BATCH_PRINTED,
            occurred_at: new Date().toISOString(), actor_id: user?.id ?? null, source: "lot-addendums",
            metadata: { job_key: jobKey, rooftop_id: rooftopId, document_id: id, version: d.version ?? null },
          };
        });
        await sb().from("document_lifecycle_events").insert(rows);
      }
    } finally {
      busy.current = false;
    }
    const remaining = onSheet.filter((id) => !recorded.includes(id));
    handleRef.current?.acknowledge({ ok: failed.length === 0, detail: `${recorded.length} of ${onSheet.length} labels recorded as printed.` });
    handleRef.current = null;
    return {
      ok: failed.length === 0,
      recorded,
      remaining,
      message: failed.length
        ? `${recorded.length} recorded. ${failed.length} could not be recorded and stay in the queue.`
        : remaining.length
          ? `${recorded.length} recorded as printed. ${remaining.length} stay ready to retry.`
          : `${recorded.length} recorded as printed.`,
    };
  }, [tenantId, user?.id]);

  const abandon = useCallback(() => {
    handleRef.current?.acknowledge({ ok: false, detail: "Nothing was recorded as printed." });
    handleRef.current = null;
    busy.current = false;
  }, []);

  return { openSheet, recordConfirmed, abandon };
}
