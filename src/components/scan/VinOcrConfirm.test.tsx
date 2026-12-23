import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import VinOcrConfirm from "./VinOcrConfirm";
import { vinOcrCandidates } from "@/lib/instantSticker/vinOcr";
import { FIXTURE_OCR_TEXT, READY_VIN } from "@/lib/instantSticker/fixtures/backend";

const mount = () => {
  const onConfirm = vi.fn();
  const onRetry = vi.fn();
  const onType = vi.fn();
  const candidates = vinOcrCandidates({ text: FIXTURE_OCR_TEXT, confidence: 80 });
  render(<VinOcrConfirm candidates={candidates} text={FIXTURE_OCR_TEXT} onConfirm={onConfirm} onRetry={onRetry} onType={onType} />);
  return { onConfirm, onRetry, onType, candidates };
};

describe("VinOcrConfirm", () => {
  it("lists what was read, most likely first, with the changed characters marked", () => {
    mount();
    const radios = screen.getAllByRole("radio");
    expect(radios[0]).toBeChecked();
    expect((radios[0] as HTMLInputElement).value).toBe(READY_VIN);
    expect(screen.getByText(/I read as 1 at position 6; O read as 0 at position 12/)).toBeInTheDocument();
    expect(document.querySelectorAll("mark")).toHaveLength(4);
    expect(screen.getByText("Most likely")).toBeInTheDocument();
  });

  it("looks nothing up until the person presses Use this VIN", () => {
    const { onConfirm } = mount();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use this VIN" }));
    expect(onConfirm).toHaveBeenCalledWith(READY_VIN);
  });

  it("will not use a VIN whose check digit fails until it is corrected", () => {
    const { onConfirm } = mount();
    const field = screen.getByLabelText("VIN to look up");
    fireEvent.change(field, { target: { value: "5N1DL1FS5TC000017" } });
    expect(screen.getByRole("button", { name: "Use this VIN" })).toBeDisabled();
    expect(screen.getByText(/check digit \(9th character\) does not match/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: READY_VIN.toLowerCase() } });
    fireEvent.click(screen.getByRole("button", { name: "Use this VIN" }));
    expect(onConfirm).toHaveBeenCalledWith(READY_VIN);
  });

  it("says so when no VIN was found, and offers another read or typing", () => {
    const onRetry = vi.fn();
    const onType = vi.fn();
    render(<VinOcrConfirm candidates={[]} text="INFINITI" onConfirm={vi.fn()} onRetry={onRetry} onType={onType} />);
    expect(screen.getByText(/No 17-character VIN was found/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    expect(onRetry).toHaveBeenCalled();
    expect(onType).toHaveBeenCalled();
  });
});

describe("VinOcrConfirm verified and unverified readings (UI-03, COR-05)", () => {
  const cand = (vin: string, checkDigit: "passed" | "failed" | "not_applicable", repair = false) => ({
    vin, checkDigit, corrections: repair ? [{ position: 7, read: "Z", as: "2", kind: "repair" as const }] : [], confidence: 0.9, score: 50, source: vin, labelled: false,
  });

  it("says in words which reading is verified and which cannot be, with a different mark", () => {
    render(<VinOcrConfirm candidates={[cand("5N1DL1FS7TC000017", "passed"), cand("SN1DL1FS7TC000017", "not_applicable")]} text="" onConfirm={vi.fn()} onRetry={vi.fn()} onType={vi.fn()} />);
    const rows = document.querySelectorAll("[data-candidate-check]");
    expect(rows[0]).toHaveTextContent("Verified: check digit matches");
    expect(rows[1]).toHaveTextContent("Not verified: no check digit outside North America");
    expect(rows[0].querySelector("[data-check] svg")?.getAttribute("class")).toContain("lucide-circle-check");
    expect(rows[1].querySelector("[data-check] svg")?.getAttribute("class")).toContain("lucide-info");
    expect(rows[0].className).toContain("border-solid");
    expect(rows[1].className).toContain("border-dashed");
  });

  it("holds nothing ready when several readings pass, and asks the person to pick", () => {
    const onConfirm = vi.fn();
    render(<VinOcrConfirm candidates={[cand("1HGCM82633A004352", "passed"), cand("5N1DL1FS7TC000017", "passed")]} text="" onConfirm={onConfirm} onRetry={vi.fn()} onType={vi.fn()} />);
    expect(screen.getAllByRole("radio").every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    expect(screen.getByRole("button", { name: "Use this VIN" })).toBeDisabled();
    expect(screen.getByText(/More than one reading passes the check digit/)).toBeInTheDocument();
    expect(screen.queryByText("Most likely")).toBeNull();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    fireEvent.click(screen.getByRole("button", { name: "Use this VIN" }));
    expect(onConfirm).toHaveBeenCalledWith("5N1DL1FS7TC000017");
  });

  it("holds nothing ready when nothing can be verified, or when the only pass is a look-alike swap", () => {
    const { unmount } = render(<VinOcrConfirm candidates={[cand("JN1BJ1CW0LW000029", "not_applicable")]} text="" onConfirm={vi.fn()} onRetry={vi.fn()} onType={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Use this VIN" })).toBeDisabled();
    expect(screen.getByText(/cannot be verified/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio"));
    expect(screen.getByRole("button", { name: "Use this VIN" })).toBeEnabled();
    expect(document.querySelector("[data-verdict]")).toHaveAttribute("data-verdict", "not_applicable");
    unmount();
    render(<VinOcrConfirm candidates={[cand("1HGCM82633A004352", "passed", true)]} text="" onConfirm={vi.fn()} onRetry={vi.fn()} onType={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Use this VIN" })).toBeDisabled();
    expect(screen.getByText(/passes only after the reader changed a look-alike character/)).toBeInTheDocument();
  });

  it("never calls a reading verified when only a look-alike change makes its check digit pass (UI2-03)", () => {
    const onConfirm = vi.fn();
    render(<VinOcrConfirm candidates={[cand("5N1DL1FS7TC000017", "passed", true), cand("SN1DL1FS7TC000017", "not_applicable")]} text="" onConfirm={onConfirm} onRetry={vi.fn()} onType={vi.fn()} />);
    const row = document.querySelector("[data-candidate-check]")!;
    expect(row).toHaveAttribute("data-candidate-check", "corrected");
    expect(row).not.toHaveTextContent(/Verified/);
    expect(row).toHaveTextContent("Corrected by the reader, not verified: compare it with the VIN on the car");
    expect(row).toHaveTextContent("Z read as 2 at position 7 (look-alike)");
    const mark = row.querySelector("[data-check]")!;
    expect(mark).toHaveAttribute("data-check", "corrected");
    // Amber with a warning triangle at 20px, not the green check.
    expect(mark.className).toContain("text-[#B45309]");
    expect(mark.className).not.toContain("text-[#047857]");
    expect(mark.querySelector("svg")?.getAttribute("class")).toContain("lucide-triangle-alert");
    expect(mark.querySelector("svg")?.getAttribute("class")).toContain("h-5 w-5");
    expect(row.className).toContain("border-dashed");
    expect(document.querySelector(".text-\\[\\#047857\\]")).toBeNull();

    // Picking it does not turn it into a verified VIN under the field either.
    fireEvent.click(screen.getAllByRole("radio")[0]);
    const verdict = document.querySelector("[data-verdict]")!;
    expect(verdict).toHaveAttribute("data-verdict", "corrected");
    expect(verdict).toHaveTextContent("Corrected by the reader, not verified");
    expect(verdict).not.toHaveTextContent(/^Verified/);
    fireEvent.click(screen.getByRole("button", { name: "Use this VIN" }));
    expect(onConfirm).toHaveBeenCalledWith("5N1DL1FS7TC000017");
  });

  it("calls the same VIN verified once the person has typed it themselves", () => {
    render(<VinOcrConfirm candidates={[cand("5N1DL1FS7TC000017", "passed", true)]} text="" onConfirm={vi.fn()} onRetry={vi.fn()} onType={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("VIN to look up"), { target: { value: "5N1DL1FS7TC000017" } });
    const verdict = document.querySelector("[data-verdict]")!;
    expect(verdict).toHaveAttribute("data-verdict", "passed");
    expect(verdict).toHaveTextContent("Verified: check digit matches");
  });

  it("gives the reader's raw text a 44px disclosure toggle", () => {
    render(<VinOcrConfirm candidates={[]} text="INFINITI" onConfirm={vi.fn()} onRetry={vi.fn()} onType={vi.fn()} />);
    expect(screen.getByText("What the reader saw").className).toContain("min-h-[44px]");
  });
});
