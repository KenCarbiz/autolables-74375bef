import { PreviewStage } from "../PreviewStage";
import { PhoneArt, ProductViewSelector } from "../ProductViewSelector";
import {
  Benefits,
  Callout,
  CtaBand,
  EvidenceRow,
  Icon,
  InfoDialogButton,
  Intro,
  ProductTop,
  SiteV3Seo,
  Split,
  Tag,
} from "../primitives";
import { siteV3Assets, siteV3Routes } from "../routes";
import "../choices-records-marketpass.css";

function RecordPacketUI() {
  return (
    <>
      <ProductTop title="Vehicle evidence record" />
      <div className="ui-pad">
        <div className="ui-title">
          <div>
            <span className="micro">SAMPLE SILVER SUV · AL001</span>
            <h3>The record behind the transaction.</h3>
          </div>
          <Tag>Sample packet</Tag>
        </div>
        <div className="record-summary">
          <div>
            <b>4</b>
            <span>Document versions</span>
          </div>
          <div>
            <b>3</b>
            <span>Install records</span>
          </div>
          <div>
            <b>2</b>
            <span>Product decisions</span>
          </div>
        </div>
        <div className="record-lines">
          <EvidenceRow
            icon="file"
            title="Reviewed document set"
            sub="Version 03 · presented with the customer price"
            status="On file"
          />
          <EvidenceRow
            icon="camera"
            title="Installer evidence"
            sub="Photos, installer identity and sign-off"
            status="Linked"
            tone="green"
          />
          <EvidenceRow
            icon="pen"
            title="Customer decisions"
            sub="Included items acknowledged · optional elections retained"
            status="Recorded"
            tone="blue"
          />
          <EvidenceRow
            icon="payment"
            title="Advertised-price evidence"
            sub="Dealer page observation · source and time retained"
            status="Observed"
          />
          <EvidenceRow
            icon="shield"
            title="Export manifest"
            sub="Content hashes for comparison with retained originals"
            status="SHA-256"
          />
        </div>
        <div className="record-bottom">
          <Icon name="clock" />
          Changes and document versions stay attributable.
        </div>
      </div>
    </>
  );
}

export default function RecordsV3() {
  return (
    <main className="page detail records">
      <SiteV3Seo
        title="Records & FTC Alignment — AutoLabels"
        description="Keep reviewed document versions, observed price evidence, installation records and customer decisions together in a documented record that supports review."
        path={siteV3Routes.records}
      />
      <Intro eyebrow="RECORDS & FTC ALIGNMENT" title="The record behind the transaction.">
        Bring the reviewed documents, price evidence, installation records and customer choices together.
      </Intro>
      <Split
        className="proof-split"
        copy={
          <>
            <Benefits
              items={[
                ["layers", "Retain the reviewed version", "Connect the signature and choices to the actual document."],
                [
                  "camera",
                  "Keep supporting evidence close",
                  "Installation records and observed price evidence stay with the vehicle.",
                ],
                [
                  "shield",
                  "Retrieve a reviewable packet",
                  "Organize evidence and a content-hash manifest for later review.",
                ],
              ]}
            />
            <Callout title="Designed to support FTC-aligned workflows.">
              A documented record supports review; it does not guarantee compliance or a legal outcome.
            </Callout>
            <InfoDialogButton
              label="Explore the record safeguards"
              title="A reviewable record, not a guaranteed outcome."
            >
              Retain the reviewed document, customer decisions and supporting evidence. Content hashes support
              comparison against retained originals. Hashes alone do not establish immutable storage or guarantee legal
              defensibility.
            </InfoDialogButton>
          </>
        }
      >
        <ProductViewSelector
          artTab="Vehicle checks"
          uiTab="Record packet"
          art={
            <PhoneArt
              src={siteV3Assets.phones.records}
              alt="Illustrative AutoLabels vehicle checks iPhone preview"
              label="VEHICLE DATA RECORD"
            />
          }
        >
          <PreviewStage label="Illustrative vehicle evidence record">
            <RecordPacketUI />
          </PreviewStage>
        </ProductViewSelector>
      </Split>
      <CtaBand
        title="Be ready to show the supporting record."
        sub="The document. The evidence. The actual customer decision."
      />
    </main>
  );
}
