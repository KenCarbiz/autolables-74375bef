import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import {
  ArrowLeft, Car, ChevronRight, Copy, ExternalLink, Globe, MoreHorizontal, Pencil,
} from "lucide-react";
import { useAutospyCapabilities } from "@/hooks/useAutospyCapabilities";
import { PageBody, LocalTabs, Button, LinkButton, HeroStatusTag, EmptyState, SkeletonBlock, type LocalTab } from "@/components/product";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FactStrip } from "@/components/detail/parts";
import { IdentityStrip, lifecycleFacts } from "@/components/vehicleFile/SubPageHeader";
import { useRecallTask } from "@/hooks/useRecallTask";
import VehicleHistoryFacts from "@/components/vehicle/VehicleHistoryFacts";
import { listingGallery } from "@/lib/photos";
import { vehicleStockNumber } from "@/lib/vehicleStockNumber";
import { useVehicleLifecycle } from "@/components/vehicleFile/lifecycle";
import { deriveStatusFacts, recallFact, type StatusFact } from "@/components/vehicleFile/statusFacts";
import HistoryTab from "@/components/vehicleFile/HistoryTab";
import OverviewTab from "@/components/vehicleFile/OverviewTab";
import DocumentsTab from "@/components/vehicleFile/DocumentsTab";
import GetReadyTab from "@/components/vehicleFile/GetReadyTab";
import CustomerTab from "@/components/vehicleFile/CustomerTab";
import ComplianceTab from "@/components/vehicleFile/ComplianceTab";
import { useComplianceFacts } from "@/components/vehicleFile/useComplianceFacts";
import { buildComplianceBlockers } from "@/components/vehicleFile/complianceBlockers";
import EditVehicleSheet from "@/components/vehicleFile/EditVehicleSheet";
import {
  readinessSummary, resolveTab, type TabId, type VehicleRow,
} from "@/components/vehicleFile/types";

// ──────────────────────────────────────────────────────────────
// VehicleFile — /vehicle-file/:id
//
// The employee view of one vehicle, in six tabs:
//   Overview · Documents · Get Ready · Customer · Compliance · History
//
// The vehicle_listings row is the record; every child artifact refers to it
// by id. Lifecycle truth comes from the stored vehicle_lifecycle row, and
// readiness from the one readiness model in components/vehicleFile/types.
// ──────────────────────────────────────────────────────────────

const VehicleAutospyTab = lazy(() => import("@/components/autospy/VehicleAutospyTab").then((m) => ({ default: m.VehicleAutospyTab })));

const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "documents", label: "Documents" },
  { id: "getready", label: "Get Ready" },
  { id: "customer", label: "Customer" },
  { id: "compliance", label: "Compliance" },
  { id: "history", label: "History" },
];

