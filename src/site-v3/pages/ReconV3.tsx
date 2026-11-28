import { CtaBand, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes, siteV3Titles } from "../routes";

export default function ReconV3() {
  return (
    <main className="page detail">
      <SiteV3Seo title={`${siteV3Titles.recon} — AutoLabels`} description="Used inventory and reconditioning workflow, from intake to retail readiness. Rolling out." path={siteV3Routes.recon} />
      <Intro eyebrow="USED INVENTORY & RECONDITIONING · ROLLING OUT" title={siteV3Titles.recon}>
        This page is being prepared.
      </Intro>
      <CtaBand title="Let’s connect your vehicle workflow." />
    </main>
  );
}
