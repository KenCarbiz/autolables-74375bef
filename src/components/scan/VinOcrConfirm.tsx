import { useId, useMemo, useState } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { confirmableVin, ocrPreselect, type OcrPick, type VinOcrCandidate } from "@/lib/instantSticker/vinOcr";
import { CHECK_WORDS, CheckMark } from "./VinProposals";

// The person's check on what the text reader saw. Nothing is looked up until
// they pick or type a VIN here and press "Use this VIN"; a VIN whose North
// American check digit fails cannot be used until it is corrected. A reading
// is held ready only when it is the one whose check digit passes as printed;
// otherwise nothing is selected and the screen says why. A reading whose
// check digit passes only because the reader swapped a look-alike character
// is never called verified: about one wrong VIN in eleven passes by chance.

const REASON: Record<"length" | "characters" | "check_digit", string> = {
  length: "A VIN has exactly 17 characters.",
  characters: "A VIN uses digits and the letters A to Z except I, O and Q.",
  check_digit: "The check digit (9th character) does not match. Compare each character with the plate.",
};

const PICK_TEXT: Record<OcrPick, string> = {
  several_verified: "More than one reading passes the check digit. Pick the one that matches the plate, character by character.",
  repaired: "No reading passes the check digit as the reader saw it. A reading below passes only after the reader changed a look-alike character, which a wrong VIN can also do by chance. Compare the highlighted character with the car before you pick it.",
  unverified: "These readings cannot be verified: a VIN from outside North America has no check digit. Compare every character with the plate, then pick one.",
  failed: "No reading passes the check digit. Correct the VIN below from the plate, or read it again.",
};

/** Said in place of "Verified" for a reading the reader changed to make its check digit pass. */
export const CORRECTED_WORDS = "Corrected by the reader, not verified: compare it with the VIN on the car";

function CorrectedMark() {
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]" data-check="corrected">
      <AlertTriangle className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
      {CORRECTED_WORDS}
    </span>
  );
}

const wasRepaired = (c: VinOcrCandidate): boolean => c.corrections.some((f) => f.kind === "repair");

function Marked({ c }: { c: VinOcrCandidate }) {
  const fixed = new Map(c.corrections.map((f) => [f.position, f]));
  return (
    <span className="font-mono text-[17px] font-bold tracking-[0.08em]">
      {c.vin.split("").map((ch, i) => {
        const fix = fixed.get(i + 1);
        return fix
          ? <mark key={i} className="rounded-[2px] bg-amber-300 px-[1px] text-black" title={`Read as ${fix.read}`}>{ch}</mark>
          : <span key={i}>{ch}</span>;
      })}
    </span>
  );
}

export interface VinOcrConfirmProps {
  candidates: VinOcrCandidate[];
  /** What the reader saw, for the person to compare. */
  text: string;
  onConfirm: (vin: string) => void;
  onRetry: () => void;
  onType: () => void;
}

