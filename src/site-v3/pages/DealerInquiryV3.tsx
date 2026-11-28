import { Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes, siteV3Titles } from "../routes";

export default function DealerInquiryV3() {
  return (
    <main className="page detail">
      <SiteV3Seo title={`${siteV3Titles.inquiry} — AutoLabels`} description="Tell us where your store wants to start with AutoLabels." path={siteV3Routes.inquiry} />
      <Intro eyebrow="DEALER INQUIRY" title={siteV3Titles.inquiry}>
        This page is being prepared.
      </Intro>
    </main>
  );
}