const VehicleFile = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [vehicle, setVehicle] = useState<VehicleRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [requestedTab, setTab] = useState<TabId>(() => resolveTab(searchParams.get("tab")));
  // auto(SPY) tab: only on a new vehicle and only when the server grants
  // comparisons. A vehicle that stops being new loses the tab at once.
  const spyCaps = useAutospyCapabilities();
  const showSpy = vehicle?.condition === "new" && !!spyCaps?.canViewComparisons;
  const tab: TabId = requestedTab === "autospy" && !showSpy ? "overview" : requestedTab;
  const [imgIdx, setImgIdx] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [editing, setEditing] = useState(false);
  // Open-recall service task (auto-raised by a DB trigger on every recall pull).
  const recall = useRecallTask(vehicle?.vin, vehicle?.tenant_id);
  const lifecycle = useVehicleLifecycle(vehicle?.tenant_id, vehicle?.id, vehicle?.condition);
  // Read once for the whole file so the Overview card, the Compliance tab and
  // the identity strip count the same compliance blockers (L05).
  const complianceFacts = useComplianceFacts(vehicle);

  // Keep ?tab= in sync so deep links and refreshes land on the same tab. A
  // pre-consolidation tab name (deal, labels, addendum, scan, prep, sign,
  // evidence) still arrives from Inventory, Print Queue and the Command
  // Palette; resolveTab maps it onto the tab that now owns that work.
  useEffect(() => {
    const current = searchParams.get("tab");
    if (requestedTab === "autospy") return;
    if (tab === "overview" && current) {
      const next = new URLSearchParams(searchParams);
      next.delete("tab");
      setSearchParams(next, { replace: true });
    } else if (tab !== "overview" && current !== tab) {
      const next = new URLSearchParams(searchParams);
      next.set("tab", tab);
      setSearchParams(next, { replace: true });
    }
  }, [tab, requestedTab, searchParams, setSearchParams]);

  // …and the other direction, so a link pressed while the page is already open
  // still moves the tab. Guarded on the raw value actually changing, because
  // the effect above rewrites the same parameter.
  const lastRawTab = useRef<string | null>(searchParams.get("tab"));
  useEffect(() => {
    const raw = searchParams.get("tab");
    if (raw === lastRawTab.current) return;
    lastRawTab.current = raw;
    if (raw) setTab(resolveTab(raw));
  }, [searchParams]);

  const load = async () => {
    if (!id) return;
    setLoading(true);
    const { data, error } = await (supabase as any)
      .from("vehicle_listings")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    setVehicle(data as VehicleRow);
    setLoading(false);
    // vehicle_listings has no stock_number column — the DMS number lives on
    // vehicle_files, and the nightly crawler fills it there from the dealer's
    // own VDP for cars the feed didn't carry one for. Fetched separately so a
    // missing file row can never keep the page from rendering.
    try {
      const { data: file } = await (supabase as any)
        .from("vehicle_files")
        .select("stock_number")
        .eq("tenant_id", data.tenant_id)
        .eq("vin", data.vin)
        .maybeSingle();
      const filed = String(file?.stock_number || "").trim();
      if (filed) setVehicle((v) => (v && v.id === data.id ? { ...v, stock_number: filed } : v));
    } catch { /* the header falls back to whatever the listing carries */ }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  // The canonical passport URL is /v/{VIN} — the same address the window
  // sticker QR encodes — so a copied link always matches the printed code.
  const publicUrl = useMemo(
    () => (vehicle ? `${window.location.origin}/v/${(vehicle.vin || vehicle.slug || "").toUpperCase()}` : ""),
    [vehicle],
  );
  // The "open" address reads /v3/ (the same page) so the dealer sees the
  // version explicitly.
  const viewUrl = useMemo(
    () => (vehicle ? `${window.location.origin}/v3/${(vehicle.vin || vehicle.slug || "").toUpperCase()}` : ""),
    [vehicle],
  );

  if (loading) {
    return (
      <PageBody width="wide">
        <div role="status" aria-label="Loading vehicle" className="flex flex-col gap-3">
          <SkeletonBlock className="h-[132px] w-full" />
          <SkeletonBlock className="h-10 w-2/3" />
          <SkeletonBlock className="h-64 w-full" />
        </div>
      </PageBody>
    );
  }

  if (notFound || !vehicle) {
    return (
      <PageBody width="form">
        <EmptyState
          title="Vehicle not found"
          detail="This file may have been archived, or your tenant does not have access to it."
          action={<Button variant="primary" onClick={() => navigate("/inventory")}><ArrowLeft className="w-3.5 h-3.5" /> Back to inventory</Button>}
        />
      </PageBody>
    );
  }

  const ready = readinessSummary(vehicle, recall);
  const gallery = listingGallery(vehicle);
  const safeImg = gallery.length ? Math.min(imgIdx, gallery.length - 1) : 0;
  const stockNo = vehicleStockNumber(vehicle);
  const published = vehicle.status === "published";
  const facts = deriveStatusFacts({ vehicle, ready, lifecycle });
  const recallLine = recallFact(vehicle);

  const copyLink = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success("Shopper link copied");
    } catch {
      toast.error("Copy failed — select and copy manually");
    }
  };

  const copyVin = async () => {
    try {
      await navigator.clipboard.writeText(vehicle.vin);
      toast.success("VIN copied");
    } catch {
      toast.error("Copy failed — select and copy manually");
    }
  };

  const publish = async () => {
    // An open recall must be reviewed by service before publish.
    if (recall.blocking) {
      toast.error("Open Recall Review Required — service must record an outcome before publishing.");
      return;
    }
    setPublishing(true);
    try {
      const { error } = await (supabase as any)
        .from("vehicle_listings")
        .update({ status: "published", published_at: new Date().toISOString() })
        .eq("id", vehicle.id);
      if (!error) {
        await load();
        toast.success("Vehicle published to the shopper portal");
        return;
      }
      const msg = String(error.message || "");
      if (msg.includes("prep_gate_blocked")) {
        toast.error("Prep sign-off required — complete it on the Get Ready tab first.");
      } else if (msg.includes("recall_gate_blocked")) {
        toast.error("NHTSA recall check missing or stale — run the recall check on the Compliance tab.");
      } else {
        toast.error(msg || "Publish failed");
      }
    } finally {
      setPublishing(false);
    }
  };

  const summary: StatusFact[] = [facts.publication, facts.retail, recallLine];
  const blockers = buildComplianceBlockers({ vehicle, ready, cf: complianceFacts });
  const lc = lifecycleFacts(vehicle, lifecycle, blockers.rows.length);
  const subPage = tab === "documents" || tab === "getready" || tab === "compliance";
  const strip = (
    <IdentityStrip
      vehicle={vehicle}
      facts={[
        { label: "Owner", value: lc.owner },
        { label: "Days in inventory", value: String(lc.days) },
        { label: "Current state", value: lc.state },
        { label: "Next action", value: lc.nextAction },
      ]}
    />
  );

  const tabs: LocalTab[] = [...TABS, ...(showSpy ? [{ id: "autospy" as TabId, label: "auto(SPY)" }] : [])].map((t) => ({
    key: t.id,
    label: t.label,
    to: t.id === "overview" ? `/vehicle-file/${vehicle.id}` : `/vehicle-file/${vehicle.id}?tab=${t.id}`,
    active: tab === t.id,
  }));

  return (
    <PageBody width="wide" className="pb-24 lg:pb-8 gap-4">
      {!subPage && <section aria-label="Vehicle identity">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="sm:w-[184px] shrink-0">
            <div className="h-[120px] rounded-[4px] overflow-hidden bg-adm-workspace flex items-center justify-center">
              {gallery.length ? (
                <div className="relative w-full h-full">
                  <img src={gallery[safeImg]} alt={vehicle.ymm ? `${vehicle.ymm} photo ${safeImg + 1} of ${gallery.length}` : "Vehicle photo"} className="w-full h-full object-cover" />
                  {gallery.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setImgIdx((i) => (i - 1 + gallery.length) % gallery.length)}
                        aria-label="Previous photo"
                        className="absolute left-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-[4px] bg-foreground/50 text-background flex items-center justify-center"
                      ><ArrowLeft className="w-5 h-5" /></button>
                      <button
                        type="button"
                        onClick={() => setImgIdx((i) => (i + 1) % gallery.length)}
                        aria-label="Next photo"
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-[4px] bg-foreground/50 text-background flex items-center justify-center"
                      ><ChevronRight className="w-5 h-5" /></button>
                      <span className="absolute bottom-1 left-1 text-[12px] font-semibold px-1.5 rounded-[2px] bg-foreground/60 text-background tabular-nums">
                        {safeImg + 1} / {gallery.length}
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <Car className="w-10 h-10 text-adm-muted" strokeWidth={1.25} aria-label="No photo on file" />
              )}
            </div>
          </div>

          <div className="flex-1 min-w-0 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h1 className="text-[24px] leading-[32px] sm:text-[28px] sm:leading-[36px] font-bold text-adm-ink">
                {vehicle.ymm || "Vehicle needs a VIN decode"}
              </h1>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] leading-[20px]">
                {stockNo ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-adm-muted">Stock</span>
                    <span className="font-mono font-semibold">{stockNo}</span>
                  </span>
                ) : (
                  <span className="text-[12px] font-semibold text-adm-warning">Stock # not on the feed</span>
                )}
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="text-adm-muted">VIN</span>
                  <span className="font-mono truncate">{vehicle.vin}</span>
                  <button onClick={copyVin} title="Copy VIN" aria-label="Copy VIN" className="text-adm-muted hover:text-adm-ink shrink-0 min-w-[24px] min-h-[24px] inline-flex items-center justify-center">
                    <Copy className="w-5 h-5" />
                  </button>
                </span>
                {vehicle.trim ? <span className="text-adm-muted">{vehicle.trim}</span> : null}
                <span className="text-adm-muted">{vehicle.mileage != null ? `${vehicle.mileage.toLocaleString()} mi` : "Mileage not recorded"}</span>
              </div>

              <ul aria-label="Vehicle status" className="flex flex-wrap items-center gap-x-2 gap-y-1.5 pt-1">
                {summary.map((f) => (
                  <li key={f.label} title={f.detail}>
                    <HeroStatusTag tone={f.tone} className="px-3.5 py-1.5 text-[14px] leading-[20px]">
                      {f.value === "Unknown" ? <><span className="font-medium opacity-80">{f.label}</span> {f.value}</> : f.value}
                    </HeroStatusTag>
                  </li>
                ))}
              </ul>

              <VehicleHistoryFacts vehicle={vehicle} />
            </div>

            <div className="flex flex-wrap gap-2 lg:shrink-0 lg:justify-end">
              {!published && (
                <Button onClick={publish} disabled={publishing}>
                  <Globe className="w-5 h-5" /> {publishing ? "Publishing…" : "Publish to shopper portal"}
                </Button>
              )}
              <Button variant="primary" onClick={() => setEditing(true)}>
                <Pencil className="w-5 h-5" /> Edit vehicle
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="More actions" className="h-10 w-10 grid place-items-center rounded-[6px] border border-adm-border bg-adm-surface text-adm-ink hover:bg-adm-workspace">
                  <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {published && <DropdownMenuItem onSelect={() => window.open(viewUrl, "_blank", "noopener")}>View shopper page</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={copyLink}>Copy shopper link</DropdownMenuItem>
                  <DropdownMenuItem onSelect={copyVin}>Copy VIN</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
      </section>}

      {!subPage && tab === "overview" && (
        <FactStrip
          label="Vehicle summary"
          className="lg:grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,1.6fr)] lg:gap-x-0 lg:[&>div]:px-4 lg:[&>div+div]:border-l lg:[&>div+div]:border-adm-border lg:[&>div:first-child]:pl-0"
          facts={[
            { label: "Owner", value: lc.owner },
            { label: "Condition", value: <span className="capitalize">{vehicle.condition || "Unknown"}</span> },
            { label: "State", value: lc.state },
            { label: "Price", value: vehicle.price != null ? `$${vehicle.price.toLocaleString()}` : "Not priced" },
            { label: "Days in inventory", value: String(lc.days) },
            { label: "Next action", value: lc.nextAction },
          ]}
        />
      )}

      {!subPage && <LocalTabs tabs={tabs} label="Vehicle file sections" />}

      <div>
        {tab === "overview" && <OverviewTab vehicle={vehicle} ready={ready} blockers={blockers} lifecycle={lifecycle} stockNumber={stockNo} onTab={setTab} onReload={load} />}
        {tab === "documents" && <DocumentsTab vehicle={vehicle} onReload={load} strip={strip} />}
        {tab === "getready" && <GetReadyTab vehicle={vehicle} lifecycle={lifecycle} ready={ready} strip={strip} />}
        {tab === "customer" && <CustomerTab vehicle={vehicle} stockNumber={stockNo} />}
        {tab === "compliance" && <ComplianceTab vehicle={vehicle} ready={ready} recall={recall} lifecycle={lifecycle} onReload={load} strip={strip} cf={complianceFacts} />}
        {tab === "history" && <HistoryTab vehicle={vehicle} lifecycle={lifecycle} />}
        {tab === "autospy" && showSpy && spyCaps && <Suspense fallback={null}><VehicleAutospyTab caps={spyCaps} listingId={vehicle.id} /></Suspense>}
      </div>

      <EditVehicleSheet vehicle={vehicle} open={editing} onOpenChange={setEditing} onSaved={load} />

      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-adm-border bg-adm-surface px-4 py-3 space-y-2">
        {published ? (
          <div className="flex gap-2">
            <LinkButton to={viewUrl} variant="primary" target="_blank" rel="noreferrer" className="flex-1">
              <ExternalLink className="w-4 h-4" /> View shopper page
            </LinkButton>
            <Button onClick={copyLink} aria-label="Copy shopper link">
              <Copy className="w-4 h-4" />
            </Button>
          </div>
        ) : (
          <Button variant="primary" onClick={publish} disabled={publishing} className="w-full">
            <Globe className="w-4 h-4" /> {publishing ? "Publishing…" : "Publish to shopper portal"}
          </Button>
        )}
      </div>
    </PageBody>
  );
};

export default VehicleFile;
