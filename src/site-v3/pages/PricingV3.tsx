import { CtaBand, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes, siteV3Titles } from "../routes";

export default function PricingV3() {
  return (
    <main className="page detail">
      <SiteV3Seo title={`${siteV3Titles.pricing} — AutoLabels`} description="Compare the AutoLabels platform areas. Final prices, allocations and module availability are confirmed with your store." path={siteV3Routes.pricing} />
      <Intro eyebrow="PLANS & PLATFORM SCOPE" title={siteV3Titles.pricing}>
        This page is being prepared.
      </Intro>
      <CtaBand title="Let’s connect your vehicle workflow." />
    </main>
  );
}
