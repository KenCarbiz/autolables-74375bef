import { useNavigate, useParams } from "react-router-dom";
import { useDealerSettings } from "@/contexts/DealerSettingsContext";
import { useAuth } from "@/contexts/AuthContext";
import { useEntitlements } from "@/hooks/useEntitlements";
import { hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";
import { useVehicleJourney } from "@/hooks/lifecycle/useVehicleJourney";
import { InstallationProofScreen } from "@/components/lifecycle/InstallationProofScreen";
import { LifecycleScreen } from "@/components/lifecycle/LifecycleScreens";
import { Card, PageTitle } from "@/components/lifecycle/primitives";
import { currentPhase } from "@/lib/lifecycle/readModels/journeyFacts";
import { LIFECYCLE_PHASES, type LifecyclePhase } from "@/lib/lifecycle/stageClock";
import {
  buildAuthorizationView,
  buildDealDeliveryView,
  buildGetReadyView,
  buildInstallationProofView,
  buildInstallVerificationView,
  buildIntakeView,
  buildPrintReplacementView,
  buildRetailClearanceView,
} from "@/lib/lifecycle/readModels/screenViews";

export const LIFECYCLE_PILOT_FLAG = "lot_addendums_pilot";
const FONT = { fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif' };

export const STEP_SLUGS: Record<LifecyclePhase, string> = {
  intake: "intake",
  authorize: "authorize",
  get_ready: "get-ready",
  verify_install: "verify-install",
  print_replace: "print",
  retail_clearance: "retail-clearance",
  deal_delivery: "delivery",
};
const PROOF_SLUG = "installation-proof";
const SLUG_STEP = new Map(Object.entries(STEP_SLUGS).map(([k, v]) => [v, k as LifecyclePhase]));

export const journeyPath = (vehicleId: string, step?: LifecyclePhase | "installation_proof") =>
  `/lifecycle/vehicle/${vehicleId}${step ? `/${step === "installation_proof" ? PROOF_SLUG : STEP_SLUGS[step]}` : ""}`;

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-full bg-[#f6f6f3] px-7 py-6 text-[15px] text-[#1b2b3b]" style={FONT}>
      <PageTitle title={title} subtitle="Vehicle journey" glyph="car" />
      <Card className="p-5" role="status">{children}</Card>
    </div>
  );
}

/**
 * One vehicle's journey through the seven lifecycle steps, rendered with the
 * approved presentation components from live, read-only data. Actions open the
 * existing authorized workflow screens; this page records nothing itself.
 */
export default function VehicleJourney() {
  const { vehicleId, step } = useParams<{ vehicleId: string; step?: string }>();
  const navigate = useNavigate();
  const { settings } = useDealerSettings();
  const { isAdmin } = useAuth();
  const { member } = useEntitlements();
  const enabled = (settings as unknown as Record<string, unknown>)[LIFECYCLE_PILOT_FLAG] === true;
  const canView = hasDealerCapability(member?.role, "can_view_inventory", isAdmin);
  const canViewDeals = hasDealerCapability(member?.role, "can_view_deals", isAdmin);
  const journey = useVehicleJourney(enabled && canView ? vehicleId : undefined, { canViewDeals });

  if (!enabled) return <Shell title="Vehicle journey">The vehicle journey is not turned on for this dealership. The existing Get Ready, Print Center and deal screens keep working as they do today.</Shell>;
  if (!canView) return <Shell title="Vehicle journey">Your role cannot view inventory, so this vehicle's journey is not shown.</Shell>;
  if (journey.status === "loading") return <Shell title="Vehicle journey"><span aria-live="polite">Loading this vehicle's journey</span></Shell>;
  if (journey.status === "no_tenant") return <Shell title="Vehicle journey">No dealership is selected.</Shell>;
  if (journey.status === "not_found") return <Shell title="Vehicle journey">This vehicle is not in your rooftop's active inventory.</Shell>;
  if (journey.status === "failed") {
    return (
      <Shell title="Vehicle journey">
        <strong className="block">{journey.title}</strong>
        <span className="text-[#596a80]">{journey.detail}</span>
        <button type="button" onClick={journey.reload} className="mt-3 block font-bold text-[#1d46ae]">Try again</button>
      </Shell>
    );
  }

  const facts = journey.facts;
  const id = facts.listing.id;
  const go = (to: string) => navigate(to);
  const onSelectPhase = (p: { number: number }) => navigate(journeyPath(id, LIFECYCLE_PHASES[p.number - 1].key));

  if (step === PROOF_SLUG) {
    return (
      <div style={FONT} className="text-[15px] leading-[1.42] text-[#1b2b3b]">
        <InstallationProofScreen view={buildInstallationProofView(facts)} onSubmit={() => go(`/vehicle-file/${id}`)} />
      </div>
    );
  }
  const shown: LifecyclePhase | null = step ? SLUG_STEP.get(step) ?? null : currentPhase(facts) ?? "intake";
  if (!shown) return <Shell title="Vehicle journey">Unknown step "{step}".</Shell>;

  let view;
  switch (shown) {
    case "intake": view = buildIntakeView(facts); break;
    case "authorize": view = buildAuthorizationView(facts); break;
    case "get_ready": view = buildGetReadyView(facts); break;
    case "verify_install": view = buildInstallVerificationView(facts); break;
    case "print_replace": view = buildPrintReplacementView(facts); break;
    case "retail_clearance": view = buildRetailClearanceView(facts); break;
    case "deal_delivery": {
      const v = buildDealDeliveryView(facts);
      if ("notPermitted" in v) return <Shell title="Deal & delivery">Your role cannot view deals, so customer paperwork and delivery are not shown.</Shell>;
      view = v;
      break;
    }
  }
  return (
    <div style={FONT} className="text-[15px] leading-[1.42] text-[#1b2b3b]" data-journey-step={shown}>
      <LifecycleScreen view={view} onNavigate={go} onSelectPhase={onSelectPhase} />
    </div>
  );
}
