import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import type { VinCheckDigit, VinScanChoiceReason, VinScanProposal } from "@/lib/vinScan";

// What a typed entry or a barcode might have meant, offered back to the
// person. A fold of I, O or Q to 1 or 0, a choice between several VINs, or a
// VIN no check digit can verify, is never taken for them: each proposal is a
// button, and only the VIN on the button they press is used.

export const CHECK_WORDS: Record<VinCheckDigit, string> = {
  passed: "Verified: check digit matches",
  not_applicable: "Not verified: no check digit outside North America",
  failed: "Check digit does not match",
};

export function CheckMark({ checkDigit, dark = false }: { checkDigit: VinCheckDigit; dark?: boolean }) {
  const tone = checkDigit === "passed"
    ? (dark ? "text-emerald-300" : "text-[#047857]")
    : checkDigit === "failed" ? (dark ? "text-amber-300" : "text-[#B45309]") : (dark ? "text-white/80" : "text-[#4B5563]");
  const Icon = checkDigit === "passed" ? CheckCircle2 : checkDigit === "failed" ? AlertTriangle : Info;
  return (
    <span className={cn("inline-flex items-center gap-1 font-semibold", tone)} data-check={checkDigit}>
      <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
      {CHECK_WORDS[checkDigit]}
    </span>
  );
}

function Marked({ proposal }: { proposal: VinScanProposal }) {
  const changed = new Map(proposal.corrections.map((c) => [c.position, c]));
  return (
    <span className="font-mono text-[17px] font-bold tracking-[0.08em]">
      {proposal.vin.split("").map((ch, i) => {
        const fix = changed.get(i + 1);
        return fix
          ? <mark key={i} className="rounded-[2px] bg-amber-300 px-[1px] text-black" title={`Entered as ${fix.read}`}>{ch}</mark>
          : <span key={i}>{ch}</span>;
      })}
    </span>
  );
}

const describe = (p: VinScanProposal): string[] => [
  ...p.corrections.map((c) => `${c.read} entered, ${c.as} proposed at position ${c.position}`),
  ...(p.dropped.before ? [`leaves out ${p.dropped.before} at the start`] : []),
  ...(p.dropped.after ? [`leaves out ${p.dropped.after} at the end`] : []),
];

const HEADING: Record<VinScanChoiceReason, string> = {
  needs_confirmation: "Is this the VIN?",
  ambiguous: "More than one VIN fits. Which one is on the vehicle?",
  unverified: "This VIN cannot be verified. Is it the one on the vehicle?",
};

const HELP: Record<VinScanChoiceReason, string> = {
  needs_confirmation: "A VIN never uses I, O or Q; on the plate those are 1 and 0. The highlighted characters were changed. Compare it with the plate before you use it.",
  ambiguous: "Compare each one with the door-jamb label or the dashboard plate. Nothing is looked up until you pick one.",
  unverified: "A VIN from outside North America has no check digit, so a misread or mistyped character cannot be caught. Compare every character with the plate. Nothing is looked up until you press it.",
};

export interface VinProposalsProps {
  reason: VinScanChoiceReason;
  proposals: VinScanProposal[];
  onUse: (vin: string) => void;
  onDismiss?: () => void;
  dismissLabel?: string;
  /** On the camera's dark surface. */
  dark?: boolean;
  className?: string;
}

export default function VinProposals({ reason, proposals, onUse, onDismiss, dismissLabel = "Type it again", dark = false, className }: VinProposalsProps) {
  if (!proposals.length) return null;
  return (
    <div
      role="group"
      aria-label="Check the VIN"
      data-vin-proposals={reason}
      className={cn("rounded-xl border p-3", dark ? "border-white/25 bg-black/70 text-white" : "border-adm-border bg-adm-surface text-adm-ink", className)}
    >
      <p className="text-[14px] font-semibold leading-[20px]">{HEADING[reason]}</p>
      <p className={cn("mt-0.5 text-[13px] leading-[18px]", dark ? "text-white/75" : "text-adm-muted")}>{HELP[reason]}</p>
      <ul className="mt-2 space-y-2">
        {proposals.map((p) => (
          <li key={p.vin}>
            <button
              type="button"
              onClick={() => onUse(p.vin)}
              aria-label={`Use ${p.vin}. ${CHECK_WORDS[p.checkDigit]}.`}
              className={cn(
                "flex min-h-[56px] w-full flex-col items-start justify-center gap-0.5 rounded-lg border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2",
                dark ? "border-white/30 hover:bg-white/10 focus-visible:outline-[#3BB4FF]" : "border-adm-border hover:bg-adm-workspace focus-visible:outline-adm-primary",
                p.checkDigit !== "passed" && "border-dashed",
              )}
            >
              <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
                <Marked proposal={p} />
                <span className={cn("text-[13px] font-semibold", dark ? "text-[#3BB4FF]" : "text-adm-primary")}>Use this VIN</span>
              </span>
              <span className="flex flex-wrap gap-x-3 text-[12px] leading-[16px]">
                <CheckMark checkDigit={p.checkDigit} dark={dark} />
                {describe(p).length > 0 && <span className={dark ? "text-white/75" : "text-adm-muted"}>{describe(p).join("; ")}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className={cn("mt-2 min-h-[44px] rounded-lg px-3 text-[14px] font-semibold", dark ? "text-[#3BB4FF]" : "text-adm-primary")}
        >
          {dismissLabel}
        </button>
      )}
    </div>
  );
}
