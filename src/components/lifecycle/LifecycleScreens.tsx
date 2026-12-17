import {
  BlockHead,
  Card,
  FactStrip,
  NextHandoff,
  PageTitle,
  PhaseStepper,
  SquareIcon,
  StatusPill,
} from "./primitives";
import type {
  AuthorizationView,
  BlockItem,
  DealDeliveryView,
  GetReadyView,
  InstallVerificationView,
  IntakeView,
  LifecycleBlock,
  LifecycleScreenView,
  PrintReplacementView,
  RetailClearanceView,
} from "./types";

const ROW_RULE = "border-b border-[#e4e9e3]";
const SMALL = "block text-[12px] text-[#596a80]";

function Item({ item }: { item: BlockItem }) {
  switch (item.kind) {
    case "task":
      return (
        <div className={`flex items-center gap-[8px] py-[9px] text-[14px] ${ROW_RULE}`}>
          <SquareIcon glyph={item.glyph} size={34} glyphSize={19} />
          <span>
            <strong>{item.title}</strong>
            <small className="block text-[11px] text-[#596a80]">{item.detail}</small>
          </span>
          <StatusPill status={item.status} className="ml-auto" />
        </div>
      );
    case "fact":
      return (
        <div className={`flex justify-between gap-[9px] py-[8px] text-[13px] ${ROW_RULE}`}>
          <span className="text-[#596a80]">{item.label}</span>
          <strong>{item.value}</strong>
        </div>
      );
    case "notice":
      return (
        <div className="mb-[3px] mt-[10px] rounded-[7px] bg-[#eaf0ff] px-[10px] py-[9px] text-[#1d46ae]">
          <strong>{item.title}</strong>
          <small className={`${SMALL} mt-[3px]`}>{item.body}</small>
        </div>
      );
    case "events":
      return (
        <ol className="m-0 list-none p-0">
          {item.events.map((event) => (
            <li key={`${event.time}-${event.text}`} className={`flex items-baseline gap-[10px] py-[10px] text-[13px] ${ROW_RULE}`}>
              <time className="min-w-[67px] font-bold text-[#1d46ae]">{event.time}</time>
              <span>{event.text}</span>
            </li>
          ))}
        </ol>
      );
    case "preview":
      return (
        <div className="rounded-[6px] border border-b-[#d6dfea] border-l-[#d6dfea] border-r-[#d6dfea] border-t-[5px] border-t-[#162638] bg-white p-[15px] shadow-[0_3px_13px_#1b2b3b10]">
          <strong>{item.brand}</strong>
          <p className="mb-[10px] mt-[4px] text-[11px] text-[#596a80]">{item.caption}</p>
          <h3 className="m-0 mb-[8px] text-[16px] font-bold">{item.vehicle}</h3>
          {item.facts.map((fact) => (
            <div key={fact.label} className={`flex justify-between gap-[9px] py-[8px] text-[13px] ${ROW_RULE}`}>
              <span className="text-[#596a80]">{fact.label}</span>
              <strong>{fact.value}</strong>
            </div>
          ))}
        </div>
      );
  }
}

function Block({ block }: { block: LifecycleBlock }) {
  return (
    <Card aria-label={block.title}>
      <BlockHead glyph={block.glyph} title={block.title} />
      <div className="px-[13px] pb-[12px] pt-[8px]">
        {block.items.map((item, index) => (
          <Item key={`${item.kind}-${index}`} item={item} />
        ))}
      </div>
    </Card>
  );
}

export function LifecycleScreen({ view }: { view: LifecycleScreenView }) {
  return (
    <div className="px-[28px] pb-[25px] pt-[19px]">
      <PageTitle
        title={view.title}
        subtitle={view.subtitle}
        glyph={view.titleGlyph}
        glyphSize={26}
        photo={view.photo}
        compact
      />
      <PhaseStepper phases={view.phases} />
      <FactStrip facts={view.facts} />
      <div className="grid grid-cols-[1.32fr_1fr] items-start gap-[13px]">
        <Block block={view.primary} />
        <Block block={view.secondary} />
      </div>
      <NextHandoff handoff={view.handoff} />
    </div>
  );
}

export const IntakeScreen = ({ view }: { view: IntakeView }) => <LifecycleScreen view={view} />;
export const ManagerAuthorizationScreen = ({ view }: { view: AuthorizationView }) => <LifecycleScreen view={view} />;
export const GetReadyScreen = ({ view }: { view: GetReadyView }) => <LifecycleScreen view={view} />;
export const InstallVerificationScreen = ({ view }: { view: InstallVerificationView }) => <LifecycleScreen view={view} />;
export const PrintReplacementScreen = ({ view }: { view: PrintReplacementView }) => <LifecycleScreen view={view} />;
export const RetailClearanceScreen = ({ view }: { view: RetailClearanceView }) => <LifecycleScreen view={view} />;
export const DealDeliveryScreen = ({ view }: { view: DealDeliveryView }) => <LifecycleScreen view={view} />;
