import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isExecutedSignoff, isFailedInspection } from "@/lib/commandCenter/inspectionState";
import { CheckCircle2, Circle, ShieldCheck, Wrench, Sparkles, ImageIcon, Building2, ClipboardCheck } from "lucide-react";

// ──────────────────────────────────────────────────────────────────────
// DeliverySignoffs — the human sign-offs a vehicle needs before delivery,
// condition-aware (new vs used). Read-only status surface over the existing
// sign-off tables; completion happens via the service/prep QR flows.
//   • Service inspection sign-off  — PDI (new) / safety K-208 (used)
//   • Open recall review           — recall_service_tasks resolved
//   • Prep & install sign-off + photo — prep_sign_offs (foreman + install_photos)
//   • Accessory / equipment install proofs — install_proofs (third-party + photo)
//   • Detail entry                 — detail_signoffs (condition-labeled)
// ──────────────────────────────────────────────────────────────────────

interface Props {
  vin: string | null;
  tenantId: string | null;
  condition: string | null;
}

interface Row {
  key: string;
  title: string;
  sub: string;
  icon: React.ElementType;
  done: boolean;
  photos?: number;
}

export type EvidenceScope = { enforced: boolean; instanceId: string | null };

export const currentEpisodeOnly = <T,>(rows: T[] | null, scope: EvidenceScope): T[] => {
  const list = rows || [];
  if (!scope.enforced) return list;
  return list.filter((r) => {
    const id = (r as { vehicle_instance_id?: string | null }).vehicle_instance_id;
    return !!id && id === scope.instanceId;
  });
};

const loadEvidenceScope = async (tenantId: string, vin: string): Promise<EvidenceScope> => {
  const sb = supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };
  const rpc = (fn: string, args: Record<string, unknown>) => sb.rpc(fn, args);
  const enforced = await rpc("vehicle_instance_isolation_enforced", { p_tenant: tenantId });
  if (enforced.error || enforced.data !== true) return { enforced: false, instanceId: null };
  const inst = await rpc("active_vehicle_instance", { p_tenant: tenantId, p_vin: vin });
  return { enforced: true, instanceId: inst.error ? null : ((inst.data as string | null) ?? null) };
};

