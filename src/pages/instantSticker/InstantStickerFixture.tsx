import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AdminPageContainer } from "@/components/admin/v2/AdminShell";
import { V3Header } from "@/components/admin/v3/AdminV3";
import { StatusChip } from "@/components/admin/v2/primitives";
import InstantStickerAdminPanel, { type AdminSample } from "@/components/instantSticker/InstantStickerAdminPanel";
import InstantStickerView from "@/components/instantSticker/InstantStickerView";
import type { AccessDenial, VinIntelligenceReport } from "@/lib/instantSticker/contract";
import {
  FIXTURE_DATASET_REVISION, FIXTURE_SCENARIOS, FIXTURE_VINS, fixtureIntelligence, fixtureInventory,
} from "@/lib/instantSticker/fixtures/v1";

// Development only. Drives the Instant Sticker screens from the synthetic
// fixtures: no sign-in, no database read and no provider call.
//   /instant-sticker-fixture              the scan-to-sticker screen
//   /instant-sticker-fixture/admin        the Administration screen
//   ?denial=no_entitlement|rooftop_not_permitted|no_capability|feature_off
//   ?print=0                              a role that may view but not print
//   ?delay=400                            milliseconds added to each lookup

const DENIALS: readonly AccessDenial[] = ["feature_off", "rooftop_not_permitted", "no_entitlement", "no_capability"];

const SAMPLE_VINS = [FIXTURE_VINS.gasoline, FIXTURE_VINS.diesel, FIXTURE_VINS.hybrid, FIXTURE_VINS.phev, FIXTURE_VINS.ev];

function useSampleReports(): VinIntelligenceReport[] {
  const [reports, setReports] = useState<VinIntelligenceReport[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const port = fixtureIntelligence();
    Promise.all(SAMPLE_VINS.map((vin) => port.lookup(vin, { signal: controller.signal })))
      .then((results) => setReports(results.flatMap((r) => (r.status === "ok" ? [r.report] : []))))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return reports;
}

function AdminFixture() {
  const reports = useSampleReports();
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
  const delayMs = Math.min(5000, Math.max(0, Number(params.get("delay") ?? 250) || 0));
  const inventory = useMemo(() => fixtureInventory({ delayMs }), [delayMs]);
  const intelligence = useMemo(() => fixtureIntelligence({ delayMs }), [delayMs]);
  const access = useMemo(() => ({ denial }), [denial]);

  if (screen === "admin") return <AdminFixture />;

  return (
    <div className="min-h-screen bg-adm-workspace">
      <div className="mx-auto w-full max-w-[1600px] space-y-5 px-4 py-5 text-adm-ink sm:px-6 lg:px-8 lg:py-7">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.01em] text-adm-ink">Instant Sticker</h1>
            <p className="mt-1.5 text-[15px] leading-[22px] text-adm-muted">Scan or type a VIN and see its window sticker on the approved factory template.</p>
          </div>
          <Link to="/instant-sticker-fixture/admin" className="text-[14px] font-semibold text-adm-primary hover:underline">Administration screen</Link>
        </header>
        <InstantStickerView
          inventory={inventory}
          intelligence={intelligence}
          access={access}
          canPrint={params.get("print") !== "0"}
          scenarios={FIXTURE_SCENARIOS}
        />
      </div>
    </div>
  );
}
