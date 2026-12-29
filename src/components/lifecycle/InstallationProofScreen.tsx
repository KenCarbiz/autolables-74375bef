import { ActionButton, Card, Glyph, PageTitle, StatusPill } from "./primitives";
import type { GlyphName, InstallationProofView } from "./types";

function ActionIcon({ glyph }: { glyph: GlyphName }) {
  return (
    <span className="inline-grid h-[41px] w-[41px] shrink-0 place-items-center rounded-[10px] border border-[#d6dfea] bg-[#eaf0ff] text-[#1d46ae]">
      <Glyph name={glyph} width={21} />
    </span>
  );
}

function ProofHeading({ glyph, title, caption }: { glyph: GlyphName; title: string; caption: string }) {
  return (
    <div className="flex items-center gap-[12px] border-b border-[#e4e9e3] bg-[#f6f6f3] p-[15px]">
      <ActionIcon glyph={glyph} />
      <div>
        <h2 className="m-0 text-[20px] font-bold leading-[1.42]">{title}</h2>
        <p className="m-0 mt-[2px] text-[13px] text-[#596a80]">{caption}</p>
      </div>
    </div>
  );
}

const ROW = "flex gap-[11px] border-b border-[#e4e9e3] px-[15px] py-[13px] last:border-b-0";
const SMALL = "mt-[3px] block text-[12.5px] text-[#596a80]";

export function InstallationProofScreen({ view, onSubmit }: { view: InstallationProofView; onSubmit?: () => void }) {
  return (
    <div className="px-[28px] pb-[25px] pt-[25px]">
      <PageTitle title={view.title} subtitle={view.subtitle} glyph="cameraCheck" photo={{ photo: "install", height: 158 }} />
      <div className="grid grid-cols-[1.21fr_1fr] items-start gap-[16px]">
        <Card aria-label={view.evidenceHeading.title}>
          <ProofHeading {...view.evidenceHeading} />
          {view.evidence.map((row) => (
            <div key={row.title} className={`${ROW} items-center`}>
              <ActionIcon glyph={row.glyph} />
              <div>
                <strong>{row.title}</strong>
                <small className={SMALL}>{row.detail}</small>
              </div>
              {row.trailing.kind === "link" ? (
                <button type="button" className="ml-auto font-bold text-[#1d46ae] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457d6] max-lg:min-h-11">
                  {row.trailing.label}
                </button>
              ) : (
                <StatusPill status={row.trailing.status} className="ml-auto" />
              )}
            </div>
          ))}
          <div className="flex items-center justify-between gap-[10px] bg-[#f6f6f3] px-[15px] py-[12px]">
            <span className="text-[12px] text-[#596a80]">{view.installedAt}</span>
            <ActionButton variant="primary" glyph="checkCircle" onClick={onSubmit}>
              {view.submitLabel}
            </ActionButton>
          </div>
        </Card>
        <Card aria-label={view.resultHeading.title}>
          <ProofHeading {...view.resultHeading} />
          {view.steps.map((step) => (
            <div key={step.title} className={`${ROW} items-start`}>
              <ActionIcon glyph={step.glyph} />
              <div>
                <strong>{step.title}</strong>
                <small className={SMALL}>{step.detail}</small>
              </div>
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
