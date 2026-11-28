import { CtaBand, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes, siteV3Titles } from "../routes";

export default function ChoicesV3() {
  return (
    <main className="page detail">
      <SiteV3Seo title={`${siteV3Titles.choices} — AutoLabels`} description="Show what is included in the advertised price and record each optional customer decision." path={siteV3Routes.choices} />
      <Intro eyebrow="CUSTOMER CHOICES & PRICING" title={siteV3Titles.choices}>
        This page is being prepared.
      </Intro>
      <CtaBand title="Let’s connect your vehicle workflow." />
    </main>
  );
}
