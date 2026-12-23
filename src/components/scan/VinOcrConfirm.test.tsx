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
