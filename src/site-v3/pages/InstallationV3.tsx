import { PreviewStage } from "../PreviewStage";
import {
  Benefits,
  Callout,
  CtaBand,
  Icon,
  InfoDialogButton,
  Intro,
  ProductTop,
  SiteV3Seo,
  Split,
  Tag,
  VehicleBanner,
} from "../primitives";
import { siteV3Assets, siteV3Routes } from "../routes";

function InstallationRecordUI() {
  return (
    <>
      <ProductTop title="Installation record" />
      <VehicleBanner />
      <div className="ui-pad">
        <div className="ui-title">
          <div>
            <span className="micro">CERAMIC PROTECTION · SAMPLE RECORD</span>
            <h3>The evidence behind the installed claim.</h3>
          </div>
          <Tag tone="green">Reviewed</Tag>
        </div>
        <div className="install-grid">
          <div className="evidence-photo">
            <img
              src={siteV3Assets.sampleVehicle}
              width={1672}
              height={941}
              alt="Illustrative vehicle image, not actual installation proof"
            />
            <span>
              <Icon name="camera" />
              Illustrative evidence image
            </span>
          </div>
          <div>
            <div className="data-pair">
              <span>Installer / company</span>
              <b>Alex Morgan · Demo Detail</b>
            </div>
            <div className="data-pair">
              <span>Evidence submitted by installer</span>
              <b>Nov 27, 2026 · 10:42 AM</b>
            </div>
            <div className="data-pair">
              <span>Vehicle / product</span>
              <b>AL001 · Ceramic protection</b>
            </div>
            <div className="signature">
              <span>Installer signature</span>
              <b>Alex Morgan</b>
              <small>Demonstration signature</small>
            </div>
          </div>
        </div>
        <div className="record-bottom">
          <Icon name="shield" />
          Reviewed by manager · Nov 27, 2:05 PM
          <Tag tone="blue">Linked to vehicle</Tag>
        </div>
      </div>
    </>
  );
}

export default function InstallationV3() {
  return (
    <main className="page detail installation">
      <SiteV3Seo
        title="Installation Verification — AutoLabels"
        description="Connect each installed accessory, the installer and the supporting evidence to the right vehicle, and keep submitted evidence separate from reviewed verification."
        path={siteV3Routes.installation}
      />
      <Intro eyebrow="INSTALLATION VERIFICATION" title="Show the work behind the claim.">
        Connect the accessory, the installer and the supporting evidence to the right vehicle.
      </Intro>
      <Split
        copy={
          <>
            <Benefits
              items={[
                ["camera", "Capture the evidence", "Attach a photo and installer details to the vehicle record."],
                ["pen", "Record who did the work", "Keep the installer’s sign-off and installation time together."],
                ["shield", "Make review visible", "Separate submitted proof from reviewed verification."],
              ]}
            />
            <Callout title="Installed and included are different facts.">
              Record the work separately from how the accessory is priced.
            </Callout>
            <InfoDialogButton label="Explore the evidence fields" title="Evidence supports the installed claim.">
              The sample shows an installer, vehicle/product, submission time, photo, signature and a separate review
              step. Submitted evidence and reviewed verification must be distinct. A demonstration image is not actual
              proof. Validate persisted evidence and server-side requirements before production claims.
            </InfoDialogButton>
          </>
        }
      >
        <PreviewStage label="Illustrative installation record">
          <InstallationRecordUI />
        </PreviewStage>
      </Split>
      <CtaBand
        title="A stronger record starts with the work."
        sub="From installer evidence to the customer’s reviewed document."
      />
    </main>
  );
}
