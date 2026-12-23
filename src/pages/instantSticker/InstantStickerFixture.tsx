import { useEffect, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AdminPageContainer } from "@/components/admin/v2/AdminShell";
import { V3Header } from "@/components/admin/v3/AdminV3";
import { StatusChip } from "@/components/admin/v2/primitives";
import InstantStickerAdminPanel, { type AdminSample } from "@/components/instantSticker/InstantStickerAdminPanel";
import InstantStickerFlow, { type FlowTiming } from "@/components/instantSticker/flow/InstantStickerFlow";
import type { AccessDenial, VinIntelligenceReport } from "@/lib/instantSticker/contract";
import { FIXTURE_OCR_TEXT, FLOW_SCENARIOS, fixtureBackend } from "@/lib/instantSticker/fixtures/backend";
import { createPageRegistry } from "@/lib/instantSticker/flow";
import { FIXTURE_DATASET_REVISION, FIXTURE_VINS, fixtureReport } from "@/lib/instantSticker/fixtures/v1";
import { sessionReuseStore } from "@/lib/instantSticker/sessionReuse";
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

const DENIALS: readonly AccessDenial[] = ["feature_off", "rooftop_not_permitted", "no_entitlement", "no_capability"];
const SAMPLE_VINS = [FIXTURE_VINS.gasoline, FIXTURE_VINS.diesel, FIXTURE_VINS.hybrid, FIXTURE_VINS.phev, FIXTURE_VINS.ev];
const IDENTITY = { userId: "fixture-user", tenantId: "00000000-0000-4000-8000-0000000000f1" };

declare global {
  interface Window { __instantStickerTimings?: FlowTiming[] }
}

function AdminFixture() {
  const reports = useMemo(() => SAMPLE_VINS.map(fixtureReport).filter((r): r is VinIntelligenceReport => r !== null), []);
  const sample: AdminSample = useMemo(() => ({
    datasetRevision: FIXTURE_DATASET_REVISION,
    rooftops: [
      { name: "Sample Rooftop North", permitted: true },
      { name: "Sample Rooftop South", permitted: false },
    ],
    budget: { monthlyLookups: 500, used: 37 },
    providers: [
      { name: "NeoVIN build data", state: "Operational", checked: "2 minutes ago" },
      { name: "EPA fuel economy", state: "Operational", checked: "2 minutes ago" },
      { name: "NHTSA crash-test ratings", state: "Degraded", checked: "2 minutes ago" },
    ],
    reports,
  }), [reports]);
  return (
    <AdminPageContainer className="space-y-5">
      <V3Header
        crumbs={[{ label: "Administration" }, { label: "Instant Sticker" }]}
        title="Instant Sticker"
        badge={<StatusChip tone="neutral">Off</StatusChip>}
        description="Scan-to-sticker for vehicles that are not in inventory yet."
      />
      <InstantStickerAdminPanel sample={sample} />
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
  const backend = useMemo(
    () => fixtureBackend({
      delays: { inventory: Math.round(delayMs / 6), lookup: delayMs, render: Math.round(delayMs / 4), enrich: delayMs },
      reuse: reuseOn, eagerPdf,
    }),
    [delayMs, reuseOn, eagerPdf],
  );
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

  if (screen === "admin") return <AdminFixture />;

  return (
    <div className="min-h-screen bg-adm-workspace">
      <div className="mx-auto w-full max-w-[1600px] space-y-5 px-4 py-5 text-adm-ink sm:px-6 lg:px-8 lg:py-7">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.01em] text-adm-ink">Instant Sticker</h1>
            <p className="mt-1.5 text-[15px] leading-[22px] text-adm-muted">Scan, read or type a VIN and see its window sticker on the approved factory template.</p>
          </div>
          <Link to="/instant-sticker-fixture/admin" className="text-[14px] font-semibold text-adm-primary hover:underline">Administration screen</Link>
        </header>
        <InstantStickerFlow
          access={access}
          identity={IDENTITY}
          inventory={backend.inventory}
          instantVin={backend.instantVin}
          store={reuse}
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
