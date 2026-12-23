import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AdminPageContainer } from "@/components/admin/v2/AdminShell";
import { V3Header } from "@/components/admin/v3/AdminV3";
import { StatusChip } from "@/components/admin/v2/primitives";
import InstantStickerAdminPanel, { type AdminSample } from "@/components/instantSticker/InstantStickerAdminPanel";
import InstantStickerFlow, { type FlowTiming } from "@/components/instantSticker/flow/InstantStickerFlow";
import { useScanStore } from "@/components/instantSticker/flow/useScanStore";
import type { AccessDenial, VinIntelligenceReport } from "@/lib/instantSticker/contract";
import { FIXTURE_OCR_TEXT, FIXTURE_STORES, FLOW_SCENARIOS, fixtureBackend, type FixtureStores } from "@/lib/instantSticker/fixtures/backend";
import { createPageRegistry } from "@/lib/instantSticker/flow";
import { FIXTURE_DATASET_REVISION, FIXTURE_VINS, fixtureReport } from "@/lib/instantSticker/fixtures/v1";
import { sessionReuseStore } from "@/lib/instantSticker/sessionReuse";
import { localStorePreference, storeIdOf } from "@/lib/instantSticker/store";
import type { Verdict } from "@/lib/instantVinAdmin";
import { fakeVinOcrEngine, lazyVinOcr, loadTesseractEngine } from "@/lib/instantSticker/vinOcr";

// Development only. Drives the Instant Sticker screens offline: inventory and
// instant-vin answer from the shared data/instant-vin/v1 fixtures and the
// phase 2 artifacts beside the fixture backend. No sign-in, no database read,
// no provider call.
//   /instant-sticker-fixture              the scan-to-sticker screen
//   /instant-sticker-fixture/admin        the Administration screen
//   ?denial=no_entitlement|rooftop_not_permitted|no_capability|feature_off
//   ?print=0                              a role that may view but not print
//   ?buy=0                                a role that may not confirm a repurchase
//   ?delay=900                            milliseconds added to each lookup (inventory gets a sixth, session requests a quarter, enrichment the same again); 0 for timing
//   ?reuse=0                              a server without INSTANT_VIN_SESSION_KEY: no session is issued and none opens
//   ?eagerpdf=0                           with reuse=0, a server that does not put the PDF in its first answer
//   ?ocr=fake|real|off                    the canned text reader (default), tesseract.js, or none
//   ?svgcap=100                           keep drawings over this many characters out of sessionStorage, so a reload redraws from the session
//   ?stores=1|6|0|fail|denied             the dealer group's active stores (default 1); fail and denied cannot be read
//   ?ctx=2                                the app's current store, by its place in the list (1-based)
//   ?off=2,3                              stores, by place, that are not switched on for Instant VIN
//   ?echo=wrong                           every result names another store than the one asked for
//   ?lose=1                               the first decode is bought and its answer is lost; the VIN then answers as recently decoded

const DENIALS: readonly AccessDenial[] = ["feature_off", "rooftop_not_permitted", "no_entitlement", "no_capability"];
const SAMPLE_VINS = [FIXTURE_VINS.gasoline, FIXTURE_VINS.diesel, FIXTURE_VINS.hybrid, FIXTURE_VINS.phev, FIXTURE_VINS.ev];
const USER_ID = "fixture-user";
const TENANT_ID = "00000000-0000-4000-8000-0000000000f1";

function storesFrom(params: URLSearchParams): FixtureStores {
  const kind = params.get("stores") ?? "1";
  const count = kind === "6" ? 6 : kind === "0" ? 0 : 1;
  const list = FIXTURE_STORES.slice(0, kind === "fail" || kind === "denied" ? 6 : count);
  const off = new Set((params.get("off") ?? "").split(",").map((x) => Number(x) - 1).filter((i) => i >= 0));
  return {
    list,
    ...(off.size ? { enabled: list.filter((_, i) => !off.has(i)).map((x) => x.id) } : {}),
    ...(kind === "fail" ? { read: "failed" as const } : kind === "denied" ? { read: "unauthorized" as const } : {}),
  };
}

declare global {
  interface Window { __instantStickerTimings?: FlowTiming[]; __instantStickerCalls?: ReturnType<typeof fixtureBackend>["calls"] }
}

