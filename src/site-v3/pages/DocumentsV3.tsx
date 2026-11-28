import { DocumentSelector } from "../DocumentShowcase";
import { Benefits, CtaBand, InfoDialogButton, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes } from "../routes";

export default function DocumentsV3() {
  return (
    <main className="page detail documents">
      <SiteV3Seo
        title="Documents & Stickers — AutoLabels"
        description="Used-car window stickers, the official FTC Buyers Guide, and new- and used-car dealer addendums, connected to the vehicle record and customer workflow."
        path={siteV3Routes.documents}
      />
      <Intro eyebrow="DOCUMENTS & STICKERS" title="The right document. For every vehicle.">
        Four distinct document types, connected to the vehicle record and customer workflow.
      </Intro>
      <section className="document-layout">
        <DocumentSelector />
        <div className="document-story">
          <span className="eyebrow">CLEARLY DEFINED</span>
          <h2>
            One record.
            <br /> The correct forms.
          </h2>
          <Benefits
            items={[
              ["vehicle", "Merchandise the vehicle", "A professional used-car equipment and price summary."],
              ["file", "Present added equipment", "New- and used-car addendums with clear price treatment."],
              ["book", "Keep the Buyers Guide distinct", "Use the prescribed form and applicable warranty version."],
            ]}
          />
          <InfoDialogButton label="Document and print safeguards" title="The documents stay distinct.">
            Used-car window stickers and dealer addendums are supplemental documents. The official Buyers Guide has
            prescribed formatting, warranty, display and final-copy requirements. Use applicable state alternatives.
            Supplemental marketing documents do not replace it. The previews on this page are marketing illustrations,
            not production print masters.
          </InfoDialogButton>
        </div>
      </section>
      <CtaBand title="Start with the right document." sub="Connect the supporting evidence and customer record." />
    </main>
  );
}
