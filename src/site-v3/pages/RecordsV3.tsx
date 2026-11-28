import { CtaBand, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes, siteV3Titles } from "../routes";

export default function RecordsV3() {
  return (
    <main className="page detail">
      <SiteV3Seo title={`${siteV3Titles.records} — AutoLabels`} description="Reviewed documents, installation evidence and customer decisions kept together for the vehicle." path={siteV3Routes.records} />
      <Intro eyebrow="RECORDS & FTC ALIGNMENT" title={siteV3Titles.records}>
        This page is being prepared.
      </Intro>
      <CtaBand title="Let’s connect your vehicle workflow." />
    </main>
  );
}