export default function VinOcrConfirm({ candidates, text, onConfirm, onRetry, onType }: VinOcrConfirmProps) {
  const groupId = useId();
  const choice = useMemo(() => ocrPreselect(candidates), [candidates]);
  const ready = choice.kind === "verified" ? choice.vin : "";
  const [picked, setPicked] = useState(ready);
  const [typed, setTyped] = useState(ready);
  const verdict = useMemo(() => confirmableVin(typed), [typed]);
  const pick = (vin: string) => { setPicked(vin); setTyped(vin); };
  // A VIN the person typed themselves is theirs to verify; one picked from a corrected reading is still the reader's guess.
  const pickedCorrected = candidates.some((c) => c.vin === picked && wasRepaired(c));

  return (
    <div role="dialog" aria-modal="false" aria-labelledby={`${groupId}-title`} className="mx-auto w-full max-w-lg rounded-2xl bg-white p-4 text-[#111827] shadow-2xl">
      <h3 id={`${groupId}-title`} className="text-[17px] font-bold leading-[24px]">Check the VIN that was read</h3>
      <p className="mt-0.5 text-[13px] leading-[18px] text-[#4B5563]">
        Compare it with the plate. Highlighted characters were changed by the reader.
      </p>

      {candidates.length === 0 ? (
        <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[14px] leading-[20px] text-amber-900">
          No 17-character VIN was found in the photo. Read again closer to the plate, or type it.
        </p>
      ) : (
        <fieldset className="mt-3">
          <legend className="sr-only">VINs read from the photo, highest ranked first</legend>
          {choice.kind === "pick" && (
            <p role="status" data-ocr-pick={choice.why} className="mb-2 rounded-lg bg-[#F3F4F6] px-3 py-2 text-[13px] leading-[18px] text-[#111827]">
              {PICK_TEXT[choice.why]}
            </p>
          )}
          <div className="space-y-2">
            {candidates.map((c) => {
              const repaired = wasRepaired(c);
              return (
                <label
                  key={c.vin}
                  data-candidate-check={repaired ? "corrected" : c.checkDigit}
                  className={cn(
                    "flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl border px-3 py-2",
                    c.checkDigit === "passed" && !repaired ? "border-solid" : "border-dashed",
                    picked === c.vin ? "border-[#1D4ED8] bg-[#EFF6FF]" : "border-[#D1D5DB]",
                  )}
                >
                  <input
                    type="radio"
                    name={groupId}
                    value={c.vin}
                    checked={picked === c.vin}
                    onChange={() => pick(c.vin)}
                    aria-describedby={`${groupId}-${c.vin}-check`}
                    className="h-5 w-5 flex-shrink-0 accent-[#1D4ED8]"
                  />
                  <span className="min-w-0 flex-1">
                    <Marked c={c} />
                    <span id={`${groupId}-${c.vin}-check`} className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] leading-[16px] text-[#4B5563]">
                      {repaired ? <CorrectedMark /> : <CheckMark checkDigit={c.checkDigit} />}
                      {choice.kind === "verified" && choice.vin === c.vin && <span>Most likely</span>}
                      {c.corrections.length > 0 && (
                        <span>
                          {c.corrections.map((f) => `${f.read} read as ${f.as} at position ${f.position}${f.kind === "repair" ? " (look-alike)" : ""}`).join("; ")}
                        </span>
                      )}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      <label htmlFor={`${groupId}-edit`} className="mt-4 block text-[13px] font-semibold leading-[18px]">VIN to look up</label>
      <input
        id={`${groupId}-edit`}
        value={typed}
        onChange={(e) => { setTyped(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 17)); setPicked(""); }}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        inputMode="text"
        placeholder={ready ? undefined : "Pick a reading above or type the VIN"}
        aria-invalid={!verdict.ok && typed.length > 0}
        aria-describedby={`${groupId}-why`}
        className="mt-1 h-12 w-full rounded-lg border border-[#9CA3AF] px-3 font-mono text-[17px] tracking-[0.08em] placeholder:font-sans placeholder:text-[14px] placeholder:tracking-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
      />
      <p id={`${groupId}-why`} className="mt-1 min-h-[18px] text-[12px] leading-[18px]" data-verdict={verdict.ok ? (pickedCorrected ? "corrected" : verdict.checkDigit) : "invalid"}>
        {verdict.ok
          ? pickedCorrected ? <CorrectedMark /> : <CheckMark checkDigit={verdict.checkDigit} />
          : typed ? <span className="text-[#B45309]">{REASON[verdict.reason]}</span> : null}
      </p>
      {verdict.ok && verdict.checkDigit === "not_applicable" && (
        <p className="text-[12px] leading-[16px] text-[#4B5563]">{CHECK_WORDS.not_applicable}. Using it looks up exactly these 17 characters.</p>
      )}
      {text && (
        <details className="mt-1 text-[12px] leading-[16px] text-[#4B5563]">
          <summary className="flex min-h-[44px] cursor-pointer items-center">What the reader saw</summary>
          <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-[#F3F4F6] p-2 font-mono">{text}</pre>
        </details>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 sm:flex">
        <button
          type="button"
          disabled={!verdict.ok}
          onClick={() => verdict.ok && onConfirm(verdict.vin)}
          className="col-span-2 min-h-[44px] rounded-lg bg-[#1D4ED8] px-4 text-[15px] font-semibold text-white disabled:bg-[#9CA3AF] sm:flex-1"
        >
          Use this VIN
        </button>
        <button type="button" onClick={onRetry} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D1D5DB] px-4 text-[15px] font-semibold">
          <RotateCcw className="h-5 w-5" aria-hidden="true" /> Read again
        </button>
        <button type="button" onClick={onType} className="min-h-[44px] rounded-lg px-3 text-[15px] font-semibold text-[#1D4ED8]">
          Type it
        </button>
      </div>
    </div>
  );
}
