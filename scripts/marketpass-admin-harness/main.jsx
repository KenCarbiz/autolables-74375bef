// TEST ONLY. Mounts one real screen at a time for the screenshot run.
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MarketpassIntelligenceView from "@/pages/platformConsole/views/MarketpassIntelligenceView";
import MarketpassImagerySettingsView from "@/pages/admin/views/documents/MarketpassImagerySettingsView";
import MarketpassReviewPage from "@/pages/MarketpassReviewPage";
import "@/index.css";
import "@/styles/national-product.css";

const screen = new URLSearchParams(window.location.search).get("screen");
const page = screen === "console" ? <MarketpassIntelligenceView />
  : screen === "review" ? <MarketpassReviewPage />
  : (
    <div data-product-surface="dealer" className="min-h-screen bg-adm-workspace px-4 py-5 md:px-8">
      <div className="mx-auto max-w-[1180px]">
        <p className="text-[12px] text-adm-muted">Administration / Documents &amp; Service / MarketPASS Imagery Settings</p>
        <h1 className="mb-4 mt-1 text-[26px] font-bold leading-[34px] text-adm-ink">MarketPASS Imagery Settings</h1>
        <MarketpassImagerySettingsView />
      </div>
    </div>
  );

createRoot(document.getElementById("root")).render(
  <QueryClientProvider client={new QueryClient()}><BrowserRouter>{page}</BrowserRouter></QueryClientProvider>,
);
