import { PreviewStage } from "../PreviewStage";
import { PhoneArt, ProductViewSelector } from "../ProductViewSelector";
import {
  Benefits,
  Button,
  Callout,
  CtaBand,
  EvidenceRow,
  FinePrint,
  Intro,
  MoneyRow,
  ProductTop,
  SiteV3Seo,
  Split,
  VehicleBanner,
} from "../primitives";
import { siteV3Assets, siteV3Routes } from "../routes";
import "../choices-records-marketpass.css";

function ShopperViewUI() {
  return (
    <>
      <ProductTop title="MarketPASS" />
      <VehicleBanner />
      <div className="ui-pad market-grid">
        <div>
          <span className="micro">TOTAL ADVERTISED PRICE</span>
          <strong className="price">$45,239</strong>
          <FinePrint>Includes installed equipment and $895 dealer doc fee.</FinePrint>
          <MoneyRow label="Base vehicle" value="$42,000" />
          <MoneyRow label="Installed equipment included" value="$2,344" />
          <MoneyRow label="Dealer doc fee included" value="$895" />
          <MoneyRow label="Total advertised price" value="$45,239" total />
          <FinePrint>Government-required charges additional.</FinePrint>
        </div>
        <div>
          <h3>Your vehicle. Clearly presented.</h3>
          <EvidenceRow icon="vehicle" title="Vehicle details" sub="Equipment and information for this vehicle" />
          <EvidenceRow icon="book" title="Documents" sub="Window sticker, Buyers Guide and supporting documents" />
          <EvidenceRow icon="shield" title="Source checks" sub="Unavailable in this demonstration" />
          <EvidenceRow icon="message" title="Ask your dealership" sub="A question, a visit or more information" />
          <span className="mock-button">Request a visit</span>
        </div>
      </div>
    </>
  );
}

export default function MarketPassV3() {
  return (
    <main className="page detail marketpass">
      <SiteV3Seo
        title="MarketPASS — AutoLabels"
        description="MarketPASS connects the sticker on the vehicle to a clear shopper experience with vehicle details, documents and next steps."
        path={siteV3Routes.marketpass}
      />
      <Intro eyebrow="MARKETPASS" title="The vehicle story. In their hands.">
        Connect the sticker on the vehicle to a clear shopper experience with documents and next steps.
      </Intro>
      <Split
        className="proof-split"
        copy={
          <>
            <Benefits
              items={[
                ["qr", "Connect print to digital", "Help shoppers move from the vehicle label to MarketPASS."],
                [
                  "file",
                  "Put the documents within reach",
                  "Present the vehicle information and available supporting documents.",
                ],
                ["message", "Keep the next step clear", "Give shoppers a way to ask a question or request a visit."],
              ]}
            />
            <Callout title="The shopper experience within AutoLabels.">
              Private recon costs, margins and internal notes stay outside the customer view.
            </Callout>
            <Button to={siteV3Routes.documents} secondary>
              Explore documents
            </Button>
          </>
        }
      >
        <ProductViewSelector
          artTab="Customer view"
          uiTab="Document view"
          art={
            <PhoneArt
              src={siteV3Assets.phones.home}
              alt="Illustrative AutoLabels MarketPASS customer view iPhone preview"
              label="MARKETPASS"
            />
          }
        >
          <PreviewStage label="Illustrative MarketPASS shopper view">
            <ShopperViewUI />
          </PreviewStage>
        </ProductViewSelector>
      </Split>
      <CtaBand title="A connected experience on every vehicle." sub="Clear vehicle information. A useful next step." />
    </main>
  );
}
