import { lazy, Suspense, useLayoutEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useParams, useSearchParams } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import { DealerSettingsProvider } from "@/contexts/DealerSettingsContext";
import { TenantProvider } from "@/contexts/TenantContext";
import { AuditProvider } from "@/contexts/AuditContext";
import AppShell from "@/components/layout/AppShell";
import { LEGAL_ALIASES } from "@/components/legal/legalLinks";
import GlobalLegalFooter from "@/components/legal/GlobalLegalFooter";
import RouteCapabilityGuard from "@/components/layout/RouteCapabilityGuard";
import ThemeInjector from "@/components/layout/ThemeInjector";
import ErrorBoundary from "@/components/layout/ErrorBoundary";
import EntitlementGate from "@/components/layout/EntitlementGate";
import AdminGate from "@/components/layout/AdminGate";
import { navModeForRole } from "@/components/layout/adminNav";
import { useEntitlements } from "@/hooks/useEntitlements";
import { ADMIN_CHILD_ROUTE_ELEMENTS } from "@/pages/admin/childRoutes";
import VehicleHistoryRedirect from "./components/passport/VehicleHistoryRedirect";

const GatedLayout = () => (
  <EntitlementGate app="autolabels">
    <AppShell>
      <Suspense fallback={<BodyLoader />}>
        <RouteCapabilityGuard>
          <Outlet />
        </RouteCapabilityGuard>
      </Suspense>
    </AppShell>
  </EntitlementGate>
);

const AdminLayout = () => (
  <AdminGate>
    <AppShell>
      <Suspense fallback={<BodyLoader />}>
        <Outlet />
      </Suspense>
    </AppShell>
  </AdminGate>
);

