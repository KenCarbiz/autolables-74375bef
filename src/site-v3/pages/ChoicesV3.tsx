import { useState } from "react";
import { PreviewStage } from "../PreviewStage";
import { PhoneArt, ProductViewSelector } from "../ProductViewSelector";
import {
  Benefits,
  Callout,
  CtaBand,
  EvidenceRow,
  FinePrint,
  InfoDialogButton,
  Intro,
  MoneyRow,
  ProductTop,
  SiteV3Seo,
  Split,
  Tag,
} from "../primitives";
import { siteV3Assets, siteV3Routes } from "../routes";
import "../choices-records-marketpass.css";

type Election = "accept" | "decline";

const optionalProducts = [
  { key: "interior", name: "Interior protection", price: 495, detail: "Additional interior coverage." },
  { key: "service", name: "Vehicle service contract", price: 1995, detail: "Coverage subject to contract terms." },
] as const;

type OptionalKey = (typeof optionalProducts)[number]["key"];

const usd = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function CustomerChoicesUI() {
  const [elections, setElections] = useState<Partial<Record<OptionalKey, Election>>>({});
  const decided = Object.keys(elections).length > 0;
  const selectedTotal = optionalProducts.reduce(
    (sum, item) => sum + (elections[item.key] === "accept" ? item.price : 0),
    0,
  );

  return (
    <>
      <ProductTop title="Customer price & choices" />
      <div className="ui-pad">
        <div className="ui-title">
          <div>
            <span className="micro">SAMPLE SILVER SUV · AL001</span>
            <h3>Clear price. Individual decisions.</h3>
          </div>
          <Tag tone="blue">Review in progress</Tag>
        </div>
        <div className="choice-grid">
          <div className="ui-card price-card">
            <span className="micro">TOTAL ADVERTISED PRICE</span>
            <strong className="price">$45,239</strong>
            <FinePrint>Includes installed equipment and $895 dealer doc fee.</FinePrint>
            <div className="included-summary">
              <MoneyRow label="Installed equipment included" value="$2,344" />
              <MoneyRow label="Dealer doc fee included" value="$895" />
            </div>
            <h4 className="included-title">Already included. Not charged again.</h4>
            <EvidenceRow
              icon="check"
              title="Ceramic + door protection + VIN etch"
              sub="Included equipment total: $2,344"
              status="Included"
              tone="green"
            />
            <FinePrint>Government-required tax, title and registration charges additional.</FinePrint>
          </div>
          <div>
            <h4>Optional additions</h4>
            <p className="ui-description">Not required to buy, lease or finance.</p>
            {optionalProducts.map((item) => (
              <div className="optional-product" key={item.key}>
                <div>
                  <b>{item.name}</b>
                  <strong>{usd(item.price)}</strong>
                </div>
                <p>{item.detail}</p>
                <div className="decisions" role="group" aria-label={`${item.name} decision`}>
                  {(["accept", "decline"] as const).map((election) => (
                    <button
                      key={election}
                      type="button"
                      aria-pressed={elections[item.key] === election}
                      onClick={() => setElections((current) => ({ ...current, [item.key]: election }))}
                    >
                      {election === "accept" ? "Accept" : "Decline"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="selection-total">
              <span>Selected optional additions</span>
              <b aria-live="polite">{usd(selectedTotal)}</b>
            </div>
            <FinePrint>
              {decided
                ? "Sample selections only. Not signed or saved."
                : "No optional items selected. Review each before signing."}
            </FinePrint>
          </div>
        </div>
      </div>
    </>
  );
}

export default function ChoicesV3() {
  return (
    <main className="page detail choices">
      <SiteV3Seo
        title="Customer Choices & Pricing — AutoLabels"
        description="Show what is already included in the advertised price, present genuine optional additions separately and record each customer decision."
        path={siteV3Routes.choices}
      />
      <Intro eyebrow="CUSTOMER CHOICES & PRICING" title="What’s included. What they choose.">
        Make the price clear, keep included equipment visible, and record each genuine optional decision.
      </Intro>
      <Split
        className="proof-split"
        copy={
          <>
            <Benefits
              items={[
                ["payment", "Start with the advertised total", "Include dealer-required charges in the prominent price."],
                [
                  "check",
                  "Acknowledge included equipment",
                  "Show the items already in that total without adding them twice.",
                ],
                [
                  "pen",
                  "Record optional acceptance",
                  "Present each additional product, price and accepted or declined choice.",
                ],
              ]}
            />
            <Callout title="Clarity before the signature.">
              The customer’s record should reflect the actual price and choices presented.
            </Callout>
            <InfoDialogButton label="Read the pricing safeguards" title="A clear price and a genuine choice.">
              Include mandatory dealer charges in the actual advertised total. Show included equipment without charging
              again. Separate genuinely optional additions and record affirmative customer decisions. Installation alone
              does not make an extra charge mandatory. The selections in this preview are illustrative and are not
              saved.
            </InfoDialogButton>
          </>
        }
      >
        <ProductViewSelector
          artTab="Customer copy"
          uiTab="Interactive choices"
          art={
            <PhoneArt
              src={siteV3Assets.phones.choices}
              alt="Illustrative AutoLabels customer copy iPhone preview"
              label="CUSTOMER PRICE & DISCLOSURE RECORD"
            />
          }
        >
          <PreviewStage
            label="Illustrative customer price and choices"
            note="Illustrative product interface · sample data · selections are not saved"
          >
            <CustomerChoicesUI />
          </PreviewStage>
        </ProductViewSelector>
      </Split>
      <CtaBand
        title="The price is clear. The choice is recorded."
        sub="Keep reviewed documents and customer decisions together."
      />
    </main>
  );
}
