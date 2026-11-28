import { Button, CtaBand, Icon, InfoDialogButton, Intro, SiteV3Seo } from "../primitives";
import { pricingPlans } from "../pricingPlans";
import { siteV3Routes } from "../routes";
import "../pricing.css";

export default function PricingV3() {
  return (
    <main className="page detail pricing">
      <SiteV3Seo
        title="Pricing — AutoLabels"
        description="Compare the AutoLabels platform areas. Final prices, allocations and module availability are confirmed with your store."
        path={siteV3Routes.pricing}
      />
      <Intro eyebrow="PLANS & PLATFORM SCOPE" title="The right workflow for your rooftop.">
        Compare the platform areas. Final prices, allocations and module availability are confirmed with your store.
      </Intro>
      <section className="plans" aria-label="Plans">
        {pricingPlans.map((plan) => (
          <article key={plan.key} className={plan.featured ? "plan featured" : "plan"}>
            <span className="eyebrow">{plan.eyebrow}</span>
            <h2>{plan.name}</h2>
            <p>{plan.summary}</p>
            <div className="price-pending">
              Confirm current pricing<span>Per rooftop · scope and limits apply</span>
            </div>
            <ul>
              {plan.features.map((feature) => (
                <li key={feature}>
                  <Icon name="check" />
                  {feature}
                </li>
              ))}
            </ul>
            <Button to={`${siteV3Routes.inquiry}?plan=${plan.key}`} secondary={!plan.featured}>
              Discuss {plan.name}
            </Button>
          </article>
        ))}
      </section>
      <div className="pricing-note">
        <Icon name="service" />
        <p>
          <b>Used inventory &amp; reconditioning is rolling out.</b> Confirm availability and plan inclusion separately.
        </p>
        <InfoDialogButton label="About this pricing preview" title="Commercial scope needs confirmation.">
          The previous $899 Pro screen price conflicts with earlier $999 commercial context. This version does not choose
          a price or approve new tier allocations. Confirm all inclusions, fees, limits, rollout availability and the
          authoritative commercial offer before publication.
        </InfoDialogButton>
      </div>
      <CtaBand
        title="Let’s configure the right platform for your store."
        sub="Documents, evidence and customer workflows—clearly scoped."
      />
    </main>
  );
}
