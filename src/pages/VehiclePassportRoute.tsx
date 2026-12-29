import { lazy, Suspense, useEffect, useRef } from "react";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { usePublicListing } from "@/hooks/usePublicListing";
import { trackCustomerEngagement } from "@/lib/engagement/customerEngagement";
import { clearPassportExperiment } from "@/lib/experiments/passportExperiment";

// Canonical customer links can join the VIN-scoped MarketPASS pilot. The
// governed Passport remains the default and the explicit /v3 fallback.
// Attribution and action return paths are kept by rendering in place.
const VehiclePassport = lazy(() => import("./VehiclePassportGoverned"));
const MarketPassPassport = lazy(() => import("./VehiclePassportNext"));

function Loader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

export default function VehiclePassportRoute() {
  const { slug } = useParams<{ slug: string }>();
  const [search] = useSearchParams();
  // Raw slug is passed to the fetch layer; VIN vs descriptive-slug
  // disambiguation happens server-side in public-listing-view.
  const rawSlug = (slug || "").trim();
  const preview = search.get("preview") === "1";
  const { pathname } = useLocation();
  const { listing, marketPassPage, marketPassPilot } = usePublicListing(rawSlug, { preview });
  const showMarketPass = !preview && pathname.startsWith("/v/") && !!marketPassPilot && !!marketPassPage;

  // Retire any stale A/B enrollment left in storage so it can no longer tag
  // downstream engagement events with a variant now that V3 always renders.
  useEffect(() => { clearPassportExperiment(); }, []);

  // Lightweight signal that V3 rendered for this vehicle. Reuses the existing
  // engagement pipeline (engagement_ping is already an allowed event type).
  const emittedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!listing || preview) return;
    const l = listing as { id?: string; store_id?: string; tenant_id?: string; vin?: string | null };
    const key = l.id || "";
    if (emittedRef.current === key) return;
    emittedRef.current = key;
    void trackCustomerEngagement({
      tenantId: l.tenant_id || undefined,
      storeId: l.store_id || undefined,
      vehicleId: l.id || undefined,
      vin: l.vin || undefined,
      eventType: "engagement_ping",
      surface: "vehicle_passport",
      source: "passport",
      metadata: { rendered_route: "/v/:slug", rendered_experience: showMarketPass ? "marketpass" : "v3" },
    });
  }, [listing, showMarketPass, preview]);

  return (
    <Suspense fallback={<Loader />}>
      {showMarketPass ? <MarketPassPassport customer /> : <VehiclePassport />}
    </Suspense>
  );
}
