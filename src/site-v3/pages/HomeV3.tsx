import { Link } from "react-router-dom";
import { PreviewStage } from "../PreviewStage";
import { PhoneArt, ProductViewSelector } from "../ProductViewSelector";
import { Button, CtaBand, Icon, ProductTop, SiteV3Seo, Tag, VehicleBanner, type IconName } from "../primitives";
import { siteV3Assets, siteV3Routes, type SiteV3RouteKey } from "../routes";

const capabilities: readonly [IconName, string, SiteV3RouteKey][] = [
  ["file", "Four document types", "documents"],
  ["camera", "Installation evidence", "installation"],
  ["pen", "Customer choices", "choices"],
  ["shield", "Connected records", "records"],
  ["vehicle", "MarketPASS", "marketpass"],
  ["service", "Inventory & recon", "recon"],
];

function ConnectedRecordUI() {
  return (
    <>
      <ProductTop title="Connected vehicle record">
        <Tag>Sample</Tag>
      </ProductTop>
      <VehicleBanner />
      <div className="ui-pad home-record">
        <div className="ui-title">
          <div>
            <span className="micro">ONE VEHICLE · SUPPORTING RECORD</span>
            <h3>From the lot to the customer.</h3>
          </div>
          <Tag tone="blue">In review</Tag>
        </div>
        <div className="home-proof-grid">
          <section className="ui-card">
            <h4>
              <Icon name="file" />
              Documents
            </h4>
            <p>
              Window sticker · Buyers Guide
              <br /> New + used dealer addendums
            </p>
            <div className="card-foot">
              Version history <Tag>On file</Tag>
            </div>
          </section>
          <section className="ui-card">
            <h4>
              <Icon name="camera" />
              Installation evidence
            </h4>
            <p>
              Photo, installer and signature
              <br /> linked to the vehicle.
            </p>
            <div className="card-foot">
              Ceramic protection <Tag tone="green">Reviewed</Tag>
            </div>
          </section>
          <section className="ui-card">
            <h4>
              <Icon name="pen" />
              Customer choices
            </h4>
            <p>
              Included equipment shown.
              <br /> Optional decisions recorded.
            </p>
            <div className="card-foot">
              Interior protection <Tag>Declined</Tag>
            </div>
          </section>
        </div>
        <div className="home-record-footer">
          <div>
            <span className="micro">TOTAL ADVERTISED PRICE</span>
            <strong>$45,239</strong>
          </div>
          <p>
            Equipment and doc fee included.
            <br /> Government-required charges additional.
          </p>
          <Link to={siteV3Routes.records}>Explore the vehicle record</Link>
        </div>
      </div>
    </>
  );
}

export default function HomeV3() {
  return (
    <main className="page home v3-home">
      <SiteV3Seo
        title="AutoLabels — Every vehicle. Clearly documented."
        description="Window stickers, FTC Buyers Guides and dealer addendums, installed-accessory evidence and clear customer choices, all connected to the vehicle."
        path={siteV3Routes.home}
      />
      <section className="home-hero">
        <div className="hero-copy">
          <span className="eyebrow">VEHICLE DOCUMENTS. EVIDENCE. CUSTOMER CHOICES.</span>
          <h1>
            Every vehicle.{" "}
            <br />
            Clearly documented.
          </h1>
          <p>
            Window stickers and addendums. Proof of installed accessories. Clear customer choices—all connected to
            the vehicle.
          </p>
          <div className="actions">
            <Button>Request a Demo</Button>
            <Button to={siteV3Routes.documents} secondary>
              See the workflow
            </Button>
          </div>
          <nav className="home-paths" aria-label="Platform areas">
            {capabilities.map(([icon, title, key]) => (
              <Link key={key} to={siteV3Routes[key]}>
                <Icon name={icon} />
                <span>{title}</span>
              </Link>
            ))}
          </nav>
          <span className="quiet">Designed to support FTC-aligned disclosure workflows.</span>
        </div>
        <ProductViewSelector
          artTab="MarketPASS"
          uiTab="Connected record"
          art={
            <PhoneArt
              src={siteV3Assets.phones.home}
              alt="Illustrative AutoLabels MarketPASS iPhone preview"
              label="MARKETPASS"
            />
          }
        >
          <PreviewStage label="Illustrative connected vehicle record">
            <ConnectedRecordUI />
          </PreviewStage>
        </ProductViewSelector>
      </section>
      <CtaBand
        title="The documents. The proof. The customer’s choice."
        sub="Used inventory & reconditioning is rolling out."
      />
    </main>
  );
}
