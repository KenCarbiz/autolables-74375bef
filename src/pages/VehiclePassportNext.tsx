import { useEffect, useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { MarketPassPage, type MarketPassAction } from "@/components/marketpass/MarketPassPage";
import { MP_LAYOUTS, mpLayoutChoice, type MarketPassLayoutId } from "@/components/marketpass/marketpass-layouts/config";
import { AssessmentCard } from "@/components/marketpass/marketpass-layouts/report";
import { usePublicListing } from "@/hooks/usePublicListing";
import { usePublishedWindowSticker } from "@/hooks/usePublishedWindowSticker";
import { trackCustomerCtaClicked, trackPassportOpened, trackWindowStickerScanned } from "@/lib/engagement/customerEngagement";
import { announcePassportRendered } from "@/lib/engagement/announceRendered";
import { usePassportEngagement } from "@/lib/passportEngagement";
import { toAutoFilmDisplay } from "@/components/marketpass/displayTypes";
import { buildMarketPassPageView, type MarketPassPageView } from "@/lib/marketPass/pageView";
import { previewMarketPassContract } from "@/lib/passport/marketPassPreview";
import { packetVisible } from "@/lib/packetModules";
import { buildPassportActionPath } from "@/lib/passportReturn";
import type { VehicleListing } from "@/hooks/useVehicleListing";
import { MOCK_LISTING, MOCK_NEW_2026, MOCK_SPARSE, MOCK_NEW_MSRP, MOCK_USED_FEE } from "./VehiclePassportV3";
import { MOCK_REVIEW_LISTING } from "./VehiclePassportVerification";
import "@/components/marketpass/preview.css";

const actionSections: Record<Exclude<MarketPassAction, "share">, string> = {
  schedule: "test-drive",
  hold: "reserve",
  trade: "trade",
  ask: "contact",
  financing: "todays-price",
};

const fixtures: Record<string, unknown> = {
  review: MOCK_REVIEW_LISTING,
  new2026: MOCK_NEW_2026,
  sparse: MOCK_SPARSE,
  newmsrp: MOCK_NEW_MSRP,
  usedfee: MOCK_USED_FEE,
};

function withPublishedSticker(page: MarketPassPageView, sticker: ReturnType<typeof usePublishedWindowSticker>["sticker"]): MarketPassPageView {
  if (!sticker?.pdfUrl || !page.documents) return page;
  return {
    ...page,
    documents: {
      ...page.documents,
      windowSticker: {
        title: "Window Sticker",
        description: "Published vehicle window sticker.",
        verifiedLabel: "Published document",
        format: "PDF",
        updatedAt: sticker.publishedAt,
        updatedDisplay: null,
        pdfUrl: sticker.pdfUrl,
        thumbnailUrl: sticker.thumbnailUrl,
        ctaLabel: "View Window Sticker",
      },
    },
  };
}

// MarketPASS reports its open only once the vehicle is drawn. Module-level: the page's effect depends on it.
const announceOpen = (kind: string) => {
  if (kind === "marketpass_open") announcePassportRendered("marketpass");
};

export default function VehiclePassportNext({ customer = false }: { customer?: boolean } = {}) {
  const { slug = "" } = useParams<{ slug: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [shareStatus, setShareStatus] = useState("");
  const fixture = !customer && (search.get("preview") === "1" || search.has("showcase"));
  const scenario = search.get("scenario") || "used";
  const previewData = (fixtures[scenario] ?? MOCK_LISTING) as VehicleListing;
  const layoutParam = search.get("mpLayout");
  const { listing, marketpass, marketPassPage, marketPassPilot, loading, rateLimited } = usePublicListing(slug, {
    preview: fixture, previewData, marketPassPage: !customer,
  });
  const { layout, theme } = customer
    ? mpLayoutChoice(marketPassPilot)
    : { layout: layoutParam === "classic" ? null : (MP_LAYOUTS.find((item) => item.id === layoutParam)?.id ?? "01-overview"),
      theme: mpLayoutChoice({ layout: null, theme: search.get("mpTheme") ?? "light" }).theme };
  const { sticker } = usePublishedWindowSticker(listing?.slug, !fixture && packetVisible(listing, "oemSticker"));

  const assessment = useMemo(() => {
    if (!listing) return null;
    if (!fixture) return marketpass ?? null;
    const sample = previewMarketPassContract(scenario);
    return { ...sample, vehicle: { ...sample.vehicle, vin: listing.vin } };
  }, [listing, fixture, scenario, marketpass]);

  const view = useMemo(() => {
    if (!listing) return null;
    const page = fixture
      ? buildMarketPassPageView(listing, { assessment, nowMs: Date.parse("2026-12-01T12:00:00Z") })
      : marketPassPage;
    return page ? withPublishedSticker(page, sticker) : null;
  }, [listing, marketPassPage, fixture, assessment, sticker]);

  const displayAssessment = useMemo(() => toAutoFilmDisplay(assessment), [assessment]);
  // The MarketPASS pilot is a shopper page like the Governed passport, so it reports the same open and
  // the same per-module dwell, tagged with its own version. Never for a dealer's preview or fixture.
  const countsAsShopper = customer && !fixture && !!listing;
  useEffect(() => {
    if (!countsAsShopper || !listing) return;
    let viaQr = false;
    try { viaQr = sessionStorage.getItem("al_visit_src") === "qr"; } catch { /* ignore */ }
    const base = {
      storeId: listing.store_id, vehicleId: listing.id, vin: listing.vin,
      metadata: { passport_version: "marketpass", marketpass_layout: layout ?? "classic" },
    };
    (viaQr ? trackWindowStickerScanned(base) : trackPassportOpened(base));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countsAsShopper, listing?.id]);
  usePassportEngagement(listing?.slug || slug, null, countsAsShopper);
  const dealer = view?.header?.dealerName || "AutoLabels";
  const currentSlug = listing?.slug || slug;
  const legacyPath = `/v/${encodeURIComponent(currentSlug)}${fixture ? `?preview=1&scenario=${encodeURIComponent(scenario)}` : ""}`;
  const returnTo = `${location.pathname}${location.search}`;

  const action = async (kind: MarketPassAction) => {
    if (kind === "share") {
      const url = new URL(legacyPath, window.location.origin).href;
      try {
        if (navigator.share) await navigator.share({ title: "MarketPASS", url });
        else {
          await navigator.clipboard.writeText(url);
          setShareStatus("Link copied");
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) setShareStatus("Could not share this link");
      }
      return;
    }
    if (!listing) return;
    if (!fixture) {
      trackCustomerCtaClicked({
        storeId: listing.store_id, vehicleId: listing.id, vin: listing.vin,
        source: "passport", surface: "vehicle_passport",
        metadata: { cta: kind, passport_version: customer ? "marketpass" : "next" },
      });
    }
    const target = new URL(buildPassportActionPath(currentSlug, actionSections[kind], returnTo, fixture), window.location.origin);
    if (fixture) target.searchParams.set("scenario", scenario);
    navigate(target.pathname + target.search);
  };

  const select = (key: string, value: MarketPassLayoutId | "classic" | "light" | "dark" | "auto") => {
    setSearch((current) => {
      const next = new URLSearchParams(current);
      next.set(key, value);
      return next;
    }, { replace: true });
  };

  return (
    <main className="al-mp-preview" data-preview-theme={theme}>
      <Helmet>
        <title>{customer && view?.hero?.identity.title ? `${view.hero.identity.title} | MarketPASS` : "MarketPASS preview | AutoLabels"}</title>
        {!customer && <meta name="robots" content="noindex, nofollow" />}
      </Helmet>
      <MarketPassPage
        view={view}
        status={loading ? "loading" : view ? "ready" : "unavailable"}
        assessment={displayAssessment}
        ratings={displayAssessment ? <AssessmentCard mp={displayAssessment} /> : null}
        title="MarketPASS" byline="powered by AutoLabels" fallbackDealer={dealer}
        onClose={() => navigate(customer ? `/v3/${encodeURIComponent(currentSlug)}${location.search}` : legacyPath)}
        onAction={(kind) => { void action(kind); }}
        layout={layout} theme={theme} standalone
        onTrack={countsAsShopper ? announceOpen : undefined}
      />
      {rateLimited && <p className="al-mp-message" role="status">Too many requests. Please wait a minute and try again.</p>}
      {shareStatus && <p className="al-mp-message" role="status">{shareStatus}</p>}
      {!customer && search.get("controls") !== "0" && (
        <aside className="al-mp-controls" aria-label="MarketPASS preview settings">
          <label>Layout <select value={layout ?? "classic"} onChange={(event) => select("mpLayout", event.target.value as MarketPassLayoutId | "classic")}>
            {MP_LAYOUTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            <option value="classic">Classic</option>
          </select></label>
          <label>Theme <select value={search.get("mpTheme") === "auto" ? "auto" : theme} onChange={(event) => select("mpTheme", event.target.value === "dark" || event.target.value === "auto" ? event.target.value : "light")}>
            <option value="light">Light</option><option value="dark">Dark</option><option value="auto">Match device</option>
          </select></label>
          {fixture && <span>Sample vehicle</span>}
        </aside>
      )}
    </main>
  );
}
