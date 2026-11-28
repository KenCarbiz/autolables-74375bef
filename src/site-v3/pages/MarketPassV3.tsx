import { CtaBand, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes, siteV3Titles } from "../routes";

export default function MarketPassV3() {
  return (
    <main className="page detail">
      <SiteV3Seo title={`${siteV3Titles.marketpass} — AutoLabels`} description="MarketPASS connects the sticker on the vehicle to a clear shopper experience with documents and next steps." path={siteV3Routes.marketpass} />
      <Intro eyebrow="MARKETPASS" title={siteV3Titles.marketpass}>
        This page is being prepared.
      </Intro>
      <CtaBand title="Let’s connect your vehicle workflow." />
    </main>
  );
}
