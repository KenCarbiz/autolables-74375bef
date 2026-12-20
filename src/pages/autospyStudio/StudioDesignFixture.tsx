import { useMemo } from "react";
import { Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { FixtureChrome } from "@/pages/admin/AdminDesignFixture";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { FIXTURE_AS_OF, FIXTURE_COMPETITORS, FIXTURE_OFFERS, FIXTURE_VEHICLES } from "@/lib/autospyStudio/fixture";
import { StudioSourceProvider, fixtureSource } from "./studioSource";
import { DEFAULT_OUTPUTS, StudioStoreProvider, type Demo } from "./studioStore";
import StudioRoutes from "./StudioRoutes";
import { FixtureProspectSite } from "./ProspectSite";

export const FIXTURE_BASE = "/autospy-studio-fixture";

// Development only: the Demo Studio on sample data inside the real rail and
// header, for internal review and the screenshot harness. ?state=generated
// starts the Scranton demo with its snapshot made; ?fail=1 makes the first
// generation fail one image so the retry view can be reviewed.
export default function StudioDesignFixture() {
  const [sp] = useSearchParams();
  const { pathname } = useLocation();
  const generated = sp.get("state") === "generated";
  const source = useMemo(() => fixtureSource({ siteBase: `${window.location.origin}${FIXTURE_BASE}/site`, now: () => Date.parse("2026-12-11T12:00:00Z"), failNextGeneration: sp.get("fail") === "1" }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const initial = useMemo(() => {
    if (!generated) return undefined;
    const ids = ["rv-colonial", "rv-bob-valenti", "rv-vachon", "rv-grossman", "rv-cargill"];
    const dealer = { id: "dlr-scranton-norwich", name: "Scranton Chevrolet of Norwich", city: "Norwich", state: "CT", oem: "Chevrolet", lat: 41.5243, lng: -72.0759, rooftopConfirmed: true, oemConfirmed: true, contact: { name: "Sample Contact", title: "General Manager", email: "prospect@example.com", phone: "(555) 010-0100" } };
    const competitors = FIXTURE_COMPETITORS.filter((c) => ids.includes(c.id));
    const vehicles = FIXTURE_VEHICLES.slice(0, 5);
    const snapshot = buildSnapshot({ dealer, competitors, vehicles, offers: FIXTURE_OFFERS, outputs: DEFAULT_OUTPUTS, createdAt: FIXTURE_AS_OF, sample: true });
    const demo: Demo = { id: "demo-scranton-norwich", dealer, competitorIds: ids, vins: vehicles.map((v) => v.vin), radiusMiles: 30, outputs: DEFAULT_OUTPUTS, snapshot, generation: { kind: "ready" }, updatedAt: FIXTURE_AS_OF };
    return { [demo.id]: demo };
  }, [generated]);
  const onSite = pathname.startsWith(`${FIXTURE_BASE}/site/`);
  return (
    <StudioSourceProvider value={source}>
      <StudioStoreProvider base={FIXTURE_BASE} initial={initial}>
        {onSite ? (
          <Routes><Route path="site/:token/*" element={<FixtureProspectSite base={`${FIXTURE_BASE}/site`} />} /></Routes>
        ) : pathname.includes("/preview") ? (
          <StudioRoutes />
        ) : (
          <div data-product-surface="dealer" className="flex min-h-screen bg-adm-workspace">
            <FixtureChrome railWidth={229} autospy={null} activePath="/autospy-studio" storeName="Example Motors">
              <StudioRoutes />
            </FixtureChrome>
          </div>
        )}
      </StudioStoreProvider>
    </StudioSourceProvider>
  );
}
