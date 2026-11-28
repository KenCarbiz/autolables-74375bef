import { PreviewStage } from "../PreviewStage";
import {
  Benefits,
  Button,
  Callout,
  CtaBand,
  FinePrint,
  Icon,
  InfoDialogButton,
  Intro,
  ProductTop,
  SiteV3Seo,
  Split,
  Tag,
  type TagTone,
} from "../primitives";
import { siteV3Routes } from "../routes";
import "../recon.css";

const steps = ["Intake", "Estimate", "Approval", "Work", "Ready review"] as const;
const currentStep = 3;

const workItems: readonly { item: string; owner: string; amount: string; state: string; tone?: TagTone }[] = [
  { item: "Brake service", owner: "Service department", amount: "$640", state: "In progress", tone: "blue" },
  { item: "Detail & finish", owner: "Demo Detail", amount: "$340", state: "Scheduled" },
  { item: "Wheel refinish", owner: "Manager decision required", amount: "$300", state: "Deferred", tone: "amber" },
];

function ReconWorkflowUI() {
  return (
    <>
      <ProductTop title="Used inventory & reconditioning">
        <Tag tone="blue">Rolling out</Tag>
      </ProductTop>
      <div className="ui-pad">
        <div className="ui-title">
          <div>
            <span className="micro">SAMPLE WORKFLOW · INTERNAL DEALER VIEW</span>
            <h3>From intake to retail readiness.</h3>
          </div>
          <Tag>In preparation</Tag>
        </div>
        <div className="recon-metrics">
          <div>
            <span>Stock</span>
            <b>AL001</b>
          </div>
          <div>
            <span>Estimate</span>
            <b>$1,280</b>
          </div>
          <div>
            <span>Approved</span>
            <b>$980</b>
          </div>
          <div>
            <span>Preparation</span>
            <b>In progress</b>
          </div>
        </div>
        <div className="recon-steps" role="list" aria-label="Preparation steps">
          {steps.map((step, index) => (
            <span
              key={step}
              role="listitem"
              className={index < currentStep ? "complete" : index === currentStep ? "current" : undefined}
              aria-current={index === currentStep ? "step" : undefined}
            >
              <Icon name={index < currentStep ? "check" : "clock"} />
              <b>{step}</b>
            </span>
          ))}
        </div>
        <div className="recon-table" role="table" aria-label="Sample work items">
          <div className="table-header" role="row">
            <span role="columnheader">Work item / owner</span>
            <span role="columnheader">Amount</span>
            <span role="columnheader">State</span>
          </div>
          {workItems.map((row) => (
            <div key={row.item} role="row">
              <span role="cell">
                <b>{row.item}</b>
                <small>{row.owner}</small>
              </span>
              <span role="cell">{row.amount}</span>
              <span role="cell">
                <Tag tone={row.tone}>{row.state}</Tag>
              </span>
            </div>
          ))}
        </div>
        <div className="record-bottom">
          <Icon name="clock" />
          Retail readiness <Tag tone="amber">Awaiting final review</Tag>
        </div>
        <FinePrint>Internal preparation costs are not customer charges. Sample workflow only.</FinePrint>
      </div>
    </>
  );
}

export default function ReconV3() {
  return (
    <main className="page detail recon">
      <SiteV3Seo
        title="Used Inventory & Reconditioning — AutoLabels"
        description="Rolling out: connect used-vehicle intake, itemized estimates, manager decisions and preparation work to the same vehicle record, through a final ready review."
        path={siteV3Routes.recon}
      />
      <Intro eyebrow="USED INVENTORY & RECONDITIONING · ROLLING OUT" title="From intake to retail readiness.">
        Connect estimates, manager decisions and preparation work to the same vehicle record.
      </Intro>
      <Split
        copy={
          <>
            <Benefits
              items={[
                ["vehicle", "Start with the incoming vehicle", "Give managers a clear intake and preparation view."],
                ["payment", "Review the work and cost", "Track itemized estimates, approvals and deferred decisions."],
                ["users", "Coordinate the handoffs", "Keep service, detail and vendor work visible through final review."],
              ]}
            />
            <Callout title="Rolling out. Built around the vehicle.">
              Register your interest in the inventory and reconditioning workflow.
            </Callout>
            <Button to={`${siteV3Routes.inquiry}?interest=recon`}>Register rollout interest</Button>
            <InfoDialogButton label="Workflow details" title="An internal preparation workflow, rolling out.">
              The sample follows one used vehicle from intake through an itemized estimate, manager approve or defer
              decisions, assigned work with its owner and status, delays and holds such as awaiting parts or approval,
              and a final ready review. Readiness stays separate from availability, publication, signing and delivery.
              This is an internal dealer workflow, not retail customer inspection approval. Internal preparation costs,
              margin and manager notes stay internal; they are not customer charges and are not shown in MarketPASS.
              The module is rolling out: confirm availability and plan inclusion with your store.
            </InfoDialogButton>
          </>
        }
      >
        <PreviewStage label="Illustrative reconditioning workflow">
          <ReconWorkflowUI />
        </PreviewStage>
      </Split>
      <CtaBand
        title="Know what needs work. See what’s ready."
        sub="Keep preparation status separate from availability and publication."
      />
    </main>
  );
}