function AdminFixture() {
  const reports = useMemo(() => SAMPLE_VINS.map(fixtureReport).filter((r): r is VinIntelligenceReport => r !== null), []);
  const sample: AdminSample = useMemo(() => ({ datasetRevision: FIXTURE_DATASET_REVISION, reports }), [reports]);
  const [status, setStatus] = useState<Verdict | null>(null);
  return (
    <AdminPageContainer className="space-y-5">
      <V3Header
        crumbs={[{ label: "Administration" }, { label: "Instant Sticker" }]}
        title="Instant Sticker"
        badge={status ? <StatusChip tone={status.tone}>{status.label}</StatusChip> : undefined}
        description="Scan-to-sticker for vehicles that are not in inventory yet, and the NeoVIN pulls behind it."
      />
      <InstantStickerAdminPanel sample={sample} onStatus={setStatus} />
    </AdminPageContainer>
  );
}

export default function InstantStickerFixture() {
  const { screen } = useParams<{ screen?: string }>();
  const [params] = useSearchParams();
  const denialParam = params.get("denial");
  const denial = DENIALS.find((d) => d === denialParam) ?? null;
  const delayMs = Math.min(5000, Math.max(0, Number(params.get("delay") ?? 900) || 0));
  const reuseOn = params.get("reuse") !== "0";
  const eagerPdf = params.get("eagerpdf") !== "0";
  const ocrMode = params.get("ocr") ?? "fake";
  const storesKey = `${params.get("stores") ?? "1"}|${params.get("off") ?? ""}|${params.get("echo") ?? ""}|${params.get("lose") ?? ""}`;
  const backend = useMemo(
    () => fixtureBackend({
      delays: { inventory: Math.round(delayMs / 6), lookup: delayMs, render: Math.round(delayMs / 4), enrich: delayMs },
      reuse: reuseOn, eagerPdf, stores: storesFrom(params),
      ...(params.get("echo") === "wrong" ? { echoStore: FIXTURE_STORES[5].id } : {}),
      loseFirstAnswer: params.get("lose") === "1",
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- storesKey stands for the store parameters
    [delayMs, reuseOn, eagerPdf, storesKey],
  );
  const ctxIndex = Number(params.get("ctx")) - 1;
  const preference = useMemo(() => localStorePreference(), []);
  const storeSelection = useScanStore({
    port: backend.stores, userId: USER_ID, tenantId: TENANT_ID,
    contextStoreId: ctxIndex >= 0 ? FIXTURE_STORES[ctxIndex]?.id ?? null : null, preference,
  });
  const storeId = storeIdOf(storeSelection.choice);
  const identity = useMemo(() => (storeId === undefined ? null : { userId: USER_ID, tenantId: TENANT_ID, storeId }), [storeId]);
  // The fixture backend answers for this page alone, so its lookups are tracked apart from any live ones.
  const registry = useMemo(() => createPageRegistry(), [backend]);
  const access = useMemo(() => ({ denial }), [denial]);
  const svgCap = Number(params.get("svgcap")) || undefined;
  const reuse = useMemo(() => sessionReuseStore(svgCap), [svgCap]);
  const ocr = useMemo(() => (
    ocrMode === "off" ? undefined
      : ocrMode === "real" ? lazyVinOcr(loadTesseractEngine)
        : lazyVinOcr(async () => { await new Promise((r) => setTimeout(r, 400)); return fakeVinOcrEngine(FIXTURE_OCR_TEXT, 300); })
  ), [ocrMode]);
  useEffect(() => () => { void ocr?.dispose(); }, [ocr]);
  const onTiming = useMemo(() => (t: FlowTiming) => { (window.__instantStickerTimings ??= []).push(t); }, []);
  // What the stand-in server was asked, for the browser checks (decodes bought, requests sent).
  useEffect(() => { window.__instantStickerCalls = backend.calls; }, [backend]);

  if (screen === "admin") return <AdminFixture />;

  return (
    <div className="min-h-screen bg-adm-workspace">
      <div className="mx-auto w-full max-w-[1600px] space-y-5 px-4 py-5 text-adm-ink sm:px-6 lg:px-8 lg:py-7">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.01em] text-adm-ink">Instant Sticker</h1>
            <p className="mt-1.5 text-[15px] leading-[22px] text-adm-muted">Scan, read or type a VIN and see its window sticker on the approved factory template.</p>
          </div>
          <Link to="/instant-sticker-fixture/admin" className="inline-flex min-h-[44px] items-center text-[14px] font-semibold text-adm-primary hover:underline">Administration screen</Link>
        </header>
        <InstantStickerFlow
          access={access}
          identity={identity}
          inventory={backend.inventory}
          instantVin={backend.instantVin}
          store={reuse}
          storeSelection={storeSelection}
          registry={registry}
          ocr={ocr}
          canPrint={params.get("print") !== "0"}
          canRepurchase={params.get("buy") !== "0"}
          liveLookups
          scenarios={FLOW_SCENARIOS}
          inStockHref={() => "/dev/factory-sticker-preview"}
          onTiming={onTiming}
        />
      </div>
    </div>
  );
}
