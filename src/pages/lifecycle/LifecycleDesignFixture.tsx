import type { ReactElement } from "react";
import "@fontsource/selawik/400.css";
import "@fontsource/selawik/600.css";
import "@fontsource/selawik/700.css";
import { useParams } from "react-router-dom";
import { AppRail } from "@/components/layout/AppRail";
import { navSectionsForViewer } from "@/components/layout/adminNav";
import { InstallationProofScreen } from "@/components/lifecycle/InstallationProofScreen";
import { InventoryDeskScreen, PrintWorkbenchScreen, ShowroomHeaderScreen } from "@/components/lifecycle/InventoryScreens";
import {
  DealDeliveryScreen,
  GetReadyScreen,
  InstallVerificationScreen,
  IntakeScreen,
  ManagerAuthorizationScreen,
  PrintReplacementScreen,
  RetailClearanceScreen,
} from "@/components/lifecycle/LifecycleScreens";
import {
  PolishOverviewScreen,
  PolishPrintBlockedScreen,
  PolishPrintReadyScreen,
  PolishTodayScreen,
} from "@/components/lifecycle/PolishScreens";
import type { FixtureChromeView } from "@/components/lifecycle/types";
import { AUTOSPY_SCHEMA, type StaffCapabilities } from "@/lib/autospy/contracts";
import { CHROME, FIXTURES, isScreenId, SCREEN_IDS, type ScreenId } from "./fixtures";

const ZERO_BADGES = { workQueue: 0, leads: 0, reconApprovals: 0, priceChangeReview: 0, complianceTasks: 0, returns: 0 };

const AUTOSPY_CAPS: StaffCapabilities = {
  schemaVersion: AUTOSPY_SCHEMA,
  available: true,
  setupRequired: false,
  plan: "autospy",
  oems: ["INFINITI"],
  canViewComparisons: true,
  canViewReports: true,
  canManageCompetitors: true,
  canManageRecipients: true,
  canRequestReview: true,
  canManageSubscription: true,
  canManageTerritory: false,
};

const RAIL_WIDTH = 229;
// The targets were drawn in Segoe UI; Selawik is its metric-compatible open stand-in where Segoe UI is absent.
const FONT_STACK = '"Segoe UI", Selawik, Arial, sans-serif';

function renderScreen(id: ScreenId): ReactElement {
  switch (id) {
    case "AutoLabels_Workspace_01_Inventory_Desk":
      return <InventoryDeskScreen view={FIXTURES[id]} />;
    case "AutoLabels_Workspace_02_Showroom_Header":
      return <ShowroomHeaderScreen view={FIXTURES[id]} />;
    case "AutoLabels_Workspace_03_Print_Workbench":
      return <PrintWorkbenchScreen view={FIXTURES[id]} />;
    case "AutoLabels_Workspace_04_Installation_Proof":
      return <InstallationProofScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_01_Intake":
      return <IntakeScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_02_Manager_Authorization":
      return <ManagerAuthorizationScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_03_Get_Ready":
      return <GetReadyScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_04_Install_Verification":
      return <InstallVerificationScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_05_Print_and_Replacement":
      return <PrintReplacementScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_06_Retail_Clearance":
      return <RetailClearanceScreen view={FIXTURES[id]} />;
    case "AutoLabels_Lifecycle_07_Deal_and_Delivery":
      return <DealDeliveryScreen view={FIXTURES[id]} />;
    case "AutoLabels_Polish_01_Today":
      return <PolishTodayScreen view={FIXTURES[id]} />;
    case "AutoLabels_Polish_02_Vehicle_Overview":
      return <PolishOverviewScreen view={FIXTURES[id]} />;
    case "AutoLabels_Polish_03_Print_Ready":
      return <PolishPrintReadyScreen view={FIXTURES[id]} />;
    case "AutoLabels_Polish_04_Print_Blocked":
      return <PolishPrintBlockedScreen view={FIXTURES[id]} />;
  }
}

function FixtureTopBar({ chrome }: { chrome: FixtureChromeView }) {
  return (
    <header className="flex h-[62px] items-center justify-between border-b border-[#e4e9e3] bg-white px-[28px]">
      <div className="flex items-center gap-[9px] font-bold">
        <span className="grid h-[30px] w-[31px] place-items-center rounded-[8px] bg-[#eaf0ff] text-[12px] text-[#1d46ae]">
          {chrome.rooftopInitials}
        </span>
        {chrome.rooftopName}
      </div>
      <div className="rounded-[20px] border border-[#e4e9e3] bg-[#f6f6f3] px-[11px] py-[5px] text-[12px] font-bold text-[#596a80]">
        {chrome.scenarioBadge}
      </div>
    </header>
  );
}

export default function LifecycleDesignFixture() {
  const { screen } = useParams<{ screen: string }>();
  if (!isScreenId(screen)) {
    return (
      <div className="p-8 text-sm">
        <p className="font-semibold">Unknown lifecycle fixture.</p>
        <p className="text-muted-foreground">Known screens: {SCREEN_IDS.join(", ")}.</p>
      </div>
    );
  }
  const chrome = CHROME[screen];
  const sections = navSectionsForViewer({
    role: "admin",
    isAdmin: true,
    badges: ZERO_BADGES,
    hasFeature: () => true,
    autospy: AUTOSPY_CAPS,
  });
  return (
    <div data-lifecycle-fixture={screen} data-product-surface="dealer" className="flex min-h-screen bg-[#f6f6f3]">
      <AppRail id="lifecycle-fixture-rail" sections={sections} pathname={chrome.railPath} width={RAIL_WIDTH} />
      <div
        className="min-w-0 flex-1 text-[15px] leading-[1.42] text-[#1b2b3b]"
        style={{ fontFamily: FONT_STACK }}
      >
        <FixtureTopBar chrome={chrome} />
        <main>{renderScreen(screen)}</main>
      </div>
    </div>
  );
}