export const DeliverySignoffs = ({ vin, tenantId, condition }: Props) => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const isNew = String(condition || "").toLowerCase() === "new";

  const load = useCallback(async () => {
    const v = (vin || "").toUpperCase();
    if (!v || !tenantId) return;
    // deno-lint-ignore no-explicit-any
    const sb = supabase as unknown as { from: (t: string) => any };
    const [inspAll, prepAll, detailAll, installsAll, recall, scope] = await Promise.all([
      sb.from("safety_inspections").select("*").eq("vin", v).eq("tenant_id", tenantId),
      sb.from("prep_sign_offs").select("*").eq("vin", v).eq("tenant_id", tenantId),
      sb.from("detail_signoffs").select("*").eq("vin", v).eq("tenant_id", tenantId),
      sb.from("install_proofs").select("*").eq("vehicle_vin", v).eq("tenant_id", tenantId),
      sb.from("recall_service_tasks").select("status").eq("vin", v).eq("tenant_id", tenantId),
      loadEvidenceScope(tenantId, v),
    ]);
    // Once the dealer enforces inventory-instance isolation, a reacquired
    // car's previous custody episode is history, not a completed sign-off.
    const current = (r: { data: unknown[] | null }) => ({ data: currentEpisodeOnly(r.data, scope) });
    const insp = current(inspAll), prep = current(prepAll), detail = current(detailAll), installs = current(installsAll);

    const inspRows = (insp.data || []) as { status: string; result: string | null; signed_at: string | null; documents: unknown[] | null }[];
    // Newest signed row through the ONE executed predicate — a signed FAIL is
    // an open failure, not a completed sign-off.
    const newestSigned = inspRows
      .filter((r) => r.status === "signed")
      .sort((a, b) => String(b.signed_at || "").localeCompare(String(a.signed_at || "")))[0];
    const inspSigned = isExecutedSignoff(newestSigned ? { status: "signed", result: newestSigned.result } : null)
      ? newestSigned
      : undefined;
    const inspFailed = !inspSigned && isFailedInspection(newestSigned ? { status: "signed", result: newestSigned.result } : null);
    const prepRows = (prep.data || []) as { listing_unlocked: boolean; foreman_name: string | null; install_photos: unknown[] | null }[];
    const prepDone = prepRows.find((r) => r.listing_unlocked);
    const detailRows = (detail.data || []) as { status: string; is_third_party: boolean; provider_company: string | null; performer_role: string | null; photos: unknown[] | null }[];
    const detailSignedRows = detailRows.filter((r) => r.status === "signed");
    const detailSigned = detailSignedRows[0];
    const ROLE_LABEL: Record<string, string> = { detail: "Detail", service: "Service", parts: "Parts", recon: "Recon", outside: "Outside vendor" };
    const detailParties = Array.from(new Set(detailSignedRows.map((r) =>
      (r.is_third_party && r.provider_company) ? r.provider_company : (ROLE_LABEL[r.performer_role || ""] || "Detail"))));
    const detailPhotoCount = detailSignedRows.reduce((n, r) => n + (r.photos || []).length, 0);
    const installRows = (installs.data || []) as { product_name: string; installer_company: string | null; photo_path: string | null; is_verified: boolean | null }[];
    const recallRows = (recall.data || []) as { status: string }[];
    const openRecall = recallRows.some((r) => r.status === "open_review");

    const prepPhotos = (prepDone?.install_photos || []).length;
    const installPhotos = installRows.filter((r) => r.photo_path).length;
    const installVerified = installRows.filter((r) => r.is_verified).length;

    setRows([
      {
        key: "inspection",
        title: isNew ? "Pre-delivery inspection (PDI) sign-off" : "Safety inspection sign-off (K-208)",
        sub: inspSigned ? "Service department signed off" : inspFailed ? "Failed — repairs and re-inspection required" : "Awaiting service sign-off",
        icon: ClipboardCheck,
        done: !!inspSigned,
        photos: ((inspSigned?.documents as unknown[]) || []).length || undefined,
      },
      {
        key: "recall",
        title: "Open recall review",
        sub: recallRows.length === 0 ? "No open recall on file" : openRecall ? "Service review required" : "Reviewed by service",
        icon: ShieldCheck,
        done: !openRecall,
      },
      {
        key: "prep",
        title: "Prep & install sign-off + photo",
        sub: prepDone ? `Signed by ${prepDone.foreman_name || "prep"}${prepPhotos ? ` · ${prepPhotos} photo${prepPhotos === 1 ? "" : "s"}` : " · add a completion photo"}` : "Prep has not signed off",
        icon: Wrench,
        done: !!prepDone,
        photos: prepPhotos || undefined,
      },
      {
        key: "installs",
        title: "Accessory / equipment install proofs",
        sub: installRows.length
          ? `${installRows.length} installed${installPhotos ? ` · ${installPhotos} with photo` : ""}${installRows.some((r) => r.installer_company) ? " · incl. third-party" : ""}`
          : "No installed-equipment proofs yet",
        icon: Building2,
        done: installRows.length > 0 && installVerified === installRows.length,
        photos: installPhotos || undefined,
      },
      {
        key: "detail",
        title: isNew ? "Detail & install — ready for new-car inventory" : "Detail & install — used-car inventory",
        sub: detailSignedRows.length
          ? `${detailSignedRows.length} sign-off${detailSignedRows.length === 1 ? "" : "s"} · ${detailParties.join(", ")}${detailPhotoCount ? ` · ${detailPhotoCount} photo${detailPhotoCount === 1 ? "" : "s"}` : ""}`
          : "No detail / install sign-off yet",
        icon: Sparkles,
        done: detailSignedRows.length > 0,
        photos: detailPhotoCount || undefined,
      },
    ]);
  }, [vin, tenantId, isNew]);

  useEffect(() => { load(); }, [load]);

  if (!rows) return null;
  const done = rows.filter((r) => r.done).length;

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm p-4 sm:p-5">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">Pre-Delivery Sign-Offs</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Service, prep, install, and detail sign-offs required before {isNew ? "new-car" : "used-car"} delivery.</p>
        </div>
        <span className={`text-[11px] font-semibold px-2 py-1 rounded-full ${done === rows.length ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{done}/{rows.length} complete</span>
      </div>
      <div className="divide-y divide-border/60">
        {rows.map((r) => {
          const Icon = r.icon;
          return (
            <div key={r.key} className="flex items-center gap-3 py-2.5">
              <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${r.done ? "bg-emerald-50 text-emerald-600" : "bg-muted text-muted-foreground"}`}><Icon className="w-4 h-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-foreground truncate">{r.title}</p>
                <p className="text-[11px] text-muted-foreground truncate">{r.sub}</p>
              </div>
              {r.photos ? <span className="text-[10px] text-muted-foreground inline-flex items-center gap-0.5 shrink-0"><ImageIcon className="w-3 h-3" />{r.photos}</span> : null}
              {r.done ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <Circle className="w-4 h-4 text-muted-foreground/50 shrink-0" />}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default DeliverySignoffs;