const ProcessDashboard = lazy(() => import("./pages/ProcessDashboard"));
const RoleHome = lazy(() => import("./pages/RoleHome"));
const GmHome = lazy(() => import("./pages/GmHome"));
const SalesManagerHome = lazy(() => import("./pages/SalesManagerHome"));
const UsedCarManagerHome = lazy(() => import("./pages/UsedCarManagerHome"));
const ServiceManagerHome = lazy(() => import("./pages/ServiceManagerHome"));
const TechnicianHome = lazy(() => import("./pages/TechnicianHome"));
const VendorHome = lazy(() => import("./pages/VendorHome"));
const ServiceWriterDesk = lazy(() => import("./pages/ServiceWriterDesk"));
const CustomerRecord = lazy(() => import("./pages/CustomerRecord"));
const DealsPage = lazy(() => import("./pages/Deals"));
const InstallerInvoicesPage = lazy(() => import("./pages/InstallerInvoices"));
const DealDetailPage = lazy(() => import("./pages/DealDetail"));
const DocumentApprovalPage = lazy(() => import("./pages/DocumentApproval"));
const ReconEstimateDetailPage = lazy(() => import("./pages/ReconEstimateDetail"));
const LotCaptureQueue = lazy(() => import("./pages/LotCaptureQueue"));
const Index = lazy(() => import("./pages/Index"));
const MarketingSite = lazy(() => import("./marketing/MarketingSite"));
const Waitlist = lazy(() => import("./pages/Waitlist"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Terms = lazy(() => import("./pages/Terms"));
const SmsTerms = lazy(() => import("./pages/SmsTerms"));
const CookieNotice = lazy(() => import("./pages/CookieNotice"));
const PrivacyChoices = lazy(() => import("./pages/PrivacyChoices"));
const Login = lazy(() => import("./pages/Login"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const AdminV2 = lazy(() => import("./pages/AdminV2"));
// Development only: the parity fixture page. The dynamic import sits inside the
// DEV branch so a production bundle carries neither the route nor the chunk.
const AdminDesignFixture = import.meta.env.DEV ? lazy(() => import("./pages/admin/AdminDesignFixture")) : null;
const LifecycleDesignFixture = import.meta.env.DEV ? lazy(() => import("./pages/lifecycle/LifecycleDesignFixture")) : null;
const InstantStickerFixture = import.meta.env.DEV ? lazy(() => import("./pages/instantSticker/InstantStickerFixture")) : null;
const AutospyDesignFixture = import.meta.env.DEV ? lazy(() => import("./pages/autospy/AutospyDesignFixture")) : null;
const ConsoleDesignFixture = import.meta.env.DEV ? lazy(() => import("./pages/platformConsole/ConsoleDesignFixture")) : null;
const AdminSmokeTest = lazy(() => import("./pages/AdminSmokeTest"));
const AddendumIconLibrary = lazy(() => import("./pages/AddendumIconLibrary"));
const AddendumLabelPrint = lazy(() => import("./pages/AddendumLabelPrint"));
const AdminCertificationHistory = lazy(() => import("./pages/AdminCertificationHistory"));
const InventorySyncCenter = lazy(() => import("./pages/InventorySyncCenter"));
const CommandCenter = lazy(() => import("./pages/CommandCenter"));
const InventoryExceptions = lazy(() => import("./pages/InventoryExceptions"));
const SourceAuthoritySettings = lazy(() => import("./pages/SourceAuthoritySettings"));
const DescriptionVoiceSettings = lazy(() => import("./pages/DescriptionVoiceSettings"));
const WebsiteEmbed = lazy(() => import("./pages/WebsiteEmbed"));
const AdminSpecsBackfillOne = lazy(() => import("./pages/AdminSpecsBackfillOne"));
const PlatformAdmin = lazy(() => import("./pages/PlatformAdmin"));
const PlatformConsole = lazy(() => import("./pages/platformConsole/PlatformConsole"));
const AutospyStudio = lazy(() => import("./pages/autospyStudio/AutospyStudio"));
const ProspectSite = lazy(() => import("./pages/autospyStudio/ProspectSite"));
const DealerCommandFixture = import.meta.env.DEV ? lazy(() => import("./pages/autospyDealer/DealerCommandFixture")) : null;
const StudioDesignFixture = import.meta.env.DEV ? lazy(() => import("./pages/autospyStudio/StudioDesignFixture")) : null;
const AutospyNationalPreview = lazy(() => import("./pages/autospyNational/NationalPreview"));
const PlatformTenantDetail = lazy(() => import("./pages/PlatformTenantDetail"));
const PlatformMemberDetail = lazy(() => import("./pages/PlatformMemberDetail"));
const Inventory = lazy(() => import("./pages/Inventory"));
const InventoryCommandCenterV2 = lazy(() => import("./pages/InventoryCommandCenterV2"));
const VehicleFile = lazy(() => import("./pages/VehicleFile"));
const AutospyRoutes = lazy(() => import("./pages/autospy/AutospyRoutes"));
const SavedAddendums = lazy(() => import("./pages/SavedAddendums"));
const SignatureQueue = lazy(() => import("./pages/SignatureQueue"));
const MobileSigning = lazy(() => import("./pages/MobileSigning"));
const CustomerReview = lazy(() => import("./pages/CustomerReview"));
const InstallerProof = lazy(() => import("./pages/InstallerProof"));
const ServiceSignoff = lazy(() => import("./pages/ServiceSignoff"));
const TitleUpload = lazy(() => import("./pages/TitleUpload"));
const GetReady = lazy(() => import("./pages/GetReady"));
const ReconApproval = lazy(() => import("./pages/ReconApproval"));
const ServiceDesk = lazy(() => import("./pages/ServiceDesk"));
const ServiceApprovals = lazy(() => import("./pages/ServiceApprovals"));
const ServiceVehicleWorkspace = lazy(() => import("./pages/ServiceVehicleWorkspace"));
const ServiceScan = lazy(() => import("./pages/ServiceScan"));
const ServiceSettings = lazy(() => import("./pages/ServiceSettings"));
const ReadyBoard = lazy(() => import("./pages/ReadyBoard"));
const PrintQueue = lazy(() => import("./pages/PrintQueue"));
const LotAddendums = lazy(() => import("./pages/LotAddendums"));
const VehicleJourney = lazy(() => import("./pages/lifecycle/live/VehicleJourney"));
const ShowroomDesk = lazy(() => import("./pages/lifecycle/live/ShowroomDesk"));
const K208Document = lazy(() => import("./pages/K208Document"));
const CreateHub = lazy(() => import("./pages/CreateHub"));
const SigningLookup = lazy(() => import("./pages/SigningLookup"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const TradeUpSticker = lazy(() => import("./pages/TradeUpSticker"));
const About = lazy(() => import("./pages/About"));
const Trust = lazy(() => import("./pages/Trust"));
const BrandGuide = lazy(() => import("./pages/BrandGuide"));
const ScanPage = lazy(() => import("./pages/ScanPage"));
const CheckIn = lazy(() => import("./pages/CheckIn"));
const ComplianceCenter = lazy(() => import("./pages/ComplianceCenter"));
const PriceReviewPage = lazy(() => import("./components/compliance/PriceReviewPage"));
const VinDefensePage = lazy(() => import("./components/compliance/VinDefensePage"));
// Legacy per-VIN portal is retired — /vehicle/:vin redirects to the single
// canonical Passport at /v/:vin so there is only one shopper page.
const VehicleVinRedirect = () => {
  const { vin } = useParams<{ vin: string }>();
  return <Navigate to={`/v/${(vin || "").toUpperCase()}`} replace />;
};
// The Passport V3 experience is now served at the canonical /v/:slug. Old
// /passport-v2 and /passport-v3 root links redirect there so there is one
// shopper page; the search string is preserved to keep the ?preview flag.
const PassportRootRedirect = () => {
  const { vehicleSlug } = useParams<{ vehicleSlug: string }>();
  const { search } = useLocation();
  return <Navigate to={`/v/${vehicleSlug || ""}${search}`} replace />;
};
const PassportSectionRedirect = () => {
  const { vehicleSlug, section } = useParams<{ vehicleSlug: string; section: string }>();
  const { search } = useLocation();
  return <Navigate to={`/v/${vehicleSlug || ""}/${section || ""}${search}`} replace />;
};
const UsedCarSticker = lazy(() => import("./pages/UsedCarSticker"));
const StickerStudio = lazy(() => import("./pages/StickerStudio"));
const StickerStudioGenerator = lazy(() => import("./pages/StickerStudioGenerator"));
const StickerStudioCustomize = lazy(() => import("./pages/StickerStudioCustomize"));
const StickerPrint = lazy(() => import("./pages/StickerPrint"));
const VehicleQrPrint = lazy(() => import("./pages/VehicleQrPrint"));
const PrintQrBatch = lazy(() => import("./pages/PrintQrBatch"));
const StickerTestLabel = lazy(() => import("./pages/StickerTestLabel"));
const DevHeroPreview = lazy(() => import("./pages/DevHeroPreview"));
const DevSaturdayPreview = lazy(() => import("./pages/DevSaturdayPreview"));
const DevConnecticutSmokeTest = lazy(() => import("./pages/DevConnecticutSmokeTest"));
const DevPrepMobilePreview = lazy(() => import("./pages/DevPrepMobilePreview"));
const FactoryStickerWorkspace = lazy(() => import("./pages/FactoryStickerWorkspace"));
const WindowStickerStudio = lazy(() => import("./pages/WindowStickerStudio"));
const InventoryIntelligence = lazy(() => import("./pages/InventoryIntelligence"));

// Legacy /new-car-sticker links carried ?vehicleId=; the studio selects with
// ?vehicle=, so the redirect translates rather than dropping the selection.
function NewCarStickerRedirect() {
  const [params] = useSearchParams();
  const vehicleId = params.get("vehicleId") || params.get("vehicle");
  return <Navigate to={`/window-sticker-studio${vehicleId ? `?vehicle=${encodeURIComponent(vehicleId)}` : ""}`} replace />;
}
const ThemeLab = lazy(() => import("./pages/ThemeLab"));
const QrRedirect = lazy(() => import("./pages/QrRedirect"));
const QrAnalytics = lazy(() => import("./pages/QrAnalytics"));
const Reports = lazy(() => import("./pages/Reports"));
const DocumentReview = lazy(() => import("./pages/DocumentReview"));
const Leads = lazy(() => import("./pages/Leads"));
const NewCarSticker = lazy(() => import("./pages/NewCarSticker"));
const CpoSheet = lazy(() => import("./pages/CpoSheet"));
const DescriptionStudio = lazy(() => import("./pages/DescriptionStudio"));
const DescriptionOperations = lazy(() => import("./pages/DescriptionOperations"));
const VinCommandCenter = lazy(() => import("./pages/VinCommandCenter"));
const InstantSticker = lazy(() => import("./pages/InstantSticker"));
const InstantStickerAdmin = lazy(() => import("./pages/InstantStickerAdmin"));
const OperationsCommandCenter = lazy(() => import("./pages/OperationsCommandCenter"));
const GetReadyCommand = lazy(() => import("./pages/GetReadyCommand"));
const ManagerIntake = lazy(() => import("./pages/ManagerIntake"));
const DocumentsPrintCenter = lazy(() => import("./pages/DocumentsPrintCenter"));
const DescriptionIntelligence = lazy(() => import("./pages/DescriptionIntelligence"));
const SaveCarInventory = lazy(() => import("./pages/SaveCarInventory"));
const DealSigning = lazy(() => import("./pages/DealSigning"));
const PublicListing = lazy(() => import("./pages/PublicListing"));
const VehiclePassportV2Detail = lazy(() => import("./pages/VehiclePassportV2Detail"));
const VehiclePassportRoute = lazy(() => import("./pages/VehiclePassportRoute"));
// Draft next-version passport. Lazy + noindex; never linked from the customer
// passport, and /v/:slug is unaffected by anything it does.
const VehiclePassportNext = lazy(() => import("./pages/VehiclePassportNext"));
const VehiclePassportVerification = lazy(() => import("./pages/VehiclePassportVerification"));
const VehiclePassportDocuments = lazy(() => import("./pages/VehiclePassportDocuments"));
const VehiclePassportGreatBuy = lazy(() => import("./pages/VehiclePassportGreatBuy"));
const VehiclePassportDealer = lazy(() => import("./pages/VehiclePassportDealer"));
const PublicDocuments = lazy(() => import("./pages/PublicDocuments"));
const PrepSignOff = lazy(() => import("./pages/PrepSignOff"));
const PrepMobile = lazy(() => import("./pages/PrepMobile"));
const ReconBoard = lazy(() => import("./pages/ReconBoard"));
const ServiceInspection = lazy(() => import("./pages/ServiceInspection"));
const NotFound = lazy(() => import("./pages/NotFound"));

// Home and the work queue resolve to the screen that belongs to the person.
// RoleHome maps the desk roles; technician and vendor are resolved here because
// they are route-level containment as much as preference — a third-party vendor
// must land on their own assignments from ANY entry point (login, a guard
// redirect, an old bookmark), never on a dealer board.
const HomeRoute = () => {
  const { member, loading } = useEntitlements();
  if (loading) return null;
  const mode = navModeForRole(member?.role);
  if (mode === "vendor") return <VendorHome />;
  if (mode === "technician") return <TechnicianHome />;
  return <RoleHome />;
};

const QueueRoute = () => {
  const { member, loading } = useEntitlements();
  if (loading) return null;
  if (navModeForRole(member?.role) === "vendor") return <VendorHome />;
  return <LotCaptureQueue />;
};

// Compliance Center, Compliance Tasks, Price Change Review and Titles were four
// pages; they are four sections of one surface now. The old URLs keep working
// and open on the section they used to be, carrying any ?vin= or ?filter= with
// them so an emailed deep link still lands on the same vehicle.
const ComplianceTabRedirect = ({ tab }: { tab: string }) => {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set("tab", tab);
  return <Navigate to={`/compliance?${params.toString()}`} replace />;
};

const queryClient = new QueryClient();

const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      <p className="text-xs text-muted-foreground">Loading...</p>
    </div>
  </div>
);

const BodyLoader = () => (
  <div className="flex items-center justify-center py-24">
    <div className="flex flex-col items-center gap-3">
      <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      <p className="text-xs text-muted-foreground">Loading...</p>
    </div>
  </div>
);

const ScrollToTop = () => {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    document.getElementById("app-scroll")?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
};

const App = () => (
  <ErrorBoundary>
  <QueryClientProvider client={queryClient}>
    <MotionConfig
      reducedMotion="user"
      transition={{
        duration: 0.32,
        ease: [0.22, 1, 0.36, 1],
      }}
    >
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <AuthProvider>
        <TenantProvider>
          <DealerSettingsProvider>
            <AuditProvider>
              <BrowserRouter>
                <ThemeInjector />
                <ScrollToTop />
                <Suspense fallback={<PageLoader />}>
                  <Routes>
                      <Route path="/" element={<MarketingSite page="home" />} />
                      <Route path="/documents" element={<MarketingSite page="documents" />} />
                      <Route path="/installation" element={<MarketingSite page="installation" />} />
                      <Route path="/choices" element={<MarketingSite page="choices" />} />
                      <Route path="/records" element={<MarketingSite page="records" />} />
                      <Route path="/marketpass" element={<MarketingSite page="marketpass" />} />
                      <Route path="/used-inventory" element={<MarketingSite page="recon" />} />
                      <Route path="/pricing" element={<MarketingSite page="pricing" />} />
                      <Route path="/dealer-inquiry" element={<MarketingSite page="access" />} />
                      <Route path="/acquisition-intelligence" element={<MarketingSite page="acquisition" />} />
                      <Route path="/waitlist" element={<Waitlist />} />
                      <Route path="/privacy" element={<Privacy />} />
                      <Route path="/terms" element={<Terms />} />
                      <Route path="/sms-terms" element={<SmsTerms />} />
                      <Route path="/cookies" element={<CookieNotice />} />
                      <Route path="/privacy-choices" element={<PrivacyChoices />} />
                      {LEGAL_ALIASES.map((a) => (
                        <Route key={a.from} path={a.from} element={<Navigate to={a.to} replace />} />
                      ))}
                      <Route path="/login" element={<Login />} />
                      <Route path="/reset-password" element={<ResetPassword />} />
                      <Route path="/sign/:token" element={<MobileSigning />} />
                      <Route path="/review/:token" element={<CustomerReview />} />
                      <Route path="/install/:token" element={<InstallerProof />} />
                      <Route path="/inspect/:token" element={<ServiceSignoff />} />
                      <Route path="/title/:token" element={<TitleUpload />} />
                      <Route path="/ready/:token" element={<GetReady />} />
                      <Route path="/approve/:token" element={<ReconApproval />} />
                      <Route path="/lookup" element={<SigningLookup />} />
                      <Route path="/onboarding" element={<Onboarding />} />
                      <Route path="/scan" element={<ScanPage />} />
                      <Route path="/vehicle/:vin" element={<VehicleVinRedirect />} />
                      {/* The canonical customer URL opts into MarketPASS only for the configured pilot VIN. */}
                      <Route path="/v/:slug" element={<VehiclePassportRoute />} />
                      <Route path="/spy/:token/*" element={<ProspectSite />} />
                      {/* Direct path to the governed Passport for review and fallback. */}
                      <Route path="/v3/:slug" element={<VehiclePassportRoute />} />
                      <Route path="/v-next/:slug" element={<VehiclePassportNext />} />
                      <Route path="/v/:slug/verification" element={<VehiclePassportVerification />} />
                      <Route path="/v/:slug/documents" element={<VehiclePassportDocuments />} />
                      <Route path="/v/:slug/great-buy" element={<VehiclePassportGreatBuy />} />
                      {/* Retired standalone History & Title page; old links land on the Passport. */}
                      <Route path="/v/:slug/vehicle-history" element={<VehicleHistoryRedirect />} />
                      <Route path="/v/:slug/dealer" element={<VehiclePassportDealer />} />
                      <Route path="/v/:slug/:section" element={<VehiclePassportV2Detail />} />
                      {/* Classic page kept for rollback/comparison */}
                      <Route path="/v-classic/:slug" element={<PublicListing />} />
                      <Route path="/v-classic/:slug/documents" element={<PublicDocuments />} />
                      {/* Legacy passport URLs fold into the canonical /v/ tree */}
                      <Route path="/passport-v2/:vehicleSlug" element={<PassportRootRedirect />} />
                      <Route path="/passport-v2/:vehicleSlug/:section" element={<PassportSectionRedirect />} />
                      <Route path="/passport-v3/:vehicleSlug" element={<PassportRootRedirect />} />
                      <Route path="/passport-v3/:vehicleSlug/:section" element={<PassportSectionRedirect />} />
                      <Route path="/deal/:token" element={<DealSigning />} />
                      <Route path="/about" element={<About />} />
                      <Route path="/trust" element={<Trust />} />
                      <Route path="/brand" element={<BrandGuide />} />
                      <Route path="/print/sticker/:templateId" element={<StickerPrint />} />
                      <Route path="/print/vehicle-qr/:vin" element={<VehicleQrPrint />} />
                      <Route path="/print/qr-batch" element={<PrintQrBatch />} />
                      <Route path="/print/test-label" element={<StickerTestLabel />} />
                      <Route path="/dev/hero-preview" element={<DevHeroPreview />} />
                      <Route path="/dev/saturday-preview" element={<DevSaturdayPreview />} />
                      <Route path="/dev/connecticut-smoke-test" element={<DevConnecticutSmokeTest />} />
                      <Route path="/dev/prep-mobile-preview" element={<DevPrepMobilePreview />} />
                      <Route path="/dev/factory-sticker-preview" element={<FactoryStickerWorkspace fixture />} />
                      <Route path="/dev/theme-lab" element={<ThemeLab />} />
                      {LifecycleDesignFixture && <Route path="/lifecycle/design-fixture/:screen" element={<LifecycleDesignFixture />} />}
                      {InstantStickerFixture && <Route path="/instant-sticker-fixture/:screen?" element={<InstantStickerFixture />} />}
                      <Route path="/q/:token" element={<QrRedirect />} />

                      <Route element={<GatedLayout />}>
                        <Route path="/addendum" element={<Index />} />
                        <Route path="/create" element={<CreateHub />} />
                        {/* Home resolves per role. The named routes stay
                            reachable so a GM can open the service board
                            directly, and so a deep link keeps working. */}
                        <Route path="/dashboard" element={<HomeRoute />} />
                        <Route path="/home/gm" element={<GmHome />} />
                        <Route path="/home/sales" element={<SalesManagerHome />} />
                        <Route path="/home/used-cars" element={<UsedCarManagerHome />} />
                        <Route path="/home/service" element={<ServiceManagerHome />} />
                        <Route path="/home/technician" element={<TechnicianHome />} />
                        <Route path="/home/vendor" element={<VendorHome />} />
                        <Route path="/service-desk" element={<ServiceWriterDesk />} />
                        {/* Customers supersedes Leads. /leads still resolves so
                            existing bookmarks and emailed links keep working. */}
                        <Route path="/customers" element={<Leads />} />
                        <Route path="/customers/:id" element={<CustomerRecord />} />
                        <Route path="/deals" element={<DealsPage />} />
                        <Route path="/deals/:id" element={<DealDetailPage />} />
                        <Route path="/invoices" element={<InstallerInvoicesPage />} />
                        <Route path="/dashboard/classic" element={<ProcessDashboard />} />
                        <Route path="/dashboard/qr-analytics" element={<QrAnalytics />} />
                        <Route path="/dashboard/reports" element={<Reports />} />
                        <Route path="/dashboard/document-review" element={<DocumentReview />} />
                        {/* Setup folded into Admin Home; the route stays so old links don't 404. */}
                        <Route path="/setup" element={<Navigate to="/admin?tab=home" replace />} />
                        <Route path="/queue" element={<QueueRoute />} />
                        <Route path="/leads" element={<Leads />} />
                        <Route path="/titles" element={<ComplianceTabRedirect tab="titles" />} />
                        <Route path="/inventory" element={<Inventory />} />
                        <Route path="/inventory-v2" element={<InventoryCommandCenterV2 />} />
                        <Route path="/dashboard-legacy" element={<Navigate to="/dashboard" replace />} />
                        <Route path="/vehicle-file/:id" element={<VehicleFile />} />
                        <Route path="/autospy/*" element={<AutospyRoutes />} />
                        <Route path="/vehicle-file/:id/documents/:docId" element={<DocumentApprovalPage />} />
                        <Route path="/factory-sticker/:vehicleId" element={<FactoryStickerWorkspace />} />
                        <Route path="/window-sticker-studio" element={<WindowStickerStudio />} />
                        <Route path="/inventory-intelligence" element={<InventoryIntelligence />} />
                        {/* "New Car Sticker" was ambiguous — it could mean a
                            manufacturer reproduction or a dealer addendum. The
                            route redirects to the studio that produces the
                            manufacturer document, carrying any vehicle the
                            caller had already selected. */}
                        <Route path="/new-car-sticker" element={<NewCarStickerRedirect />} />
                        <Route path="/admin" element={<AdminV2 />} />
                        {ADMIN_CHILD_ROUTE_ELEMENTS.map((r) => (
                          <Route key={r.path} path={r.path} element={r.element} />
                        ))}
                        <Route path="/admin/smoke-test" element={<AdminSmokeTest />} />
                        <Route path="/admin/design-system/addendum-icons" element={<AddendumIconLibrary />} />
                        <Route path="/addendum-label/:id" element={<AddendumLabelPrint />} />
                        <Route path="/admin/certification-history" element={<AdminCertificationHistory />} />
                        <Route path="/admin/inventory-sync" element={<InventorySyncCenter />} />
                        <Route path="/admin/command-center" element={<CommandCenter />} />
                        <Route path="/admin/exceptions" element={<InventoryExceptions />} />
                        <Route path="/admin/source-authority" element={<SourceAuthoritySettings />} />
                        <Route path="/admin/description-voice" element={<DescriptionVoiceSettings />} />
                        <Route path="/admin/website-embed" element={<WebsiteEmbed />} />
                        <Route path="/admin/specs-backfill" element={<AdminSpecsBackfillOne />} />
                        <Route path="/saved" element={<SavedAddendums />} />
                        <Route path="/signed" element={<SavedAddendums stage="signed" />} />
                        <Route path="/delivered" element={<SavedAddendums stage="delivered" />} />
                        <Route path="/returns" element={<SavedAddendums stage="returns" />} />
                        <Route path="/signatures" element={<SignatureQueue /> } />
                        <Route path="/trade-up" element={<TradeUpSticker />} />
                        <Route path="/used-car-sticker" element={<UsedCarSticker />} />
                        <Route path="/sticker-studio" element={<StickerStudio />} />
                        <Route path="/sticker-studio/customize/:templateId" element={<StickerStudioCustomize />} />
                        <Route path="/sticker-studio/:templateId" element={<StickerStudioGenerator />} />
                        {/* The legacy builder stays reachable so saved work is
                            never stranded; only its ambiguous name is retired. */}
                        <Route path="/new-car-sticker-legacy" element={<NewCarSticker />} />
                        <Route path="/cpo-sheet" element={<CpoSheet />} />
                        <Route path="/compliance" element={<ComplianceCenter />} />
                        <Route path="/compliance/price-review/:vin" element={<PriceReviewPage />} />
                        <Route path="/compliance/vin-defense/:vin" element={<VinDefensePage />} />
                        <Route path="/compliance-center" element={<ComplianceTabRedirect tab="issues" />} />
                        {/* Fleet operations is the primary description surface; the
                            manual studio stays available as an authorized override. */}
                        <Route path="/description-operations" element={<DescriptionOperations />} />
                        <Route path="/description-intelligence/:vehicleId" element={<DescriptionIntelligence />} />
                        <Route path="/description-studio" element={<DescriptionStudio />} />
                        <Route path="/description-writer" element={<Navigate to="/description-operations" replace />} />
                        {/* Per-vehicle command surfaces. Each renders a
                            pick-a-vehicle empty state when reached bare. */}
                        <Route path="/command-center" element={<OperationsCommandCenter />} />
                        <Route path="/instant-sticker" element={<InstantSticker />} />
                        <Route path="/admin/instant-sticker" element={<InstantStickerAdmin />} />
                        <Route path="/vin-command" element={<VinCommandCenter />} />
                        <Route path="/vin-command/:vehicleId" element={<VinCommandCenter />} />
                        {/* Fleet-level intake queue; per-vehicle authorization
                            detail keeps the :vehicleId route below. */}
                        <Route path="/get-ready-command" element={<ManagerIntake />} />
                        <Route path="/get-ready-command/:vehicleId" element={<GetReadyCommand />} />
                        <Route path="/print-center" element={<DocumentsPrintCenter />} />
                        <Route path="/print-center/:vehicleId" element={<DocumentsPrintCenter />} />
                        <Route path="/add-inventory" element={<SaveCarInventory />} />
                        {/* VIN check-in for vendor, service and detail. The
                            printed per-vehicle QR links (/install, /inspect,
                            /ready) stay live; this is the surface for someone
                            standing at the car with no link in hand. */}
                        <Route path="/check-in" element={<CheckIn />} />
                        <Route path="/prep" element={<PrepSignOff />} />
                        <Route path="/prep/:vin" element={<PrepMobile />} />
                        <Route path="/recon" element={<ReconBoard />} />
                        <Route path="/recon/estimates/:id" element={<ReconEstimateDetailPage />} />
                        <Route path="/service" element={<ServiceDesk />} />
                        <Route path="/service/approvals" element={<ServiceApprovals />} />
                        {/* The ONE shared vehicle workspace; the Service QR
                            resolves through /service/scan to the same screen. */}
                        <Route path="/service/vehicle/:vin" element={<ServiceVehicleWorkspace />} />
                        <Route path="/service/scan/:token" element={<ServiceScan />} />
                        <Route path="/service/settings" element={<ServiceSettings />} />
                        <Route path="/ready-board" element={<ReadyBoard />} />
                        <Route path="/print-queue" element={<PrintQueue />} />
                        <Route path="/lot-addendums" element={<LotAddendums />} />
                        {/* Pilot-gated (lot_addendums_pilot) live lifecycle views; read-only, actions open the existing workflow screens. */}
                        <Route path="/lifecycle/showroom" element={<ShowroomDesk />} />
                        <Route path="/lifecycle/vehicle/:vehicleId" element={<VehicleJourney />} />
                        <Route path="/lifecycle/vehicle/:vehicleId/:step" element={<VehicleJourney />} />
                        <Route path="/k208/:vin" element={<K208Document />} />
                        <Route path="/service-inspection" element={<ServiceInspection />} />
                        <Route path="/service-inspection/:qrToken" element={<ServiceInspection />} />
                      </Route>

                      <Route element={<AdminLayout />}>
                        <Route path="/platform-admin" element={<PlatformAdmin />} />
                        <Route path="/platform-admin/tenants/:tenantId" element={<PlatformTenantDetail />} />
                        <Route path="/platform-admin/members/:memberId" element={<PlatformMemberDetail />} />
                        <Route path="/platform-console/*" element={<PlatformConsole />} />
                        <Route path="/autospy-studio/*" element={<AutospyStudio />} />
                      </Route>

                      {/* Development only: deterministic Administration screens
                          for the visual parity harness. Never in a production bundle. */}
                      {import.meta.env.DEV && (
                        <Route path="/admin/design-fixture/:screen" element={AdminDesignFixture ? <AdminDesignFixture /> : null} />
                      )}
                      {import.meta.env.DEV && (
                        <Route path="/autospy-fixture/*" element={AutospyDesignFixture ? <AutospyDesignFixture /> : null} />
                      )}
                      {import.meta.env.DEV && (
                        <Route path="/platform-console-fixture/:screen" element={ConsoleDesignFixture ? <ConsoleDesignFixture /> : null} />
                      )}
                      {import.meta.env.DEV && (
                        <Route path="/autospy-studio-fixture/*" element={StudioDesignFixture ? <StudioDesignFixture /> : null} />
                      )}
                      {DealerCommandFixture && <Route path="/autospy-dealer-fixture" element={<DealerCommandFixture />} />}
                      <Route
                        path="/autospy-national-preview/*"
                        element={
                          <AdminGate>
                            <Suspense fallback={<BodyLoader />}>
                              <AutospyNationalPreview />
                            </Suspense>
                          </AdminGate>
                        }
                      />
                      <Route
                        path="/autospy-national-demo/*"
                        element={
                          <AdminGate>
                            <Suspense fallback={<BodyLoader />}>
                              <AutospyNationalPreview source="demo" />
                            </Suspense>
                          </AdminGate>
                        }
                      />

                    <Route path="*" element={<NotFound />} />
                  </Routes>
                </Suspense>
                <GlobalLegalFooter />
              </BrowserRouter>
            </AuditProvider>
          </DealerSettingsProvider>
        </TenantProvider>
      </AuthProvider>
    </TooltipProvider>
    </MotionConfig>
  </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
